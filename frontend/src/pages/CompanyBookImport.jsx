import React, { useEffect, useMemo, useState } from "react";
import "./CompanyBookImport.css";

const API = (import.meta.env.VITE_API_URL || "https://office-management-system-ikx8.onrender.com").replace(/\/+$/, "");
const authHeaders = () => ({
  Authorization: `Bearer ${localStorage.getItem("token") || localStorage.getItem("accessToken") || ""}`,
});
const jsonHeaders = () => ({ ...authHeaders(), "Content-Type": "application/json" });
const money = value => `₹${Number(value || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const formatDate = value => value ? new Date(value).toLocaleDateString("en-IN") : "—";

export default function CompanyBookImport({ onImported }) {
  const [file, setFile] = useState(null);
  const [preview, setPreview] = useState(null);
  const [ledgers, setLedgers] = useState([]);
  const [groups, setGroups] = useState([]);
  const [bankLedgerId, setBankLedgerId] = useState("");
  const [ledgerMappings, setLedgerMappings] = useState({});
  const [creatingFor, setCreatingFor] = useState("");
  const [newLedgerName, setNewLedgerName] = useState("");
  const [newLedgerGroup, setNewLedgerGroup] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  useEffect(() => {
    let active = true;
    Promise.all([
      fetch(`${API}/api/accounting/ledgers`, { headers: authHeaders() }).then(async response => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.message || "Unable to load Ledgers.");
        return data.ledgers || [];
      }),
      fetch(`${API}/api/accounting/groups`, { headers: authHeaders() }).then(async response => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.message || "Unable to load Groups.");
        return data.groups || [];
      }),
    ]).then(([ledgerRows, groupRows]) => {
      if (!active) return;
      setLedgers(ledgerRows);
      setGroups(groupRows);
      const likelyBank = ledgerRows.find(row => /bank|cash|overdraft|od account/i.test(`${row.name} ${row.group?.name || ""}`));
      if (likelyBank) setBankLedgerId(String(likelyBank._id));
    }).catch(err => { if (active) setError(err.message); });
    return () => { active = false; };
  }, []);

  const unmatchedNames = useMemo(() => {
    if (!preview) return [];
    return [...new Set(preview.rows.filter(row => !row.matchedLedgerId && !ledgerMappings[row.sourceLedgerName]).map(row => row.sourceLedgerName))];
  }, [preview, ledgerMappings]);

  const totalDebit = useMemo(() => (preview?.rows || []).reduce((sum, row) => sum + Number(row.debit || 0), 0), [preview]);
  const totalCredit = useMemo(() => (preview?.rows || []).reduce((sum, row) => sum + Number(row.credit || 0), 0), [preview]);

  async function uploadAndPreview(event) {
    event.preventDefault();
    if (!file) { setError("Please choose the Company Book Excel file."); return; }
    setBusy(true); setError(""); setMessage(""); setPreview(null); setLedgerMappings({});
    try {
      const form = new FormData();
      form.append("file", file);
      const response = await fetch(`${API}/api/accounting/company-book/preview`, { method: "POST", headers: authHeaders(), body: form });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || "Excel preview failed.");
      setPreview(data);
      const initialMappings = {};
      for (const row of data.rows || []) if (row.matchedLedgerId) initialMappings[row.sourceLedgerName] = row.matchedLedgerId;
      setLedgerMappings(initialMappings);
      if (Array.isArray(data.ledgers)) setLedgers(data.ledgers.map(row => ({ ...row, group: row.group ? { name: row.group, nature: row.nature } : null })));
      if (Array.isArray(data.groups)) setGroups(data.groups);
      setMessage(`${data.totalRows || 0} Company Book row(s) read from sheet “${data.sheetName}”.`);
    } catch (err) { setError(err.message || "Unable to preview Excel file."); }
    finally { setBusy(false); }
  }

  async function createLedgerForSource(sourceName) {
    if (!newLedgerName.trim() || !newLedgerGroup) { setError("Enter the Ledger name and select its Group."); return; }
    setBusy(true); setError("");
    try {
      const response = await fetch(`${API}/api/accounting/ledgers`, {
        method: "POST", headers: jsonHeaders(),
        body: JSON.stringify({ name: newLedgerName.trim(), group: newLedgerGroup }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || "Unable to create Ledger.");
      const created = data.ledger;
      setLedgers(old => [...old.filter(item => String(item._id) !== String(created._id)), created].sort((a, b) => a.name.localeCompare(b.name)));
      setLedgerMappings(old => ({ ...old, [sourceName]: String(created._id) }));
      setCreatingFor(""); setNewLedgerName(""); setNewLedgerGroup("");
      setMessage(`Ledger “${created.name}” created and mapped to “${sourceName}”.`);
    } catch (err) { setError(err.message || "Unable to create Ledger."); }
    finally { setBusy(false); }
  }

  async function importRows() {
    if (!preview?.rows?.length) return;
    if (!bankLedgerId) { setError("Select the Bank Ledger first."); return; }
    if (unmatchedNames.length) { setError(`Map these Ledger name(s) first: ${unmatchedNames.join(", ")}`); return; }
    setBusy(true); setError(""); setMessage("");
    try {
      const rows = preview.rows.map(row => ({
        rowNumber: row.rowNumber,
        date: row.date,
        sourceLedgerName: row.sourceLedgerName,
        particulars: row.particulars,
        voucherType: row.voucherType,
        voucherNumber: row.voucherNumber,
        debit: row.debit,
        credit: row.credit,
      }));
      const response = await fetch(`${API}/api/accounting/company-book/import`, {
        method: "POST", headers: jsonHeaders(),
        body: JSON.stringify({ bankLedgerId, rows, ledgerMappings }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || "Company Book import failed.");
      setMessage(data.message || "Company Book imported successfully.");
      setPreview(null); setFile(null); setLedgerMappings({});
      const fileInput = document.getElementById("company-book-file");
      if (fileInput) fileInput.value = "";
      if (onImported) onImported(data);
    } catch (err) { setError(err.message || "Company Book import failed."); }
    finally { setBusy(false); }
  }

  const mappedRowsCount = (preview?.rows || []).filter(row => row.matchedLedgerId || ledgerMappings[row.sourceLedgerName]).length;

  return (
    <div className="company-book-import">
      <div className="cbi-heading">
        <div>
          <span className="cbi-kicker">ACCOUNTS · EXCEL IMPORT</span>
          <h2>Company Book Import</h2>
          <p>Import Company Book voucher entries into the existing double-entry Accounts ledger.</p>
        </div>
        <div className="cbi-shortcut">Date column = Company Book Voucher Date</div>
      </div>

      {error && <div className="cbi-alert cbi-error">{error}</div>}
      {message && <div className="cbi-alert cbi-success">{message}</div>}

      <div className="cbi-upload-grid">
        <form className="cbi-card" onSubmit={uploadAndPreview}>
          <label htmlFor="company-book-file">Company Book Excel File</label>
          <input id="company-book-file" type="file" accept=".xlsx,.xls,.csv" onChange={event => { setFile(event.target.files?.[0] || null); setPreview(null); setMessage(""); setError(""); }} />
          <small>Supported: .xlsx, .xls and .csv · Maximum 15 MB. “Company Book” sheet or the combined Bank/Company Book sheet is supported.</small>
          <button className="cbi-primary" type="submit" disabled={busy || !file}>{busy ? "Please wait…" : "Read Excel & Preview"}</button>
        </form>

        <div className="cbi-card">
          <label htmlFor="company-book-bank-ledger">Bank Ledger for opposite entry</label>
          <select id="company-book-bank-ledger" value={bankLedgerId} onChange={event => setBankLedgerId(event.target.value)}>
            <option value="">Select Bank Ledger</option>
            {ledgers.map(ledger => <option key={ledger._id} value={ledger._id}>{ledger.name}{ledger.group?.name ? ` · ${ledger.group.name}` : ""}</option>)}
          </select>
          <small>Each Company Book Debit/Credit entry will create the equal and opposite line in this Bank Ledger.</small>
          <div className="cbi-note">The Company Book Date is saved as the Voucher Date. Bank Transaction Date is not substituted.</div>
        </div>
      </div>

      {preview && <>
        <div className="cbi-stats">
          <div><span>Rows Read</span><strong>{preview.totalRows}</strong></div>
          <div><span>Ledger Names Mapped</span><strong>{mappedRowsCount} / {[...new Set(preview.rows.map(row => row.sourceLedgerName))].length}</strong></div>
          <div><span>Company Book Debit</span><strong>{money(totalDebit)}</strong></div>
          <div><span>Company Book Credit</span><strong>{money(totalCredit)}</strong></div>
        </div>

        {unmatchedNames.length > 0 && <div className="cbi-modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="cbi-mapping-title">
          <section className="cbi-card cbi-mapping-card">
          <div className="cbi-section-title"><div><h3 id="cbi-mapping-title">Ledger Mapping Required</h3><p>Exact Ledger name matches are automatic. Select an existing Ledger or create a new Ledger for each unmatched name.</p></div><span className="cbi-warning-count">{unmatchedNames.length} unmatched</span></div>
          {unmatchedNames.map(sourceName => (
            <div className="cbi-map-row" key={sourceName}>
              <div className="cbi-source-name"><strong>{sourceName}</strong><small>Excel Ledger Name</small>
                {preview.rows.find(row => row.sourceLedgerName === sourceName)?.suggestions?.length > 0 && <small>Suggestions: {preview.rows.find(row => row.sourceLedgerName === sourceName).suggestions.map(item => `${item.name}${item.group ? ` (${item.group})` : ""}`).join(" · ")}</small>}
              </div>
              <select value={ledgerMappings[sourceName] || ""} onChange={event => setLedgerMappings(old => ({ ...old, [sourceName]: event.target.value }))}>
                <option value="">Select Existing Ledger</option>
                {ledgers.map(ledger => <option key={ledger._id} value={ledger._id}>{ledger.name}{ledger.group?.name ? ` · ${ledger.group.name}` : ""}</option>)}
              </select>
              <button type="button" className="cbi-secondary" onClick={() => { setCreatingFor(creatingFor === sourceName ? "" : sourceName); setNewLedgerName(sourceName); setNewLedgerGroup(""); }}>Create Ledger</button>
              {creatingFor === sourceName && <div className="cbi-create-ledger">
                <input value={newLedgerName} onChange={event => setNewLedgerName(event.target.value)} placeholder="New Ledger Name" />
                <select value={newLedgerGroup} onChange={event => setNewLedgerGroup(event.target.value)}><option value="">Select Group</option>{groups.map(group => <option key={group._id} value={group._id}>{group.name} · {group.nature}</option>)}</select>
                <button type="button" className="cbi-primary" disabled={busy} onClick={() => createLedgerForSource(sourceName)}>Save & Map</button>
              </div>}
            </div>
          ))}
          </section>
        </div>}

        {preview.rowErrors?.length > 0 && <div className="cbi-alert cbi-error">{preview.rowErrors.length} row(s) were not included because required fields or amounts were invalid: {preview.rowErrors.slice(0, 5).map(item => `Row ${item.rowNumber}: ${item.message}`).join(" · ")}</div>}

        <section className="cbi-card cbi-preview-card">
          <div className="cbi-section-title"><div><h3>Company Book Preview</h3><p>Check Voucher Date, Ledger, Voucher Type, Voucher Number, Debit and Credit before importing.</p></div><button type="button" className="cbi-primary" disabled={busy || unmatchedNames.length > 0 || !bankLedgerId || (preview.rowErrors || []).length > 0} onClick={importRows}>{busy ? "Importing…" : "Import Company Book"}</button></div>
          <div className="cbi-table-wrap"><table className="cbi-table"><thead><tr><th>DATE</th><th>LEDGER NAME</th><th>PARTICULARS</th><th>VOUCHER TYPE</th><th>VOUCHER NO.</th><th>DEBIT (₹)</th><th>CREDIT (₹)</th><th>MAPPING</th></tr></thead><tbody>
            {preview.rows.map((row, index) => <tr key={`${row.rowNumber}-${row.voucherNumber}-${index}`}><td>{formatDate(row.date)}</td><td>{row.sourceLedgerName}</td><td>{row.particulars}</td><td>{row.voucherType}</td><td>{row.voucherNumber}</td><td className="cbi-number">{row.debit ? money(row.debit) : "—"}</td><td className="cbi-number">{row.credit ? money(row.credit) : "—"}</td><td>{row.matchedLedgerId || ledgerMappings[row.sourceLedgerName] ? <span className="cbi-match-ok">Mapped</span> : <span className="cbi-match-pending">Required</span>}</td></tr>)}
          </tbody></table></div>
        </section>
      </>}
      <div className="cbi-footer-note">Imported vouchers are saved in Accounts → Register and Ledger Statements. Re-importing the same rows skips duplicates. Saved Ledger mappings are reused in future imports.</div>
    </div>
  );
}
