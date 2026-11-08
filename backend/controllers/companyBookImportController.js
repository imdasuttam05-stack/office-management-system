import crypto from "node:crypto";
import * as XLSX from "xlsx";
import mongoose from "mongoose";
import Ledger from "../models/Ledger.js";
import Group from "../models/Group.js";
import Voucher from "../models/Voucher.js";
import CompanyBookLedgerMapping from "../models/CompanyBookLedgerMapping.js";

const ALLOWED_TYPES = new Map([
  ["PAYMENT", "Payment"], ["RECEIPT", "Receipt"], ["CONTRA", "Contra"],
  ["JOURNAL", "Journal"], ["SALES", "Sales"], ["SALE", "Sales"],
  ["PURCHASE", "Purchase"], ["DEBIT NOTE", "Debit Note"], ["CREDIT NOTE", "Credit Note"],
]);
const roundMoney = value => Math.round((Number(value || 0) + Number.EPSILON) * 100) / 100;
const headerKey = value => String(value ?? "").trim().toLowerCase().replace(/[^a-z0-9]/g, "");

function findColumn(headers, candidates) {
  const wanted = new Set(candidates.map(headerKey));
  return headers.findIndex(cell => wanted.has(headerKey(cell)));
}

function findColumnAfter(headers, candidates, afterIndex = -1) {
  const wanted = new Set(candidates.map(headerKey));
  for (let index = headers.length - 1; index > afterIndex; index -= 1) {
    if (wanted.has(headerKey(headers[index]))) return index;
  }
  return -1;
}

function parseMoney(value) {
  if (value === null || value === undefined || value === "") return 0;
  if (typeof value === "number") return Number.isFinite(value) ? roundMoney(value) : 0;
  const cleaned = String(value).replace(/[₹,\s]/g, "").replace(/\((.*)\)/, "-$1").replace(/[^0-9.-]/g, "");
  const number = Number(cleaned);
  return Number.isFinite(number) ? roundMoney(number) : 0;
}

function parseDate(value) {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return new Date(Date.UTC(value.getFullYear(), value.getMonth(), value.getDate()));
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    const parsed = XLSX.SSF.parse_date_code(value);
    if (parsed) return new Date(Date.UTC(parsed.y, parsed.m - 1, parsed.d));
  }
  const text = String(value ?? "").trim();
  if (!text) return null;
  let match = text.match(/^(\d{1,2})[\/-](\d{1,2})[\/-](\d{2,4})$/);
  if (match) {
    let year = Number(match[3]);
    if (year < 100) year += year >= 70 ? 1900 : 2000;
    const date = new Date(Date.UTC(year, Number(match[2]) - 1, Number(match[1])));
    return Number.isNaN(date.getTime()) ? null : date;
  }
  match = text.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (match) return new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  const date = new Date(text);
  return Number.isNaN(date.getTime()) ? null : new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
}

function extractLedgerName(particulars) {
  return String(particulars || "")
    .replace(/\r/g, " ")
    .replace(/\n/g, " ")
    .replace(/\s+-\s+₹?\s*[\d,]+(?:\.\d{1,2})?\s*$/i, "")
    .replace(/\s+-\s+Rs\.?\s*[\d,]+(?:\.\d{1,2})?\s*$/i, "")
    .trim();
}

function parseCompanyBookFile(buffer) {
  const workbook = XLSX.read(buffer, { type: "buffer", cellDates: true });
  if (!workbook.SheetNames.length) throw new Error("The uploaded Excel file does not contain a worksheet.");

  const preferredSheet = workbook.SheetNames.find(name => headerKey(name) === "companybook");
  const sheetName = preferredSheet || workbook.SheetNames[0];
  const sheet = workbook.Sheets[sheetName];
  const matrix = XLSX.utils.sheet_to_json(sheet, { header: 1, raw: true, defval: null, blankrows: false });
  let headerRowIndex = -1;
  let columns = null;

  for (let rowIndex = 0; rowIndex < Math.min(matrix.length, 15); rowIndex += 1) {
    const row = matrix[rowIndex] || [];
    const date = findColumn(row, ["Date", "Voucher Date"]);
    const particulars = findColumn(row, ["Particulars", "Narration", "Ledger Particulars"]);
    const voucherType = findColumn(row, ["Voucher Type", "Type"]);
    const voucherNumber = findColumn(row, ["Voucher Number", "Voucher No", "Voucher No."]);
    if (date >= 0 && particulars >= 0 && voucherType >= 0 && voucherNumber >= 0) {
      headerRowIndex = rowIndex;
      columns = {
        date,
        ledger: findColumn(row, ["Ledger Name", "Ledger", "Account Name"]),
        particulars,
        voucherType,
        voucherNumber,
        debit: findColumnAfter(row, ["Debit", "Debit (₹)", "Amt(Dr) (in Rs.)", "Amount Dr"], date),
        credit: findColumnAfter(row, ["Credit", "Credit (₹)", "Amt(Cr) (in Rs.)", "Amount Cr"], date),
      };
      break;
    }
  }

  if (!columns || columns.debit < 0 || columns.credit < 0) {
    throw new Error("Company Book columns were not found. Required columns: Date, Particulars, Voucher Type, Voucher Number, Debit and Credit.");
  }

  const rows = [];
  const rowErrors = [];
  for (let index = headerRowIndex + 1; index < matrix.length; index += 1) {
    const row = matrix[index] || [];
    if (!row.some(value => value !== null && value !== undefined && String(value).trim() !== "")) continue;

    const date = parseDate(row[columns.date]);
    const particulars = String(row[columns.particulars] ?? "").trim();
    const sourceLedgerName = String(columns.ledger >= 0 ? (row[columns.ledger] ?? "") : "").trim() || extractLedgerName(particulars);
    const typeText = String(row[columns.voucherType] ?? "").trim().toUpperCase();
    const voucherType = ALLOWED_TYPES.get(typeText) || "";
    const voucherNumber = String(row[columns.voucherNumber] ?? "").trim();
    const debit = parseMoney(row[columns.debit]);
    const credit = parseMoney(row[columns.credit]);

    if (!date || !sourceLedgerName || !voucherType || !voucherNumber || (debit <= 0 && credit <= 0) || (debit > 0 && credit > 0)) {
      rowErrors.push({ rowNumber: index + 1, message: "Missing/invalid Date, Ledger Name, Voucher Type, Voucher Number or one-sided Debit/Credit amount." });
      continue;
    }
    rows.push({
      rowNumber: index + 1,
      date: date.toISOString(),
      sourceLedgerName,
      particulars,
      voucherType,
      voucherNumber,
      debit,
      credit,
    });
  }

  if (!rows.length) throw new Error("No valid Company Book rows were found in the uploaded worksheet.");
  return { sheetName, rows, rowErrors };
}

function financialYearFor(date) {
  const year = date.getUTCFullYear();
  const start = date.getUTCMonth() >= 3 ? year : year - 1;
  return `${start}-${String(start + 1).slice(-2)}`;
}

function buildFingerprint(row, ledgerId, bankLedgerId) {
  const stable = [
    new Date(row.date).toISOString().slice(0, 10), row.voucherType, row.voucherNumber,
    String(ledgerId), String(bankLedgerId), roundMoney(row.debit), roundMoney(row.credit),
    String(row.particulars || "").trim(),
  ].join("|");
  return crypto.createHash("sha256").update(stable).digest("hex");
}

export async function previewCompanyBookImport(req, res) {
  try {
    if (!req.file?.buffer) return res.status(400).json({ success: false, message: "Choose a Company Book Excel file first." });
    const { sheetName, rows, rowErrors } = parseCompanyBookFile(req.file.buffer);
    const names = [...new Set(rows.map(row => row.sourceLedgerName))];
    const [ledgers, savedMappings] = await Promise.all([
      Ledger.find({ isActive: true }).populate("group", "name nature").sort({ name: 1 }).lean(),
      CompanyBookLedgerMapping.find({ sourceLedgerName: { $in: names } }).lean(),
    ]);
    const ledgersByExactName = new Map();
    for (const ledger of ledgers) {
      const matches = ledgersByExactName.get(ledger.name) || [];
      matches.push(ledger);
      ledgersByExactName.set(ledger.name, matches);
    }
    const savedByName = new Map(savedMappings.map(mapping => [mapping.sourceLedgerName, String(mapping.ledgerId)]));
    const mappedRows = rows.map(row => {
      const exactMatches = ledgersByExactName.get(row.sourceLedgerName) || [];
      const exact = exactMatches.length === 1 ? exactMatches[0] : null;
      const savedId = savedByName.get(row.sourceLedgerName);
      const saved = savedId ? ledgers.find(ledger => String(ledger._id) === savedId) : null;
      const matched = exact || saved;
      const needle = row.sourceLedgerName.toLowerCase();
      const suggestions = matched ? [] : ledgers
        .map(ledger => ({ ledger, score: ledger.name.toLowerCase().includes(needle) || needle.includes(ledger.name.toLowerCase()) ? 2 : 0 }))
        .filter(item => item.score > 0)
        .slice(0, 5)
        .map(item => ({ _id: item.ledger._id, name: item.ledger.name, group: item.ledger.group?.name || "" }));
      return {
        ...row,
        matchedLedgerId: matched?._id ? String(matched._id) : "",
        matchedLedgerName: matched?.name || "",
        matchType: exact ? "EXACT" : saved ? "SAVED_MAPPING" : exactMatches.length > 1 ? "AMBIGUOUS" : "UNMATCHED",
        suggestions,
      };
    });
    const unmatchedNames = [...new Set(mappedRows.filter(row => !row.matchedLedgerId).map(row => row.sourceLedgerName))];
    res.json({
      success: true,
      sheetName,
      rows: mappedRows,
      rowErrors,
      totalRows: rows.length,
      unmatchedNames,
      ledgers: ledgers.map(ledger => ({ _id: ledger._id, name: ledger.name, group: ledger.group?.name || "", nature: ledger.group?.nature || "" })),
      groups: await Group.find({ isActive: true }).sort({ nature: 1, name: 1 }).select("name nature").lean(),
    });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message || "Unable to read Company Book Excel file." });
  }
}

export async function importCompanyBookRows(req, res) {
  try {
    const { bankLedgerId, rows, ledgerMappings = {} } = req.body || {};
    if (!mongoose.isValidObjectId(bankLedgerId)) return res.status(400).json({ success: false, message: "Select the Bank Ledger before importing." });
    if (!Array.isArray(rows) || !rows.length) return res.status(400).json({ success: false, message: "No Company Book rows were provided." });
    if (rows.length > 2000) return res.status(400).json({ success: false, message: "A maximum of 2,000 rows can be imported at one time." });

    const bankLedger = await Ledger.findOne({ _id: bankLedgerId, isActive: true }).lean();
    if (!bankLedger) return res.status(400).json({ success: false, message: "Selected Bank Ledger was not found or is inactive." });

    const uniqueNames = [...new Set(rows.map(row => String(row.sourceLedgerName || "").trim()).filter(Boolean))];
    const [allLedgers, existingMappings] = await Promise.all([
      Ledger.find({ isActive: true, name: { $in: uniqueNames } }).lean(),
      CompanyBookLedgerMapping.find({ sourceLedgerName: { $in: uniqueNames } }).lean(),
    ]);
    const exactLedgersByName = new Map();
    for (const ledger of allLedgers) {
      const matches = exactLedgersByName.get(ledger.name) || [];
      matches.push(ledger);
      exactLedgersByName.set(ledger.name, matches);
    }
    const savedMappingMap = new Map(existingMappings.map(mapping => [mapping.sourceLedgerName, String(mapping.ledgerId)]));
    const resolved = new Map();

    for (const sourceName of uniqueNames) {
      const exactMatches = exactLedgersByName.get(sourceName) || [];
      let ledger = exactMatches.length === 1 ? exactMatches[0] : null;
      if (!ledger) {
        const requestedId = ledgerMappings[sourceName] || savedMappingMap.get(sourceName);
        if (requestedId && mongoose.isValidObjectId(requestedId)) {
          ledger = await Ledger.findOne({ _id: requestedId, isActive: true }).lean();
        }
      }
      if (!ledger) return res.status(400).json({ success: false, code: "LEDGER_MAPPING_REQUIRED", missingLedgerName: sourceName, message: `Map "${sourceName}" to an existing Ledger before importing.` });
      if (String(ledger._id) === String(bankLedger._id)) return res.status(400).json({ success: false, message: `"${sourceName}" cannot be mapped to the selected Bank Ledger.` });
      resolved.set(sourceName, ledger);
    }

    const prepared = [];
    const invalidRows = [];
    for (const row of rows) {
      const date = parseDate(row.date);
      const sourceName = String(row.sourceLedgerName || "").trim();
      const voucherType = ALLOWED_TYPES.get(String(row.voucherType || "").trim().toUpperCase());
      const voucherNumber = String(row.voucherNumber || "").trim();
      const debit = roundMoney(row.debit);
      const credit = roundMoney(row.credit);
      if (!date || !resolved.has(sourceName) || !voucherType || !voucherNumber || (debit <= 0 && credit <= 0) || (debit > 0 && credit > 0)) {
        invalidRows.push({ rowNumber: row.rowNumber || "?", message: "Invalid Date, Ledger, Voucher Type, Voucher Number or Debit/Credit amount." });
        continue;
      }
      const selectedFinancialYear = String(req.financialYear || "");
      if (financialYearFor(date) !== selectedFinancialYear) {
        invalidRows.push({ rowNumber: row.rowNumber || "?", message: `Voucher Date belongs to FY ${financialYearFor(date)}, but current selected FY is ${selectedFinancialYear}.` });
        continue;
      }
      const ledger = resolved.get(sourceName);
      const fingerprint = buildFingerprint({ ...row, date: date.toISOString(), voucherType, voucherNumber, debit, credit }, ledger._id, bankLedger._id);
      prepared.push({ row, date, sourceName, voucherType, voucherNumber, debit, credit, ledger, fingerprint });
    }
    if (invalidRows.length) return res.status(400).json({ success: false, message: "Some rows are not valid for the selected Company / Financial Year. No vouchers were imported.", invalidRows });

    const fingerprints = prepared.map(item => item.fingerprint);
    const existing = await Voucher.find({ sourceFingerprint: { $in: fingerprints } }).select("sourceFingerprint").lean();
    const seenFingerprints = new Set(existing.map(item => item.sourceFingerprint));
    const newRows = prepared.filter(item => {
      if (seenFingerprints.has(item.fingerprint)) return false;
      seenFingerprints.add(item.fingerprint);
      return true;
    });
    const duplicateCount = prepared.length - newRows.length;

    const voucherDocs = newRows.map(item => {
      const amountDebit = item.debit;
      const amountCredit = item.credit;
      const companyLine = { ledger: item.ledger._id, debit: amountDebit, credit: amountCredit, narration: item.row.particulars || item.sourceName };
      const bankLine = { ledger: bankLedger._id, debit: amountCredit, credit: amountDebit, narration: `Bank leg · ${item.row.particulars || item.sourceName}` };
      const cleanVoucherNumber = item.voucherNumber.replace(/[^a-zA-Z0-9-]/g, "-").slice(0, 18) || "NA";
      return {
        voucherNo: `CB-${cleanVoucherNumber}-${item.fingerprint.slice(0, 7)}`,
        date: item.date,
        type: item.voucherType,
        partyLedger: item.ledger._id,
        referenceNo: item.voucherNumber,
        narration: item.row.particulars || item.sourceName,
        lines: [companyLine, bankLine],
        totalDebit: amountDebit + amountCredit,
        totalCredit: amountDebit + amountCredit,
        sourceType: "COMPANY_BOOK_IMPORT",
        sourceFingerprint: item.fingerprint,
        createdBy: req.user._id,
      };
    });

    if (voucherDocs.length) await Voucher.insertMany(voucherDocs, { ordered: true });

    for (const sourceName of uniqueNames) {
      const ledger = resolved.get(sourceName);
      await CompanyBookLedgerMapping.updateOne(
        { sourceLedgerName: sourceName },
        { $set: { ledgerId: ledger._id, updatedBy: req.user._id }, $setOnInsert: { createdBy: req.user._id } },
        { upsert: true },
      );
    }

    res.status(201).json({
      success: true,
      imported: voucherDocs.length,
      duplicatesSkipped: duplicateCount,
      totalRows: prepared.length,
      bankLedger: { _id: bankLedger._id, name: bankLedger.name },
      message: `${voucherDocs.length} Company Book voucher(s) imported. ${duplicateCount} duplicate row(s) skipped. Ledger mappings have been saved for future imports.`,
    });
  } catch (error) {
    if (error?.code === 11000) return res.status(409).json({ success: false, message: "A duplicate Company Book voucher was detected. Refresh the preview and try again." });
    res.status(500).json({ success: false, message: error.message || "Unable to import Company Book rows." });
  }
}
