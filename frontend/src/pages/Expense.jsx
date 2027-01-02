import React, { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { hasPermission } from "../lib/permissions.js";

/* =========================================================
   API CONFIGURATION
========================================================= */

const API_URL =
  import.meta.env.VITE_API_URL ||
  "https://office-management-system-ikx8.onrender.com";


/* =========================================================
   AUTH
========================================================= */

function getStoredUser() {
  try {
    return JSON.parse(
      localStorage.getItem("user") ||
      localStorage.getItem("currentUser") ||
      "null"
    );
  } catch {
    return null;
  }
}

function canApproveDuplicate() {
  return hasPermission(getStoredUser(), "expense.approve");
}

function isExpenseAdminUser(user = getStoredUser()) {
  return Boolean(user?.isMainAdmin) ||
    String(user?.role || "").trim().toLowerCase() === "admin";
}

function getAuthHeaders() {
  const token = localStorage.getItem("token");

  return {
    "Content-Type": "application/json",
    ...(token
      ? {
          Authorization: "Bearer " + token,
        }
      : {}),
  };
}

/* =========================================================
   TODAY
========================================================= */

function getToday() {
  const date = new Date();

  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");

  return `${year}-${month}-${day}`;
}

/* =========================================================
   INITIAL FORM
========================================================= */

const initialForm = {
  date: getToday(),
  natureOfExpense: "",
  amount: "",
  gpayNo: "",
  payeeName: "",
  billNo: "",
  description: "",
};

function normalizeNatureText(value) {
  return String(value || "")
    .normalize("NFKC")
    .toLocaleLowerCase("en-IN")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .replace(/\s+/g, " ");
}

function editDistance(left, right) {
  const a = Array.from(left);
  const b = Array.from(right);
  const row = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    let previous = row[0];
    row[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const old = row[j];
      row[j] = Math.min(
        row[j] + 1,
        row[j - 1] + 1,
        previous + (a[i - 1] === b[j - 1] ? 0 : 1)
      );
      previous = old;
    }
  }
  return row[b.length];
}

function findNatureMatch(candidate, options) {
  const target = normalizeNatureText(candidate);
  if (!target) return "";
  const normalizedOptions = (options || []).map((name) => ({ name, value: normalizeNatureText(name) }));
  const exact = normalizedOptions.find((item) => item.value === target);
  if (exact) return exact.name;

  let best = null;
  for (const item of normalizedOptions) {
    if (!item.value) continue;
    const longest = Math.max(target.length, item.value.length, 1);
    const score = 1 - editDistance(target, item.value) / longest;
    const targetTokens = new Set(target.split(" "));
    const optionTokens = new Set(item.value.split(" "));
    const intersection = [...targetTokens].filter((token) => optionTokens.has(token)).length;
    const tokenScore = intersection / Math.max(targetTokens.size, optionTokens.size, 1);
    const combined = Math.max(score, tokenScore * 0.92);
    if (!best || combined > best.score) best = { name: item.name, score: combined };
  }
  return best && best.score >= 0.82 ? best.name : "";
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>\"]/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;",
  }[character]));
}

/* =========================================================
   COMPONENT
========================================================= */

export default function Expense() {
  const navigate = useNavigate();
  const currentUser = getStoredUser();
  const canViewExpenses = hasPermission(currentUser, "expense.view");
  const canCreateExpense = hasPermission(currentUser, "expense.create");
  const canDeleteExpense = hasPermission(currentUser, "expense.delete");
  const canApproveExpense = hasPermission(currentUser, "expense.approve");
  const canRejectExpense = hasPermission(currentUser, "expense.reject");
  const isAdmin = isExpenseAdminUser(currentUser);
  const canRecordPayment = isAdmin || canApproveExpense || hasPermission(currentUser, "expense.payment");
  const [activeExpenseTab, setActiveExpenseTab] = useState(canViewExpenses ? "report" : "new");

  const [form, setForm] = useState(initialForm);
  const [natureLines, setNatureLines] = useState([{ id: 1, nature: "", amount: "" }]);
  const [nextNatureLineId, setNextNatureLineId] = useState(2);
  const [editingExpense, setEditingExpense] = useState(null);
  const [editExpenseForm, setEditExpenseForm] = useState(null);
  const [savingExpenseEdit, setSavingExpenseEdit] = useState(false);

  const [expenses, setExpenses] = useState([]);
  const [natureOptions, setNatureOptions] = useState([]);
  const [showNaturePrompt, setShowNaturePrompt] = useState(false);
  const [pendingNatureCandidate, setPendingNatureCandidate] = useState("");
  const [pendingNatureMatch, setPendingNatureMatch] = useState("");
  const [naturePromptSource, setNaturePromptSource] = useState("manual");
  const [savingNature, setSavingNature] = useState(false);
  const [reportFilters, setReportFilters] = useState({
    from: "",
    to: "",
    payee: "",
    nature: "",
  });
  const [exportingExcel, setExportingExcel] = useState(false);
  const [paymentForm, setPaymentForm] = useState({
    expenseId: "", paymentDate: getToday(), amount: "", paymentMode: "upi", reference: "", remarks: "",
  });
  const [savingPayment, setSavingPayment] = useState(false);
  const [paymentDocumentExpense, setPaymentDocumentExpense] = useState(null);
  const [completedPaymentReceipt, setCompletedPaymentReceipt] = useState(null);
  const [paymentImportRows, setPaymentImportRows] = useState([]);
  const [paymentImportFileName, setPaymentImportFileName] = useState("");
  const [paymentImportLoading, setPaymentImportLoading] = useState(false);
  const [paymentImportEngine, setPaymentImportEngine] = useState("");
  const [paymentImportWarning, setPaymentImportWarning] = useState("");

  const [loading, setLoading] = useState(false);
  const [loadingExpenses, setLoadingExpenses] = useState(false);
  const [ocrLoading, setOcrLoading] = useState(false);
  const [ocrStage, setOcrStage] = useState("");
  const [ocrEngine, setOcrEngine] = useState("AI Vision (when enabled) / Tesseract fallback");

  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [ocrTextPreview, setOcrTextPreview] = useState("");

  /* Duplicate */
  const [duplicateExpense, setDuplicateExpense] = useState(null);
  const [showDuplicate, setShowDuplicate] = useState(false);
  const [savingAnyway, setSavingAnyway] = useState(false);

  /* Upload / Scan */
  const [showUploadModal, setShowUploadModal] = useState(false);
  const [selectedFile, setSelectedFile] = useState(null);
  const [previewUrl, setPreviewUrl] = useState("");

  const fileInputRef = useRef(null);
  const cameraInputRef = useRef(null);
  const paymentImportInputRef = useRef(null);

  /* =========================================================
     LOAD
  ========================================================= */

  useEffect(() => {
    loadExpenses();
    loadExpenseNatures();
  }, []);

  /* =========================================================
     CLEAN PREVIEW
  ========================================================= */

  useEffect(() => {
    return () => {
      if (previewUrl) {
        URL.revokeObjectURL(previewUrl);
      }
    };
  }, [previewUrl]);

  /* =========================================================
     LOAD EXPENSES
  ========================================================= */

  async function loadExpenses() {
    if (!canViewExpenses) {
      setExpenses([]);
      setLoadingExpenses(false);
      return;
    }
    try {
      setLoadingExpenses(true);
      setError("");

      const response = await fetch(
        API_URL + "/api/expenses",
        {
          method: "GET",
          headers: getAuthHeaders(),
        }
      );

      const data = await response.json();

      if (!response.ok) {
        throw new Error(
          data.message ||
            "Unable to load expenses."
        );
      }

      setExpenses(data.expenses || []);
    } catch (err) {
      console.error(err);

      setError(
        err.message ||
          "Unable to load expenses."
      );
    } finally {
      setLoadingExpenses(false);
    }
  }

  async function loadExpenseNatures() {
    if (!canViewExpenses && !canCreateExpense) return;
    try {
      const response = await fetch(API_URL + "/api/expenses/natures", {
        method: "GET",
        headers: getAuthHeaders(),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || "Unable to load expense nature options.");
      setNatureOptions(Array.isArray(data.natures) ? data.natures : []);
    } catch (err) {
      console.warn("Expense nature options could not be loaded:", err.message);
    }
  }

  function handleNatureChange(event) {
    const value = event.target.value;
    if (value === "__add_new__") {
      if (!isAdmin) {
        setError("Only an Admin can add a new Nature of Payment.");
        return;
      }
      setPendingNatureCandidate("");
      setPendingNatureMatch("");
      setNaturePromptSource("manual");
      setShowNaturePrompt(true);
      return;
    }
    setForm((previous) => ({ ...previous, natureOfExpense: value }));
    setError("");
    setMessage("");
  }

  function cancelNaturePrompt() {
    setShowNaturePrompt(false);
    setPendingNatureCandidate("");
    setPendingNatureMatch("");
    if (naturePromptSource === "scan") {
      // Do not silently keep an unconfirmed OCR suggestion in the voucher.
      setForm((previous) => ({ ...previous, natureOfExpense: "" }));
      setMessage("Nature scan review was cancelled. Please select a Nature from the dropdown before saving.");
    }
  }

  function useSelectedNature() {
    const selected = String(pendingNatureMatch || "").trim();
    if (!selected) {
      setError("Please select an existing Nature from the dropdown.");
      return;
    }
    setForm((previous) => ({ ...previous, natureOfExpense: selected }));
    setNatureLines((rows) => [{ ...rows[0], nature: selected, amount: rows[0]?.amount || String(form.amount || "") }, ...rows.slice(1)]);
    setShowNaturePrompt(false);
    setPendingNatureCandidate("");
    setPendingNatureMatch("");
    setError("");
    setMessage(`Nature of Payment selected: ${selected}. Please verify the voucher before saving.`);
  }

  async function saveNewNature() {
    if (!isAdmin) {
      setError("Only an Admin can add a new Nature of Payment.");
      return;
    }
    const name = String(pendingNatureCandidate || "").trim();
    if (!name) {
      setError("Please enter the new Nature name.");
      return;
    }
    try {
      setSavingNature(true);
      setError("");
      const response = await fetch(API_URL + "/api/expenses/natures", {
        method: "POST",
        headers: getAuthHeaders(),
        body: JSON.stringify({ name }),
      });
      const data = await response.json();
      if (!response.ok || !data.success) throw new Error(data.message || "Unable to add Nature.");
      const savedName = data.nature?.name || name;
      setNatureOptions((previous) => {
        const alreadyExists = previous.some((item) => normalizeNatureText(item) === normalizeNatureText(savedName));
        return alreadyExists ? previous : [...previous, savedName].sort((a, b) => a.localeCompare(b, "en-IN"));
      });
      setForm((previous) => ({ ...previous, natureOfExpense: savedName }));
      setShowNaturePrompt(false);
      setPendingNatureCandidate("");
      setPendingNatureMatch("");
      setMessage(`Nature “${savedName}” added to the dropdown and selected.`);
    } catch (err) {
      setError(err.message || "Unable to add Nature.");
    } finally {
      setSavingNature(false);
    }
  }

  /* =========================================================
     FORM CHANGE
  ========================================================= */

  function handleChange(event) {
    const { name, value } = event.target;

    setForm((previous) => ({
      ...previous,
      [name]: value,
    }));

    setError("");
    setMessage("");
  }

  /* =========================================================
     RESET FORM
  ========================================================= */

  function resetForm() {
    setForm({
      ...initialForm,
      date: getToday(),
    });
    setOcrTextPreview("");

    setDuplicateExpense(null);
    setShowDuplicate(false);

    clearSelectedFile();

    setError("");
    setMessage("");
  }

  /* =========================================================
     CLEAR FILE
  ========================================================= */

  function clearSelectedFile() {
    if (previewUrl) {
      URL.revokeObjectURL(previewUrl);
    }

    setSelectedFile(null);
    setPreviewUrl("");

    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }

    if (cameraInputRef.current) {
      cameraInputRef.current.value = "";
    }
  }

  /* =========================================================
     OPEN UPLOAD
  ========================================================= */

  function openUploadModal() {
    if (!canCreateExpense) {
      setError("You do not have permission to create or scan an expense.");
      return;
    }
    setShowUploadModal(true);
    setError("");
    setMessage("");
  }

  /* =========================================================
     CLOSE UPLOAD
  ========================================================= */

  function closeUploadModal() {
    if (!ocrLoading) {
      setShowUploadModal(false);
    }
  }

  /* =========================================================
     FILE SELECT
  ========================================================= */

  function handleFileSelect(event) {
    const file = event.target.files?.[0];

    if (!file) {
      return;
    }

    /*
      Tesseract API currently processes image files.
      PDF is intentionally disabled.
    */

    const allowedTypes = [
      "image/jpeg",
      "image/png",
      "image/webp",
      "image/bmp",
      "image/tiff",
    ];

    if (!allowedTypes.includes(file.type)) {
      setError(
        "Please select JPG, PNG, WEBP, BMP or TIFF image."
      );

      event.target.value = "";
      return;
    }

    if (file.size > 10 * 1024 * 1024) {
      setError(
        "File size must be less than 10 MB."
      );

      event.target.value = "";
      return;
    }

    if (previewUrl) {
      URL.revokeObjectURL(previewUrl);
    }

    setSelectedFile(file);

    if (file.type.startsWith("image/")) {
      setPreviewUrl(
        URL.createObjectURL(file)
      );
    } else {
      setPreviewUrl("");
    }

    setError("");
    setMessage("");
  }

  /* =========================================================
     CAMERA
  ========================================================= */

  function openCamera() {
    if (cameraInputRef.current) {
      cameraInputRef.current.click();
    }
  }

  /* =========================================================
     FILE PICKER
  ========================================================= */

  function openFilePicker() {
    if (fileInputRef.current) {
      fileInputRef.current.click();
    }
  }

  /* =========================================================
     TESSERACT OCR
  ========================================================= */

  async function prepareOcrUpload(file) {
    // Keep ordinary voucher scans untouched. Downsize only large phone-camera
    // images to reduce upload time and OCR CPU without degrading small images.
    if (typeof createImageBitmap !== "function" || !file.type.startsWith("image/")) {
      return file;
    }

    let bitmap;
    try {
      bitmap = await createImageBitmap(file);
      const maxSide = 2000;
      const maxBytes = 6 * 1024 * 1024;
      const longestSide = Math.max(bitmap.width, bitmap.height);

      if (longestSide <= maxSide && file.size <= maxBytes) {
        bitmap.close?.();
        return file;
      }

      const scale = Math.min(1, maxSide / Math.max(longestSide, 1));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      const context = canvas.getContext("2d", { alpha: false });

      if (!context) {
        bitmap.close?.();
        return file;
      }

      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      bitmap.close?.();
      bitmap = null;

      const blob = await new Promise((resolve) => {
        canvas.toBlob(resolve, "image/jpeg", 0.86);
      });
      if (!blob) return file;

      const baseName = file.name.replace(/\.[^.]+$/, "") || "expense-voucher";
      return new File([blob], `${baseName}-ocr.jpg`, {
        type: "image/jpeg",
        lastModified: Date.now(),
      });
    } catch (error) {
      bitmap?.close?.();
      console.warn("OCR image optimization skipped:", error);
      return file;
    }
  }

  async function useUploadedBill() {
    if (!canCreateExpense) {
      setError("You do not have permission to scan an expense.");
      return;
    }
    if (!selectedFile) {
      setError("Please select a bill or invoice first.");
      return;
    }

    if (!selectedFile.type.startsWith("image/")) {
      setError("Please select a JPG, PNG, WEBP, BMP or TIFF image.");
      return;
    }

    const token = localStorage.getItem("token");

    if (!token) {
      setError("Your session has expired. Please login again.");
      return;
    }

    try {
      setOcrLoading(true);
      setOcrStage("Connecting to OCR service...");
      setError("");
      setMessage("");

      const apiBase = API_URL.replace(/\/$/, "");
      const authHeaders = {
        Authorization: "Bearer " + token,
      };

      // Warm the Python OCR service first. Render free instances can sleep
      // after idle time; warming separates that startup delay from OCR work.
      const healthResponse = await fetch(apiBase + "/api/ocr/health", {
        method: "GET",
        headers: authHeaders,
      });
      let healthData = {};
      try {
        healthData = await healthResponse.json();
      } catch {
        throw new Error("OCR service health check returned an invalid response.");
      }

      if (healthResponse.status === 401) {
        localStorage.removeItem("token");
        localStorage.removeItem("user");
        throw new Error("Your session has expired. Please login again.");
      }
      if (!healthResponse.ok || !healthData.success || healthData.status !== "healthy") {
        throw new Error(
          healthData.message || "OCR service is not ready. Check the Render OCR service and try again."
        );
      }
      setOcrEngine(healthData.engine || "Tesseract");

      setOcrStage("Preparing image...");
      const uploadFile = await prepareOcrUpload(selectedFile);
      const formData = new FormData();
      formData.append("file", uploadFile);

      setOcrStage("Reading voucher...");
      const response = await fetch(
        apiBase + "/api/ocr",
        {
          method: "POST",
          headers: authHeaders,
          body: formData,
        }
      );

      let data = {};
      try {
        data = await response.json();
      } catch {
        throw new Error("OCR server returned an invalid response.");
      }

      if (response.status === 401) {
        localStorage.removeItem("token");
        localStorage.removeItem("user");
        throw new Error("Your session has expired. Please login again.");
      }

      if (!response.ok || !data.success) {
        throw new Error(
          data.message || data.error || "OCR processing failed."
        );
      }

      if (data.engine) setOcrEngine(data.engine);
      const extractedText = String(data.text || "").trim();
      const lines = Array.isArray(data.lines) ? data.lines : [];
      const ocrFields = data.fields && typeof data.fields === "object"
        ? data.fields
        : {};
      const rawPreview = extractedText || String(ocrFields.rawText || "").trim() || lines.join("\n");

      if (!rawPreview && !Object.values(ocrFields).some((value) => String(value || "").trim())) {
        throw new Error("No readable text or expense fields were found in this image.");
      }

      setOcrTextPreview(rawPreview);
      // Keep manually entered values intact; only replace a form value when
      // the scan returned a non-empty, validated value for that field.
      const scannedNature = String(ocrFields.natureOfExpense || "").trim();
      const matchedNature = scannedNature ? findNatureMatch(scannedNature, natureOptions) : "";
      const detectedFields = {
        date: normalizeOcrDate(ocrFields.date),
        // The Nature dropdown only accepts saved names. An unmatched scan is
        // held for explicit confirmation before it becomes a new dropdown item.
        natureOfExpense: matchedNature,
        amount: normalizeOcrAmount(ocrFields.amount),
        gpayNo: String(ocrFields.gpayNo || "").trim(),
        payeeName: String(ocrFields.payeeName || "").trim(),
        billNo: String(ocrFields.billNo || "").trim(),
        description: String(ocrFields.description || "").trim(),
      };
      const fieldLabels = {
        date: "Date",
        natureOfExpense: "Nature of Expenses",
        amount: "Amount",
        gpayNo: "G-Pay / UPI No",
        payeeName: "Payee Name",
        billNo: "Bill / Invoice No",
        description: "Description / Remark",
      };
      const detectedNames = Object.keys(fieldLabels).filter(
        (key) => Boolean(detectedFields[key]) || (key === "natureOfExpense" && Boolean(scannedNature))
      );

      if (matchedNature) {
        setNatureLines((rows) => [{ ...rows[0], nature: matchedNature, amount: normalizeOcrAmount(ocrFields.amount) || rows[0]?.amount || "" }, ...rows.slice(1)]);
      }
      setForm((previous) => {
        const next = { ...previous };
        Object.entries(detectedFields).forEach(([key, value]) => {
          if (value !== "") next[key] = value;
        });
        if (scannedNature && !matchedNature) next.natureOfExpense = "";
        return next;
      });

      if (scannedNature) {
        setPendingNatureCandidate(scannedNature);
        setPendingNatureMatch(matchedNature || "");
        setNaturePromptSource("scan");
        setShowNaturePrompt(true);
      }

      const engineText = data.engine ? ` Using ${data.engine}.` : "";
      const warningText = data.warning ? ` ${data.warning}` : "";
      if (detectedNames.length === 0) {
        setMessage(
          `The image was read, but no expense field could be confidently identified. Review Raw OCR Text and enter the details manually, or upload a clearer, straight-facing image.${engineText}${warningText}`
        );
      } else {
        const detectedLabels = detectedNames.map((key) => fieldLabels[key]).join(", ");
        const confidenceText = data.confidence != null
          ? ` (${Number(data.confidence).toFixed(0)}% confidence)`
          : "";
        const natureNote = scannedNature
          ? ` Confirm the scanned Nature in the review box before saving.`
          : "";
        setMessage(
          `Filled ${detectedNames.length} of 7 expense fields${confidenceText}: ${detectedLabels}. Please verify all values before saving.${natureNote}${engineText}${warningText}`
        );
      }

      setShowUploadModal(false);
      setSelectedFile(null);
      setPreviewUrl("");
    } catch (err) {
      console.error("OCR ERROR:", err);
      setError(err.message || "Unable to scan the bill.");
    } finally {
      setOcrLoading(false);
      setOcrStage("");
    }
  }

  function normalizeOcrDate(value) {
    if (!value) return "";

    const raw = String(value).trim();

    let match = raw.match(/^(\d{1,2})[.\/|-](\d{1,2})[.\/|-](\d{4})$/);
    let year; let month; let day;
    if (match) {
      [, day, month, year] = match;
    } else {
      match = raw.match(/^(\d{4})[.\/|-](\d{1,2})[.\/|-](\d{1,2})$/);
      if (!match) return "";
      [, year, month, day] = match;
    }
    year = Number(year); month = Number(month); day = Number(day);
    const check = new Date(Date.UTC(year, month - 1, day));
    if (!year || check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) return "";
    return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  }

  function normalizeOcrAmount(value) {
    const raw = String(value || "").replace(/₹|INR|Rs\.?/gi, "").replace(/,/g, "").trim();
    if (!raw || !/^\d+(?:\.\d{1,2})?$/.test(raw)) return "";
    const amount = Number(raw);
    return Number.isFinite(amount) && amount > 0 && amount <= 1000000000 ? String(amount) : "";
  }

  /* =========================================================
     SAVE EXPENSE
  ========================================================= */

  async function saveExpense(
    forceSave = false
  ) {
    if (!canCreateExpense) {
      setError("You do not have permission to create expenses.");
      return;
    }
    try {
      setLoading(true);
      setError("");
      setMessage("");

      const expenseDate = String(form.date || "").trim();
      if (!expenseDate) {
        throw new Error("Please select expense date.");
      }

      const response =
        await fetch(
          API_URL +
            "/api/expenses",
          {
            method: "POST",
            headers: getAuthHeaders(),

            // Send the date explicitly (not only via the spread object).
            body: JSON.stringify({
              ...form,
              natureItems: natureLines.filter((line) => line.nature && Number(line.amount) > 0).map(({ nature, amount }) => ({ natureOfExpense: nature, amount: Number(amount) })),
              amount: natureLines.length ? natureLines.reduce((sum, line) => sum + (Number(line.amount) || 0), 0) : Number(form.amount),
              natureOfExpense: natureLines.filter((line) => line.nature).map((line) => line.nature).join(", ") || form.natureOfExpense,
              date: expenseDate,
              forceSave,
            }),
          }
        );

      const data =
        await response.json();

      if (
        response.status === 409 &&
        data.duplicate
      ) {
        setDuplicateExpense(
          data.existingExpense ||
            null
        );

        setShowDuplicate(true);
        setSavingAnyway(false);

        return;
      }

      if (!response.ok) {
        throw new Error(
          data.message ||
            "Unable to save expense."
        );
      }

      setMessage(
        "Expense saved successfully."
      );

      resetForm();

      await loadExpenses();
    } catch (err) {
      console.error(err);

      setError(
        err.message ||
          "Unable to save expense."
      );
    } finally {
      setLoading(false);
    }
  }

  /* =========================================================
     SUBMIT
  ========================================================= */

  async function handleSubmit(event) {
    event.preventDefault();

    if (!form.date) {
      setError(
        "Please select expense date."
      );
      return;
    }

    if (!natureLines.some((line) => line.nature && Number(line.amount) > 0) && !form.natureOfExpense.trim()) {
      setError(
        "Please enter nature of expense."
      );
      return;
    }

    if (!natureLines.some((line) => line.nature && Number(line.amount) > 0) && (!form.amount || Number(form.amount) <= 0)) {
      setError(
        "Please enter a valid amount."
      );
      return;
    }

    if (!form.payeeName.trim()) {
      setError(
        "Please enter payee name."
      );
      return;
    }

    await saveExpense(false);
  }

  /* =========================================================
     DUPLICATE SAVE
  ========================================================= */

  async function saveDuplicateAnyway() {
    try {
      setSavingAnyway(true);

      await saveExpense(true);
    } finally {
      setSavingAnyway(false);
    }
  }

  /* =========================================================
     ADMIN EDIT EXISTING EXPENSE
  ========================================================= */

  function openEditExpense(expense) {
    if (!isAdmin) {
      setError("Only an Admin can edit saved expense details.");
      return;
    }
    const dateValue = expense?.date ? new Date(expense.date) : new Date();
    setEditingExpense(expense);
    setEditExpenseForm({
      date: Number.isNaN(dateValue.getTime()) ? getToday() : dateValue.toISOString().slice(0, 10),
      natureOfExpense: String(expense?.natureOfExpense || ""),
      amount: String(expense?.amount ?? ""),
      payeeName: String(expense?.payeeName || ""),
      gpayNo: String(expense?.gpayNo || ""),
      billNo: String(expense?.billNo || ""),
      description: String(expense?.description || ""),
    });
    setError("");
    setMessage("");
  }

  function closeEditExpense() {
    if (savingExpenseEdit) return;
    setEditingExpense(null);
    setEditExpenseForm(null);
  }

  function handleEditExpenseChange(event) {
    const { name, value } = event.target;
    setEditExpenseForm((previous) => ({ ...previous, [name]: value }));
  }

  async function saveExpenseEdit(event) {
    event.preventDefault();
    if (!isAdmin || !editingExpense || !editExpenseForm) return;
    if (!editExpenseForm.date || !editExpenseForm.natureOfExpense.trim() ||
        !editExpenseForm.payeeName.trim() || Number(editExpenseForm.amount) <= 0) {
      setError("Please enter Date, Nature of Payment, Payee Name and a valid Amount.");
      return;
    }
    try {
      setSavingExpenseEdit(true);
      setError("");
      const response = await fetch(`${API_URL}/api/expenses/${editingExpense._id}`, {
        method: "PUT",
        headers: getAuthHeaders(),
        body: JSON.stringify({
          ...editExpenseForm,
          amount: Number(editExpenseForm.amount),
        }),
      });
      const data = await response.json();
      if (!response.ok || !data.success) {
        throw new Error(data.message || "Unable to update expense.");
      }
      setMessage("Expense details updated successfully by Admin.");
      setEditingExpense(null);
      setEditExpenseForm(null);
      await loadExpenses();
    } catch (err) {
      setError(err.message || "Unable to update expense.");
    } finally {
      setSavingExpenseEdit(false);
    }
  }

  /* =========================================================
     STATUS
  ========================================================= */

  async function updateStatus(
    id,
    status
  ) {
    const required = status === "approve" ? canApproveExpense : canRejectExpense;
    if (!required) {
      setError("You do not have permission to change this expense status.");
      return;
    }
    try {
      setError("");
      setMessage("");

      const endpoint =
        API_URL +
        "/api/expenses/" +
        id +
        "/" +
        status;

      const response =
        await fetch(
          endpoint,
          {
            method: "PATCH",
            headers:
              getAuthHeaders(),
          }
        );

      const data =
        await response.json();

      if (!response.ok) {
        throw new Error(
          data.message ||
            "Unable to update expense."
        );
      }

      setMessage(
        "Expense " +
          status +
          " successfully."
      );

      await loadExpenses();
    } catch (err) {
      console.error(err);

      setError(
        err.message ||
          "Unable to update expense."
      );
    }
  }

  /* =========================================================
     PAYMENT ENTRY + PAYMENT DOCUMENTS
  ========================================================= */

  function getExpenseDue(expense) {
    return Math.max(0, Number(expense?.amount || 0) - Number(expense?.paidAmount || 0));
  }

  function openPaymentEntry(expense) {
    if (!canRecordPayment) {
      setError("You do not have permission to record expense payments.");
      return;
    }
    const due = getExpenseDue(expense);
    setPaymentForm({
      expenseId: expense?._id || "",
      paymentDate: getToday(),
      amount: due > 0 ? due.toFixed(2) : "",
      paymentMode: "upi",
      reference: "",
      remarks: "",
    });
    setPaymentDocumentExpense(null);
    setError("");
    setMessage("");
    setActiveExpenseTab("payment");
  }

  function handlePaymentExpenseChange(event) {
    const expense = expenses.find((item) => item._id === event.target.value);
    setPaymentForm((previous) => ({
      ...previous,
      expenseId: event.target.value,
      amount: expense ? getExpenseDue(expense).toFixed(2) : "",
    }));
  }

  function suggestPaymentExpenseForImportedRow(transaction) {
    if (transaction?.kind !== "bank_transaction" || transaction?.direction !== "debit") return "";
    const amount = Number(transaction.amount || 0);
    if (!Number.isFinite(amount) || amount <= 0) return "";

    const candidates = pendingPaymentExpenses.filter((expense) => getExpenseDue(expense) + 0.009 >= amount);
    if (!candidates.length) return "";
    const transactionDate = transaction.date ? new Date(`${transaction.date}T00:00:00`) : null;
    const dateDistance = (expense) => {
      const expenseDate = new Date(expense.date);
      if (!transactionDate || Number.isNaN(transactionDate.getTime()) || Number.isNaN(expenseDate.getTime())) return Infinity;
      return Math.abs(transactionDate.getTime() - expenseDate.getTime()) / 86400000;
    };

    const reference = String(transaction.reference || "").trim().toLowerCase();
    if (reference) {
      const referenceMatches = candidates.filter((expense) => String(expense.gpayNo || "").trim().toLowerCase() === reference);
      if (referenceMatches.length === 1) return referenceMatches[0]._id;
    }

    const exactAmount = candidates.filter((expense) => Math.abs(getExpenseDue(expense) - amount) <= 0.009);
    const closeDate = exactAmount.filter((expense) => dateDistance(expense) <= 15);
    if (closeDate.length === 1) return closeDate[0]._id;

    const payee = String(transaction.payeeName || "").trim().toLowerCase();
    if (payee) {
      const payeeMatches = candidates.filter((expense) => {
        const name = String(expense.payeeName || "").trim().toLowerCase();
        return name && (name.includes(payee) || payee.includes(name));
      });
      if (payeeMatches.length === 1) return payeeMatches[0]._id;
    }

    return "";
  }

  function updateImportedPaymentRow(index, changes) {
    setPaymentImportRows((previous) => previous.map((row, rowIndex) =>
      rowIndex === index ? { ...row, ...changes } : row
    ));
  }

  async function handlePaymentStatementFile(event) {
    const file = event.target.files?.[0];
    if (!file) return;
    const extension = String(file.name || "").split(".").pop().toLowerCase();
    const spreadsheet = ["xlsx", "xls", "csv"].includes(extension);
    const document = ["pdf", "jpg", "jpeg", "png", "webp", "bmp", "tif", "tiff"].includes(extension);
    if (!spreadsheet && !document) {
      setError("Upload Excel, CSV, PDF, JPG, PNG, WEBP, BMP or TIFF statement file.");
      event.target.value = "";
      return;
    }
    if (file.size > 15 * 1024 * 1024) {
      setError("Statement file must be smaller than 15 MB.");
      event.target.value = "";
      return;
    }

    const token = localStorage.getItem("token");
    if (!token) {
      setError("Your session has expired. Please login again.");
      event.target.value = "";
      return;
    }

    const formData = new FormData();
    formData.append("file", file);
    const apiBase = API_URL.replace(/\/$/, "");
    const endpoint = spreadsheet ? "/api/expenses/payment-import/preview" : "/api/ocr/bank-statement";

    try {
      setPaymentImportLoading(true);
      setPaymentImportFileName(file.name);
      setPaymentImportRows([]);
      setPaymentImportEngine("");
      setPaymentImportWarning("");
      setError("");
      setMessage("");
      const response = await fetch(apiBase + endpoint, {
        method: "POST",
        headers: { Authorization: "Bearer " + token },
        body: formData,
      });
      const data = await response.json();
      if (!response.ok || !data.success) throw new Error(data.message || data.error || "Unable to read the uploaded statement file.");
      const rows = (Array.isArray(data.transactions) ? data.transactions : []).map((transaction, index) => {
        const row = {
          ...transaction,
          id: transaction.id || `import-${index + 1}`,
          date: String(transaction.date || "").slice(0, 10),
          amount: Number(transaction.amount || 0),
          direction: ["debit", "credit", "unknown"].includes(transaction.direction) ? transaction.direction : "unknown",
          kind: transaction.kind || "unknown",
          paymentMode: ["cash", "bank_transfer", "upi", "cheque", "other"].includes(transaction.paymentMode) ? transaction.paymentMode : "other",
          expenseId: "",
          recorded: false,
        };
        row.expenseId = suggestPaymentExpenseForImportedRow(row);
        return row;
      });
      setPaymentImportRows(rows);
      setPaymentImportEngine(data.engine || (spreadsheet ? "Excel / CSV Reader" : "Statement OCR"));
      setPaymentImportWarning(data.warning || "");
      if (!rows.length) throw new Error("No dated transaction rows were found in this file.");
      setMessage(`${rows.length} transaction row(s) read. Verify debit/credit and select the matching expense before recording payment.`);
    } catch (err) {
      setError(err.message || "Unable to import this statement file.");
    } finally {
      setPaymentImportLoading(false);
      event.target.value = "";
    }
  }

  async function recordImportedPayment(row, rowIndex) {
    if (!canRecordPayment) {
      setError("You do not have permission to record expense payments.");
      return;
    }
    if (row.kind !== "bank_transaction") {
      setError("This row is a ledger entry or receipt, not an outgoing bank payment. It cannot be posted as an Expense Payment.");
      return;
    }
    if (row.direction !== "debit") {
      setError(row.direction === "credit" ? "This is an incoming/credit transaction. Only outgoing/debit transactions can pay an expense." : "Select Debit / Outgoing only after checking the original statement.");
      return;
    }
    const selected = expenses.find((item) => item._id === row.expenseId);
    if (!selected) {
      setError("Select the expense voucher that this bank transaction pays.");
      return;
    }
    const amount = Number(row.amount);
    const due = getExpenseDue(selected);
    if (!row.date || !Number.isFinite(amount) || amount <= 0 || amount > due + 0.009) {
      setError(`Check transaction date and amount. The selected voucher due is ${formatAmount(due)}.`);
      return;
    }

    updateImportedPaymentRow(rowIndex, { saving: true });
    try {
      setError("");
      const response = await fetch(`${API_URL}/api/expenses/${selected._id}/payment`, {
        method: "PATCH",
        headers: getAuthHeaders(),
        body: JSON.stringify({
          paymentDate: row.date,
          amount,
          paymentMode: row.paymentMode || "other",
          reference: row.reference || "",
          remarks: `Imported from ${paymentImportFileName || "statement"}: ${row.description || "Bank statement transaction"}`.slice(0, 1000),
        }),
      });
      const data = await response.json();
      if (!response.ok || !data.success) throw new Error(data.message || "Unable to record imported payment.");
      updateImportedPaymentRow(rowIndex, { saving: false, recorded: true, recordedExpenseId: selected._id });
      setMessage(`Payment ${formatAmount(amount)} recorded for ${selected.payeeName || "selected expense"}.`);
      await loadExpenses();
    } catch (err) {
      updateImportedPaymentRow(rowIndex, { saving: false });
      setError(err.message || "Unable to record imported payment.");
    }
  }

  function clearPaymentImport() {
    setPaymentImportRows([]);
    setPaymentImportFileName("");
    setPaymentImportEngine("");
    setPaymentImportWarning("");
    if (paymentImportInputRef.current) paymentImportInputRef.current.value = "";
  }

  async function savePaymentEntry(event) {
    event.preventDefault();
    if (!canRecordPayment) {
      setError("You do not have permission to record expense payments.");
      return;
    }
    const selected = expenses.find((item) => item._id === paymentForm.expenseId);
    if (!selected) {
      setError("Please select an expense with an outstanding balance.");
      return;
    }
    const amount = Number(paymentForm.amount);
    const due = getExpenseDue(selected);
    if (!paymentForm.paymentDate || !Number.isFinite(amount) || amount <= 0 || amount > due + 0.009) {
      setError(`Enter a valid payment amount. Current due: ${formatAmount(due)}.`);
      return;
    }

    try {
      setSavingPayment(true);
      setError("");
      const response = await fetch(`${API_URL}/api/expenses/${selected._id}/payment`, {
        method: "PATCH",
        headers: getAuthHeaders(),
        body: JSON.stringify({
          paymentDate: paymentForm.paymentDate,
          amount,
          paymentMode: paymentForm.paymentMode,
          reference: paymentForm.reference,
          remarks: paymentForm.remarks,
        }),
      });
      const data = await response.json();
      if (!response.ok || !data.success) throw new Error(data.message || "Unable to save payment entry.");
      setMessage(data.message || "Payment entry saved.");
      setPaymentForm({ expenseId: "", paymentDate: getToday(), amount: "", paymentMode: "upi", reference: "", remarks: "" });
      await loadExpenses();
    } catch (err) {
      setError(err.message || "Unable to save payment entry.");
    } finally {
      setSavingPayment(false);
    }
  }

  function buildPaymentDocumentHtml(expense) {
    const paid = Number(expense?.paidAmount || 0);
    const due = getExpenseDue(expense);
    const paymentStatus = (expense?.paymentStatus || "pending") === "completed" ? "PAYMENT COMPLETED" : "PAYMENT PENDING";
    const paymentRows = Array.isArray(expense?.paymentEntries) ? expense.paymentEntries : [];
    const historyRows = paymentRows.map((entry) => `<tr><td>${escapeHtml(formatDate(entry.paymentDate))}</td><td>${escapeHtml(String(entry.paymentMode || "").replaceAll("_", " ").toUpperCase())}</td><td>${escapeHtml(entry.reference || "-")}</td><td class="amount">${escapeHtml(formatAmount(entry.amount))}</td></tr>`).join("");
    return `<!doctype html><html><head><meta charset="utf-8"><title>Expense Payment Voucher</title><style>
      @page{size:A4;margin:16mm}*{box-sizing:border-box}body{font-family:Arial,Helvetica,sans-serif;color:#17374c;margin:0;font-size:12px}.sheet{border:1.5px solid #183f58;padding:22px;min-height:250mm}.brand{background:#123c55;color:#fff;padding:18px 20px;margin:-22px -22px 18px}.brand .small{font-size:10px;letter-spacing:1.5px;color:#c8d9e2}.brand h1{font-size:22px;margin:7px 0 4px}.brand p{margin:0;color:#d5e3e9;font-size:11px}.status{display:inline-block;margin:2px 0 18px;padding:8px 12px;border:1px solid #d5a92e;background:#fff6d9;color:#765b0c;font-weight:bold;letter-spacing:.6px}.status.complete{border-color:#6db08a;background:#e9f7ee;color:#176b3a}.meta{display:flex;justify-content:space-between;margin:0 0 14px;color:#4b6574;font-size:11px}.section{font-weight:bold;color:#27786e;border-bottom:1px solid #d7e4e8;padding-bottom:7px;margin:20px 0 8px;text-transform:uppercase;letter-spacing:.6px}table{width:100%;border-collapse:collapse}td,th{border:1px solid #dbe4e9;padding:10px;text-align:left}th{width:28%;background:#f2f7f9;color:#536d7a;font-size:10px;text-transform:uppercase}.amount{text-align:right;white-space:nowrap}.totals{margin:14px 0 6px auto;width:310px}.totals td{padding:9px}.totals tr:last-child td{background:#eaf3f5;font-size:14px;font-weight:bold}.note{min-height:42px;border:1px solid #dbe4e9;padding:10px;color:#415867}.signatures{display:grid;grid-template-columns:1fr 1fr;gap:44px 34px;margin-top:68px}.signatures div{border-top:1px solid #607986;padding-top:8px;text-align:center;color:#536d7a;font-size:10px}.footer{margin-top:32px;text-align:center;color:#81929b;font-size:9px}@media print{body{print-color-adjust:exact;-webkit-print-color-adjust:exact}.sheet{min-height:250mm}}</style></head><body><main class="sheet"><header class="brand"><div class="small">OFFICE MANAGEMENT SYSTEM</div><h1>EXPENSE PAYMENT VOUCHER</h1><p>Payment record and outstanding expense statement</p></header><div class="status ${paymentStatus === "PAYMENT COMPLETED" ? "complete" : ""}">${paymentStatus}</div><div class="meta"><span>Voucher ID: ${escapeHtml(String(expense?._id || "").slice(-10).toUpperCase() || "-")}</span><span>Generated: ${escapeHtml(new Date().toLocaleString("en-IN"))}</span></div><div class="section">Expense Details</div><table><tbody><tr><th>Expense Date</th><td>${escapeHtml(formatDate(expense?.date))}</td></tr><tr><th>Nature of Payment</th><td>${escapeHtml(expense?.natureOfExpense || "-")}</td></tr><tr><th>Payee Name</th><td>${escapeHtml(expense?.payeeName || "-")}</td></tr><tr><th>Bill No</th><td>${escapeHtml(expense?.billNo || "-")}</td></tr><tr><th>G-Pay / UPI No</th><td>${escapeHtml(expense?.gpayNo || "-")}</td></tr><tr><th>Description</th><td>${escapeHtml(expense?.description || "-")}</td></tr></tbody></table><table class="totals"><tbody><tr><td>Expense Amount</td><td class="amount">${escapeHtml(formatAmount(expense?.amount))}</td></tr><tr><td>Paid Amount</td><td class="amount">${escapeHtml(formatAmount(paid))}</td></tr><tr><td>Balance Due</td><td class="amount">${escapeHtml(formatAmount(due))}</td></tr></tbody></table><div class="section">Payment History</div><table><thead><tr><th>Payment Date</th><th>Mode</th><th>Reference No</th><th class="amount">Amount</th></tr></thead><tbody>${historyRows || '<tr><td colspan="4">No payment has been recorded yet.</td></tr>'}</tbody></table><div class="section">Remarks</div><div class="note">${escapeHtml(expense?.description || "-")}</div><div class="signatures"><div>Prepared By</div><div>Checked / Approved By</div><div>Paid By</div><div>Received By</div></div><div class="footer">This is a system-generated expense payment document.</div></main><script>window.onload=function(){window.focus();window.print();};<\/script></body></html>`;
  }

  function downloadPaymentDocument(format) {
    const expense = paymentDocumentExpense;
    if (!expense) return;
    const html = buildPaymentDocumentHtml(expense);
    const baseName = `expense-payment-${String(expense._id || "voucher").slice(-8)}`;

    if (format === "pdf") {
      const printWindow = window.open("", "_blank");
      if (!printWindow) {
        setError("Please allow pop-ups to create the PDF payment document.");
        return;
      }
      printWindow.document.open();
      printWindow.document.write(html);
      printWindow.document.close();
      setPaymentDocumentExpense(null);
      return;
    }

    const canvas = document.createElement("canvas");
    canvas.width = 1240;
    canvas.height = 1754;
    const context = canvas.getContext("2d");
    if (!context) {
      setError("Your browser could not create the image document.");
      return;
    }
    const paid = Number(expense.paidAmount || 0);
    const due = getExpenseDue(expense);
    const lines = [
      ["Expense Date", formatDate(expense.date)],
      ["Nature of Payment", expense.natureOfExpense || "-"],
      ["Payee Name", expense.payeeName || "-"],
      ["Bill No", expense.billNo || "-"],
      ["G-Pay / UPI No", expense.gpayNo || "-"],
      ["Description", expense.description || "-"],
      ["Expense Amount", formatAmount(expense.amount)],
      ["Paid Amount", formatAmount(paid)],
      ["Balance Due", formatAmount(due)],
      ["Payment Status", expense.paymentStatus === "completed" ? "PAYMENT COMPLETED" : "PAYMENT PENDING"],
    ];
    context.fillStyle = "#ffffff"; context.fillRect(0, 0, canvas.width, canvas.height);
    context.strokeStyle = "#123c55"; context.lineWidth = 3; context.strokeRect(38, 38, 1164, 1678);
    context.fillStyle = "#123c55"; context.fillRect(40, 40, 1160, 220);
    context.fillStyle = "#c8d9e2"; context.font = "bold 20px Arial"; context.fillText("OFFICE MANAGEMENT SYSTEM", 86, 92);
    context.fillStyle = "#ffffff"; context.font = "bold 40px Arial"; context.fillText("EXPENSE PAYMENT VOUCHER", 86, 158);
    context.fillStyle = "#d5e3e9"; context.font = "20px Arial"; context.fillText("Payment record and outstanding expense statement", 86, 205);
    context.fillStyle = expense.paymentStatus === "completed" ? "#e9f7ee" : "#fff6d9"; context.fillRect(86, 292, 370, 54);
    context.fillStyle = expense.paymentStatus === "completed" ? "#176b3a" : "#765b0c"; context.font = "bold 22px Arial"; context.fillText(expense.paymentStatus === "completed" ? "PAYMENT COMPLETED" : "PAYMENT PENDING", 105, 326);
    context.fillStyle = "#4b6574"; context.font = "18px Arial"; context.fillText(`Voucher ID: ${String(expense._id || "").slice(-10).toUpperCase() || "-"}`, 86, 390);
    context.fillText(`Generated: ${new Date().toLocaleString("en-IN")}`, 720, 390);
    let y = 460;
    context.fillStyle = "#27786e"; context.font = "bold 22px Arial"; context.fillText("EXPENSE DETAILS", 86, y);
    y += 24;
    for (let index = 0; index < lines.length; index += 1) {
      const [label, value] = lines[index];
      const isTotal = index >= 6;
      const rowHeight = label === "Description" ? 88 : 70;
      context.fillStyle = isTotal ? (label === "Balance Due" ? "#eaf3f5" : "#f3f7f8") : (index % 2 ? "#ffffff" : "#f7fafb");
      context.fillRect(86, y, 1068, rowHeight);
      context.strokeStyle = "#dbe4e9"; context.lineWidth = 1; context.strokeRect(86, y, 1068, rowHeight);
      context.fillStyle = "#536d7a"; context.font = "bold 18px Arial"; context.fillText(label.toUpperCase(), 108, y + 42);
      context.fillStyle = "#17374c"; context.font = isTotal ? "bold 22px Arial" : "20px Arial";
      const textValue = String(value);
      const max = 690;
      if (context.measureText(textValue).width > max) {
        let chunk = ""; let valueY = y + 38;
        for (const word of textValue.split(/\s+/)) {
          const next = chunk ? `${chunk} ${word}` : word;
          if (context.measureText(next).width > max && chunk) { context.fillText(chunk, 430, valueY); valueY += 25; chunk = word; } else chunk = next;
        }
        if (chunk) context.fillText(chunk, 430, valueY);
      } else context.fillText(textValue, 430, y + 42);
      y += rowHeight;
    }
    y += 42;
    context.fillStyle = "#27786e"; context.font = "bold 22px Arial"; context.fillText("AUTHORIZATION", 86, y);
    y += 95;
    const signatureLabels = ["Prepared By", "Checked / Approved By", "Paid By", "Received By"];
    signatureLabels.forEach((label, index) => {
      const x = index % 2 === 0 ? 110 : 650;
      const yy = y + Math.floor(index / 2) * 145;
      context.strokeStyle = "#607986"; context.beginPath(); context.moveTo(x, yy); context.lineTo(x + 430, yy); context.stroke();
      context.fillStyle = "#536d7a"; context.font = "18px Arial"; context.fillText(label, x + 110, yy + 32);
    });
    context.fillStyle = "#81929b"; context.font = "16px Arial"; context.textAlign = "center"; context.fillText("This is a system-generated expense payment document.", canvas.width / 2, 1670);
    canvas.toBlob((blob) => {
      if (!blob) { setError("Unable to generate the image document."); return; }
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url; link.download = `${baseName}.${format === "jpg" ? "jpg" : "png"}`;
      document.body.appendChild(link); link.click(); link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1500);
      setPaymentDocumentExpense(null);
    }, format === "jpg" ? "image/jpeg" : "image/png", 0.94);
  }

  function getPaymentModeLabel(value) {
    const labels = {
      cash: "Cash",
      bank_transfer: "Bank Transfer",
      upi: "UPI",
      cheque: "Cheque",
      other: "Other",
    };
    return labels[String(value || "").toLowerCase()] || "Other";
  }

  function getPaymentRecordedTime(payment) {
    if (!payment?.recordedAt) return "-";
    const date = new Date(payment.recordedAt);
    return Number.isNaN(date.getTime()) ? "-" : date.toLocaleString("en-IN");
  }

  function getPaymentProgress(expense, payment, fallbackIndex = 0) {
    const entries = Array.isArray(expense?.paymentEntries) ? expense.paymentEntries : [];
    const selectedIndex = payment?._id
      ? entries.findIndex((entry) => String(entry._id) === String(payment._id))
      : fallbackIndex;
    const safeIndex = selectedIndex >= 0 ? selectedIndex : fallbackIndex;
    const paidUntilTransaction = entries
      .slice(0, safeIndex + 1)
      .reduce((sum, entry) => sum + Number(entry.amount || 0), 0);
    return {
      paid: paidUntilTransaction,
      due: Math.max(0, Number(expense?.amount || 0) - paidUntilTransaction),
    };
  }

  function buildCompletedPaymentReceiptHtml(selection) {
    const { expense, payment, index = 0 } = selection || {};
    const progress = getPaymentProgress(expense, payment, index);
    const receiptNo = payment?.reference || String(payment?._id || `${expense?._id || "PAY"}-${index + 1}`).slice(-16).toUpperCase();
    const rows = [
      ["Payment Date", formatDate(payment?.paymentDate)],
      ["Payment Recorded At", getPaymentRecordedTime(payment)],
      ["Expense Date", formatDate(expense?.date)],
      ["Nature of Payment", expense?.natureOfExpense || "-"],
      ["Payee Name", expense?.payeeName || "-"],
      ["Bill No", expense?.billNo || "-"],
      ["G-Pay / UPI No", expense?.gpayNo || "-"],
      ["Payment Mode", getPaymentModeLabel(payment?.paymentMode)],
      ["Transaction / UTR Reference", payment?.reference || "-"],
      ["Transaction Remarks", payment?.remarks || "-"],
      ["Expense Description", expense?.description || "-"],
    ];
    const htmlRows = rows.map(([label, value]) => `<tr><th>${escapeHtml(label)}</th><td>${escapeHtml(value)}</td></tr>`).join("");

    return `<!doctype html><html><head><meta charset="utf-8"><title>Payment Receipt ${escapeHtml(receiptNo)}</title><style>
      @page{size:A4;margin:15mm}*{box-sizing:border-box}body{font-family:Arial,Helvetica,sans-serif;color:#17374c;margin:0;font-size:12px;background:#fff}.sheet{border:1.5px solid #183f58;padding:22px;min-height:260mm}.brand{background:#123c55;color:#fff;padding:18px 20px;margin:-22px -22px 18px}.brand .small{font-size:10px;letter-spacing:1.5px;color:#c8d9e2}.brand h1{font-size:23px;margin:7px 0 4px}.brand p{margin:0;color:#d5e3e9;font-size:11px}.status{display:inline-block;margin:2px 0 18px;padding:8px 12px;border:1px solid #6db08a;background:#e9f7ee;color:#176b3a;font-weight:bold;letter-spacing:.6px}.meta{display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;margin:0 0 14px;color:#4b6574;font-size:11px}.section{font-weight:bold;color:#27786e;border-bottom:1px solid #d7e4e8;padding-bottom:7px;margin:20px 0 8px;text-transform:uppercase;letter-spacing:.6px}table{width:100%;border-collapse:collapse}td,th{border:1px solid #dbe4e9;padding:10px;text-align:left;vertical-align:top}th{width:34%;background:#f2f7f9;color:#536d7a;font-size:10px;text-transform:uppercase}.totals{margin:14px 0 6px auto;width:360px}.totals td{padding:10px}.totals tr:last-child td{background:#e9f7ee;color:#176b3a;font-size:15px;font-weight:bold}.note{min-height:38px;border:1px solid #dbe4e9;padding:10px;color:#415867;white-space:pre-wrap}.signatures{display:grid;grid-template-columns:1fr 1fr;gap:52px 34px;margin-top:68px}.signatures div{border-top:1px solid #607986;padding-top:8px;text-align:center;color:#536d7a;font-size:10px}.footer{margin-top:32px;text-align:center;color:#81929b;font-size:9px}@media print{body{print-color-adjust:exact;-webkit-print-color-adjust:exact}.sheet{min-height:260mm}}
      </style></head><body><main class="sheet"><header class="brand"><div class="small">OFFICE MANAGEMENT SYSTEM</div><h1>PAYMENT COMPLETION RECEIPT</h1><p>Individual expense payment transaction record</p></header><div class="status">PAYMENT COMPLETED</div><div class="meta"><span>Receipt / UTR: ${escapeHtml(receiptNo)}</span><span>Expense Voucher ID: ${escapeHtml(String(expense?._id || "").slice(-10).toUpperCase() || "-")}</span></div><div class="section">Transaction Details</div><table><tbody>${htmlRows}</tbody></table><div class="section">Payment Summary</div><table class="totals"><tbody><tr><td>Original Expense Amount</td><td style="text-align:right">${escapeHtml(formatAmount(expense?.amount))}</td></tr><tr><td>This Transaction Amount</td><td style="text-align:right">${escapeHtml(formatAmount(payment?.amount))}</td></tr><tr><td>Total Paid Through This Transaction</td><td style="text-align:right">${escapeHtml(formatAmount(progress.paid))}</td></tr><tr><td>Balance After This Transaction</td><td style="text-align:right">${escapeHtml(formatAmount(progress.due))}</td></tr></tbody></table><div class="section">Remarks</div><div class="note">${escapeHtml(payment?.remarks || expense?.description || "-")}</div><div class="signatures"><div>Prepared By</div><div>Checked / Approved By</div><div>Paid By</div><div>Received By</div></div><div class="footer">This is a system-generated payment receipt for the selected transaction.</div></main><script>window.onload=function(){window.focus();window.print();};<\/script></body></html>`;
  }

  function downloadCompletedPaymentReceipt(format, shareToWhatsApp = false) {
    const selection = completedPaymentReceipt;
    if (!selection?.expense || !selection?.payment) return;
    const { expense, payment, index = 0 } = selection;
    const referenceSlug = String(payment.reference || payment._id || `${expense._id}-${index + 1}`)
      .replace(/[^a-z0-9_-]+/gi, "-")
      .slice(-32);
    const paymentSuffix = String(payment._id || `${index + 1}`).slice(-6);
    const baseName = `payment-receipt-${referenceSlug || "transaction"}-${paymentSuffix}`;

    if (format === "pdf") {
      const printWindow = window.open("", "_blank");
      if (!printWindow) {
        setError("Please allow pop-ups to save the PDF payment receipt.");
        return;
      }
      printWindow.document.open();
      printWindow.document.write(buildCompletedPaymentReceiptHtml(selection));
      printWindow.document.close();
      setCompletedPaymentReceipt(null);
      return;
    }

    const canvas = document.createElement("canvas");
    canvas.width = 1240;
    canvas.height = 1754;
    const context = canvas.getContext("2d");
    if (!context) {
      setError("Your browser could not create the payment receipt image.");
      return;
    }

    const progress = getPaymentProgress(expense, payment, index);
    const lines = [
      ["Receipt / UTR", payment.reference || String(payment._id || "-")],
      ["Payment Date", formatDate(payment.paymentDate)],
      ["Recorded At", getPaymentRecordedTime(payment)],
      ["Expense Date", formatDate(expense.date)],
      ["Nature of Payment", expense.natureOfExpense || "-"],
      ["Payee Name", expense.payeeName || "-"],
      ["Bill No", expense.billNo || "-"],
      ["G-Pay / UPI No", expense.gpayNo || "-"],
      ["Payment Mode", getPaymentModeLabel(payment.paymentMode)],
      ["Transaction Reference", payment.reference || "-"],
      ["Transaction Remarks", payment.remarks || "-"],
      ["Expense Description", expense.description || "-"],
      ["Original Expense Amount", formatAmount(expense.amount)],
      ["This Transaction Amount", formatAmount(payment.amount)],
      ["Total Paid Through This Transaction", formatAmount(progress.paid)],
      ["Balance After This Transaction", formatAmount(progress.due)],
    ];

    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.strokeStyle = "#123c55";
    context.lineWidth = 3;
    context.strokeRect(38, 38, 1164, 1678);
    context.fillStyle = "#123c55";
    context.fillRect(40, 40, 1160, 230);
    context.fillStyle = "#c8d9e2";
    context.font = "bold 20px Arial";
    context.fillText("OFFICE MANAGEMENT SYSTEM", 86, 92);
    context.fillStyle = "#ffffff";
    context.font = "bold 42px Arial";
    context.fillText("PAYMENT COMPLETION RECEIPT", 86, 158);
    context.fillStyle = "#d5e3e9";
    context.font = "20px Arial";
    context.fillText("Individual expense payment transaction record", 86, 207);
    context.fillStyle = "#e9f7ee";
    context.fillRect(86, 300, 380, 58);
    context.fillStyle = "#176b3a";
    context.font = "bold 23px Arial";
    context.fillText("PAYMENT COMPLETED", 105, 338);
    context.fillStyle = "#4b6574";
    context.font = "18px Arial";
    context.fillText(`Expense Voucher ID: ${String(expense._id || "").slice(-10).toUpperCase() || "-"}`, 86, 408);

    let y = 470;
    lines.forEach(([label, value], indexValue) => {
      const isAmount = indexValue >= 12;
      const valueText = String(value ?? "-");
      context.font = isAmount ? "bold 20px Arial" : "19px Arial";
      const maxWidth = 690;
      const words = valueText.split(/\s+/);
      const wrapped = [];
      let current = "";
      words.forEach((word) => {
        const candidate = current ? `${current} ${word}` : word;
        if (context.measureText(candidate).width > maxWidth && current) {
          wrapped.push(current);
          current = word;
        } else current = candidate;
      });
      if (current) wrapped.push(current);
      const rowHeight = Math.max(64, 28 + wrapped.length * 25);
      context.fillStyle = isAmount ? (label.startsWith("Balance") ? "#e9f7ee" : "#f2f7f9") : (indexValue % 2 ? "#ffffff" : "#f7fafb");
      context.fillRect(86, y, 1068, rowHeight);
      context.strokeStyle = "#dbe4e9";
      context.lineWidth = 1;
      context.strokeRect(86, y, 1068, rowHeight);
      context.fillStyle = "#536d7a";
      context.font = "bold 17px Arial";
      context.fillText(label.toUpperCase(), 108, y + Math.min(39, rowHeight - 13));
      context.fillStyle = "#17374c";
      context.font = isAmount ? "bold 20px Arial" : "19px Arial";
      wrapped.forEach((line, lineIndex) => context.fillText(line, 430, y + 29 + lineIndex * 25));
      y += rowHeight;
    });

    context.fillStyle = "#81929b";
    context.font = "16px Arial";
    context.textAlign = "center";
    context.fillText("This is a system-generated receipt for the selected payment transaction.", canvas.width / 2, 1690);
    canvas.toBlob((blob) => {
      if (!blob) {
        setError("Unable to generate the payment receipt image.");
        return;
      }
      const extension = format === "jpg" ? "jpg" : "png";
      const fileName = `${baseName}.${extension}`;
      if (shareToWhatsApp) {
        const message = [
          "Payment Details",
          `Payee Name: ${expense.payeeName || "-"}`,
          `G-Pay / UPI No: ${expense.gpayNo || "-"}`,
          `Amount: ${formatAmount(payment.amount)}`,
          `Nature of Payment: ${expense.natureOfExpense || "-"}`,
        ].join("\n");
        const receiptFile = new File([blob], fileName, { type: format === "jpg" ? "image/jpeg" : "image/png" });
        if (navigator.share && navigator.canShare && navigator.canShare({ files: [receiptFile] })) {
          navigator.share({ title: "Payment Receipt", text: message, files: [receiptFile] })
            .then(() => setCompletedPaymentReceipt(null))
            .catch((shareError) => {
              if (shareError?.name !== "AbortError") setError("WhatsApp sharing was not completed. Please download the receipt and share it manually.");
            });
          return;
        }
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = fileName;
        document.body.appendChild(link);
        link.click();
        link.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 1500);
        const whatsappUrl = `https://wa.me/?text=${encodeURIComponent(`${message}\n\nReceipt image downloaded. Please attach the downloaded file.`)}`;
        window.open(whatsappUrl, "_blank", "noopener,noreferrer");
        setMessage("Receipt image downloaded. WhatsApp opened with payment details; attach the downloaded image.");
        setCompletedPaymentReceipt(null);
        return;
      }
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = fileName;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1500);
      setCompletedPaymentReceipt(null);
    }, format === "jpg" ? "image/jpeg" : "image/png", 0.94);
  }

  /* =========================================================
     DELETE
  ========================================================= */

  async function deleteExpense(id) {
    if (!canDeleteExpense) {
      setError("You do not have permission to delete expenses.");
      return;
    }
    const confirmed =
      window.confirm(
        "Are you sure you want to delete this expense?"
      );

    if (!confirmed) {
      return;
    }

    try {
      setError("");
      setMessage("");

      const response =
        await fetch(
          API_URL +
            "/api/expenses/" +
            id,
          {
            method: "DELETE",
            headers:
              getAuthHeaders(),
          }
        );

      const data =
        await response.json();

      if (!response.ok) {
        throw new Error(
          data.message ||
            "Unable to delete expense."
        );
      }

      setMessage(
        "Expense deleted successfully."
      );

      await loadExpenses();
    } catch (err) {
      console.error(err);

      setError(
        err.message ||
          "Unable to delete expense."
      );
    }
  }

  /* =========================================================
     FORMAT DATE
  ========================================================= */

  function formatDate(value) {
    if (!value) {
      return "-";
    }

    const date =
      new Date(value);

    if (
      Number.isNaN(
        date.getTime()
      )
    ) {
      return value;
    }

    return date.toLocaleDateString(
      "en-IN"
    );
  }

  /* =========================================================
     FORMAT AMOUNT
  ========================================================= */

  function formatAmount(value) {
    return Number(
      value || 0
    ).toLocaleString(
      "en-IN",
      {
        style: "currency",
        currency: "INR",
        maximumFractionDigits: 2,
      }
    );
  }

  /* =========================================================
     STATUS CLASS
  ========================================================= */

  function statusClass(status) {
    if (
      status === "approved"
    ) {
      return "status approved";
    }

    if (
      status === "rejected"
    ) {
      return "status rejected";
    }

    return "status pending";
  }

  /* =========================================================
     SUMMARY
  ========================================================= */

  const pendingCount =
    expenses.filter(
      (item) =>
        item.status ===
        "pending"
    ).length;

  const approvedCount =
    expenses.filter(
      (item) =>
        item.status ===
        "approved"
    ).length;

  const rejectedCount =
    expenses.filter(
      (item) =>
        item.status ===
        "rejected"
    ).length;

  const totalAmount =
    expenses.reduce(
      (total, item) =>
        total +
        Number(
          item.amount || 0
        ),
      0
    );

  const pendingPaymentExpenses = expenses.filter((item) => getExpenseDue(item) > 0.009);
  const completedPaymentExpenses = expenses.filter((item) => (item.paymentStatus || "pending") === "completed");
  const completedPaymentTransactions = completedPaymentExpenses
    .flatMap((expense) => (Array.isArray(expense.paymentEntries) ? expense.paymentEntries : []).map((payment, index) => ({ expense, payment, index })))
    .sort((left, right) => new Date(right.payment.paymentDate || 0) - new Date(left.payment.paymentDate || 0));
  const completedExpensesWithoutPaymentHistory = completedPaymentExpenses.filter((expense) => !Array.isArray(expense.paymentEntries) || expense.paymentEntries.length === 0);
  const totalPaymentDue = pendingPaymentExpenses.reduce((total, item) => total + getExpenseDue(item), 0);

  function updateReportFilter(event) {
    const { name, value } = event.target;
    setReportFilters((previous) => ({ ...previous, [name]: value }));
  }

  function expenseDateKey(value) {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "";
    return date.toISOString().slice(0, 10);
  }

  const reportRows = expenses.filter((expense) => {
    const dateKey = expenseDateKey(expense.date);
    const payeeMatches = !reportFilters.payee || String(expense.payeeName || "").toLocaleLowerCase("en-IN") === reportFilters.payee.toLocaleLowerCase("en-IN");
    const natureMatches = !reportFilters.nature || String(expense.natureOfExpense || "").toLocaleLowerCase("en-IN") === reportFilters.nature.toLocaleLowerCase("en-IN");
    const fromMatches = !reportFilters.from || dateKey >= reportFilters.from;
    const toMatches = !reportFilters.to || dateKey <= reportFilters.to;
    return payeeMatches && natureMatches && fromMatches && toMatches;
  }).sort((a, b) => new Date(a.date) - new Date(b.date));

  const reportTotal = reportRows.reduce((total, item) => total + Number(item.amount || 0), 0);
  const dateWiseSummary = Object.values(reportRows.reduce((accumulator, item) => {
    const key = expenseDateKey(item.date) || "Unknown";
    if (!accumulator[key]) accumulator[key] = { label: key, count: 0, amount: 0 };
    accumulator[key].count += 1;
    accumulator[key].amount += Number(item.amount || 0);
    return accumulator;
  }, {})).sort((a, b) => a.label.localeCompare(b.label));
  const payeeWiseSummary = Object.values(reportRows.reduce((accumulator, item) => {
    const key = String(item.payeeName || "Unknown").trim() || "Unknown";
    if (!accumulator[key]) accumulator[key] = { label: key, count: 0, amount: 0 };
    accumulator[key].count += 1;
    accumulator[key].amount += Number(item.amount || 0);
    return accumulator;
  }, {})).sort((a, b) => b.amount - a.amount);

  function buildReportQuery() {
    const params = new URLSearchParams();
    if (reportFilters.from) params.set("from", reportFilters.from);
    if (reportFilters.to) params.set("to", reportFilters.to);
    if (reportFilters.payee) params.set("payee", reportFilters.payee);
    if (reportFilters.nature) params.set("nature", reportFilters.nature);
    return params.toString();
  }

  async function downloadExcelReport() {
    try {
      setExportingExcel(true);
      setError("");
      const query = buildReportQuery();
      const response = await fetch(`${API_URL}/api/expenses/report.xlsx${query ? `?${query}` : ""}`, {
        method: "GET",
        headers: getAuthHeaders(),
      });
      if (!response.ok) {
        let messageText = "Unable to download Excel report.";
        try { const data = await response.json(); messageText = data.message || messageText; } catch {}
        throw new Error(messageText);
      }
      const blob = await response.blob();
      const objectUrl = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = objectUrl;
      anchor.download = `Expense-Report-${reportFilters.from || "All"}-to-${reportFilters.to || "All"}.xlsx`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(objectUrl);
      setMessage("Excel expense report downloaded successfully.");
    } catch (err) {
      setError(err.message || "Unable to download Excel report.");
    } finally {
      setExportingExcel(false);
    }
  }

  function downloadPdfReport() {
    const printWindow = window.open("", "_blank");
    if (!printWindow) {
      setError("Please allow pop-ups for this site to create the PDF report.");
      return;
    }
    const detailRows = reportRows.map((item) => `
      <tr>
        <td>${escapeHtml(formatDate(item.date))}</td>
        <td>${escapeHtml(item.payeeName || "-")}</td>
        <td>${escapeHtml(item.natureOfExpense || "-")}</td>
        <td>${escapeHtml(item.billNo || "-")}</td>
        <td class="amount">${escapeHtml(formatAmount(item.amount))}</td>
        <td>${escapeHtml(item.paymentStatus || "pending")}</td>
        <td>${escapeHtml(item.status || "pending")}</td>
      </tr>`).join("");
    const dateRows = dateWiseSummary.map((item) => `<tr><td>${escapeHtml(item.label)}</td><td>${item.count}</td><td class="amount">${escapeHtml(formatAmount(item.amount))}</td></tr>`).join("");
    const payeeRows = payeeWiseSummary.map((item) => `<tr><td>${escapeHtml(item.label)}</td><td>${item.count}</td><td class="amount">${escapeHtml(formatAmount(item.amount))}</td></tr>`).join("");
    const period = `${reportFilters.from || "All dates"} to ${reportFilters.to || "All dates"}`;
    const selectedPayee = reportFilters.payee || "All payees";
    const selectedNature = reportFilters.nature || "All nature";
    printWindow.document.open();
    printWindow.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>Expense Report</title><style>
      body{font-family:Arial, sans-serif;color:#172b4d;padding:24px;font-size:11px}h1{font-size:22px;margin:0 0 6px}h2{font-size:15px;margin:22px 0 8px}.muted{color:#64748b;margin:0 0 14px}.summary{display:flex;gap:24px;margin:14px 0 20px}.summary div{border:1px solid #dbe3ef;padding:10px 14px;border-radius:8px}.summary b{display:block;font-size:16px;margin-top:4px}table{width:100%;border-collapse:collapse;margin:8px 0 16px}th,td{border:1px solid #dbe3ef;padding:7px;text-align:left;vertical-align:top}th{background:#f1f5f9}td.amount{text-align:right;white-space:nowrap}.empty{padding:14px;text-align:center;color:#64748b}@media print{body{padding:0}h2{break-after:avoid}table{break-inside:auto}tr{break-inside:avoid}}
      </style></head><body>
      <h1>Expense Report</h1><p class="muted">Period: ${escapeHtml(period)} | Payee: ${escapeHtml(selectedPayee)} | Nature: ${escapeHtml(selectedNature)} | Generated: ${escapeHtml(new Date().toLocaleString("en-IN"))}</p>
      <div class="summary"><div>Vouchers<b>${reportRows.length}</b></div><div>Total Amount<b>${escapeHtml(formatAmount(reportTotal))}</b></div></div>
      <h2>Expense Details</h2><table><thead><tr><th>Date</th><th>Payee</th><th>Nature</th><th>Bill No</th><th>Amount</th><th>Payment Status</th><th>Approval Status</th></tr></thead><tbody>${detailRows || '<tr><td colspan="7" class="empty">No expenses found for selected filters.</td></tr>'}</tbody></table>
      <h2>Date-wise Summary</h2><table><thead><tr><th>Date</th><th>Vouchers</th><th>Total Amount</th></tr></thead><tbody>${dateRows || '<tr><td colspan="3" class="empty">No data</td></tr>'}</tbody></table>
      <h2>Payee-wise Summary</h2><table><thead><tr><th>Payee</th><th>Vouchers</th><th>Total Amount</th></tr></thead><tbody>${payeeRows || '<tr><td colspan="3" class="empty">No data</td></tr>'}</tbody></table>
      <script>window.onload=function(){window.focus();window.print();};<\/script></body></html>`);
    printWindow.document.close();
  }

  /* =========================================================
     UI
  ========================================================= */

  return (
    <div className="expense-page">

      {/* HEADER */}

      <div className="expense-header">

        <div>
          <h1>
            Expenses
          </h1>

          <p>
            Expense management · Reports · Voucher entry · Payment entry
          </p>
        </div>

        <div className="header-actions">

          {canViewExpenses && (
            <button
              className="refresh-button"
              type="button"
              onClick={loadExpenses}
              disabled={loadingExpenses}
            >
              {loadingExpenses ? "Loading..." : "↻ Refresh"}
            </button>
          )}

          <button
            className="expense-dashboard-button"
            type="button"
            onClick={() => navigate("/dashboard")}
          >
            ← Back to Dashboard
          </button>

        </div>

      </div>

      {/* EXPENSE WORKSPACE TABS */}
      <nav className="expense-tabs" aria-label="Expense sections">
        {canViewExpenses && (
          <button type="button" className={activeExpenseTab === "report" ? "active" : ""} onClick={() => setActiveExpenseTab("report")} aria-current={activeExpenseTab === "report" ? "page" : undefined}>
            <span className="expense-tab-icon">▤</span> Expense Report
          </button>
        )}
        {canCreateExpense && (
          <button type="button" className={activeExpenseTab === "new" ? "active" : ""} onClick={() => setActiveExpenseTab("new")} aria-current={activeExpenseTab === "new" ? "page" : undefined}>
            <span className="expense-tab-icon">＋</span> New Expense
          </button>
        )}
        {canViewExpenses && (
          <button type="button" className={activeExpenseTab === "existing" ? "active" : ""} onClick={() => setActiveExpenseTab("existing")} aria-current={activeExpenseTab === "existing" ? "page" : undefined}>
            <span className="expense-tab-icon">▣</span> Existing Expenses
          </button>
        )}
        {canRecordPayment && (
          <button type="button" className={activeExpenseTab === "payment" ? "active" : ""} onClick={() => setActiveExpenseTab("payment")} aria-current={activeExpenseTab === "payment" ? "page" : undefined}>
            <span className="expense-tab-icon">₹</span> Payment Entry
          </button>
        )}
      </nav>

      {/* ALERT */}

      {message && (
        <div className="alert success">
          <span>✓</span>
          <span>
            {message}
          </span>
        </div>
      )}

      {error && (
        <div className="alert error">
          <span>!</span>
          <span>
            {error}
          </span>
        </div>
      )}

      {canCreateExpense && ocrTextPreview && (
        <details className="ocr-text-review">
          <summary>View raw OCR text for manual checking</summary>
          <pre>{ocrTextPreview}</pre>
        </details>
      )}

      {/* SUMMARY */}

      {canViewExpenses && activeExpenseTab === "report" && (
      <div className="top-summary-grid">

        <div className="top-summary-card">
          <div className="top-summary-icon blue">
            ₹
          </div>

          <div>
            <span>
              Total Expense
            </span>

            <strong>
              {formatAmount(
                totalAmount
              )}
            </strong>
          </div>
        </div>

        <div className="top-summary-card">
          <div className="top-summary-icon orange">
            ⏳
          </div>

          <div>
            <span>
              Pending
            </span>

            <strong>
              {pendingCount}
            </strong>
          </div>
        </div>

        <div className="top-summary-card">
          <div className="top-summary-icon green">
            ✓
          </div>

          <div>
            <span>
              Approved
            </span>

            <strong>
              {approvedCount}
            </strong>
          </div>
        </div>

        <div className="top-summary-card">
          <div className="top-summary-icon red">
            ×
          </div>

          <div>
            <span>
              Rejected
            </span>

            <strong>
              {rejectedCount}
            </strong>
          </div>
        </div>

      </div>
      )}

      {/* DATE / PAYEE / NATURE EXPENSE REPORT */}
      {canViewExpenses && activeExpenseTab === "report" && (
        <section className="expense-report-card">
          <div className="report-heading-row">
            <div>
              <h2>Expense Report</h2>
              <p>Date-wise and Payee-wise expense statement</p>
            </div>
            <div className="report-download-actions">
              <button type="button" className="report-excel-button" onClick={downloadExcelReport} disabled={exportingExcel}>
                {exportingExcel ? "Preparing Excel..." : "⬇ Download Excel"}
              </button>
              <button type="button" className="report-pdf-button" onClick={downloadPdfReport}>
                ⬇ Download PDF
              </button>
            </div>
          </div>

          <div className="report-filter-grid">
            <div className="field"><label>From Date</label><input type="date" name="from" value={reportFilters.from} onChange={updateReportFilter} /></div>
            <div className="field"><label>To Date</label><input type="date" name="to" value={reportFilters.to} min={reportFilters.from || undefined} onChange={updateReportFilter} /></div>
            <div className="field"><label>Payee Name</label><select name="payee" value={reportFilters.payee} onChange={updateReportFilter}><option value="">All Payees</option>{[...new Set(expenses.map((item) => String(item.payeeName || "").trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, "en-IN")).map((name) => <option key={name} value={name}>{name}</option>)}</select></div>
            <div className="field"><label>Nature</label><select name="nature" value={reportFilters.nature} onChange={updateReportFilter}><option value="">All Nature</option>{natureOptions.map((name) => <option key={name} value={name}>{name}</option>)}</select></div>
            <div className="report-filter-reset"><button type="button" onClick={() => setReportFilters({ from: "", to: "", payee: "", nature: "" })}>Reset Filters</button></div>
          </div>

          <div className="report-summary-strip">
            <div><span>Matching Vouchers</span><strong>{reportRows.length}</strong></div>
            <div><span>Total Expense</span><strong>{formatAmount(reportTotal)}</strong></div>
          </div>

          <div className="report-summary-tables">
            <div className="report-summary-panel">
              <h3>Date-wise Summary</h3>
              <div className="report-mini-table-wrap"><table><thead><tr><th>Date</th><th>Vouchers</th><th>Total</th></tr></thead><tbody>{dateWiseSummary.length ? dateWiseSummary.map((item) => <tr key={item.label}><td>{item.label}</td><td>{item.count}</td><td>{formatAmount(item.amount)}</td></tr>) : <tr><td colSpan="3">No data</td></tr>}</tbody></table></div>
            </div>
            <div className="report-summary-panel">
              <h3>Payee-wise Summary</h3>
              <div className="report-mini-table-wrap"><table><thead><tr><th>Payee</th><th>Vouchers</th><th>Total</th></tr></thead><tbody>{payeeWiseSummary.length ? payeeWiseSummary.map((item) => <tr key={item.label}><td>{item.label}</td><td>{item.count}</td><td>{formatAmount(item.amount)}</td></tr>) : <tr><td colSpan="3">No data</td></tr>}</tbody></table></div>
            </div>
          </div>

          <div className="report-details-table">
            <h3>Filtered Expense Details</h3>
            <div className="table-wrapper"><table><thead><tr><th>Date</th><th>Payee</th><th>Nature</th><th>Bill No</th><th>Amount</th><th>Payment Status</th><th>Approval Status</th></tr></thead><tbody>{reportRows.length ? reportRows.map((item) => <tr key={item._id}><td>{formatDate(item.date)}</td><td>{item.payeeName || "-"}</td><td>{item.natureOfExpense || "-"}</td><td>{item.billNo || "-"}</td><td><strong>{formatAmount(item.amount)}</strong></td><td><span className={`payment-status ${(item.paymentStatus || "pending") === "completed" ? "completed" : "pending"}`}>{(item.paymentStatus || "pending") === "completed" ? "Payment Completed" : "Payment Pending"}</span></td><td><span className={statusClass(item.status)}>{item.status || "pending"}</span></td></tr>) : <tr><td colSpan="7" className="report-empty-cell">No expenses match the selected filters.</td></tr>}</tbody></table></div>
          </div>
          <p className="report-pdf-note">PDF button opens the print window. Choose “Save as PDF” in your browser to download the PDF file.</p>
        </section>
      )}

      {/* FORM + SUMMARY */}

      {activeExpenseTab === "new" && (canCreateExpense || canViewExpenses) && (
      <div className="expense-grid">

        {/* FORM */}

        {canCreateExpense && (
        <section className="expense-card">

          <div className="card-title-row">

            <div className="card-title">

              <div className="card-title-icon">
                ₹
              </div>

              <div>
                <h2>
                  New Expense
                </h2>

                <p>
                  Enter expense
                  details
                </p>
              </div>

            </div>

            <button
              type="button"
              className="small-upload-button"
              onClick={
                openUploadModal
              }
            >
              📷 Scan / Upload
            </button>

          </div>

          <form
            onSubmit={
              handleSubmit
            }
          >

            <div className="form-grid">

              <div className="field">

                <label>
                  Date *
                </label>

                <input
                  type="date"
                  name="date"
                  value={
                    form.date
                  }
                  onChange={
                    handleChange
                  }
                  required
                />

              </div>

              <div className="field">

                <label>
                  Nature of Expenses *
                </label>

                <select
                  name="natureOfExpense"
                  value={form.natureOfExpense}
                  onChange={handleNatureChange}
                  required
                >
                  <option value="">Select Nature of Payment</option>
                  {natureOptions.map((name) => (
                    <option key={name} value={name}>{name}</option>
                  ))}
                  {isAdmin && <option value="__add_new__">+ Add New Nature (Admin)</option>}
                </select>

              </div>

              <div className="field full-width">
                <label>Nature of Payment Details (Multiple Nature) *</label>
                {natureLines.map((line) => (
                  <div key={line.id} className="form-grid" style={{ marginBottom: 8 }}>
                    <div className="field">
                      <select aria-label="Nature of Payment" value={line.nature} onChange={(event) => setNatureLines((rows) => rows.map((row) => row.id === line.id ? { ...row, nature: event.target.value } : row))}>
                        <option value="">Select Nature</option>
                        {natureOptions.map((name) => <option key={name} value={name}>{name}</option>)}
                      </select>
                    </div>
                    <div className="field">
                      <input aria-label="Nature amount" type="number" min="0.01" step="0.01" placeholder="Amount for this Nature" value={line.amount} onChange={(event) => setNatureLines((rows) => rows.map((row) => row.id === line.id ? { ...row, amount: event.target.value } : row))} />
                    </div>
                    <button type="button" onClick={() => setNatureLines((rows) => rows.length > 1 ? rows.filter((row) => row.id !== line.id) : rows)}>Remove</button>
                  </div>
                ))}
                <button type="button" onClick={() => { setNatureLines((rows) => [...rows, { id: nextNatureLineId, nature: "", amount: "" }]); setNextNatureLineId((id) => id + 1); }}>+ Add Another Nature</button>
                <strong>Total Amount: {formatAmount(natureLines.reduce((sum, line) => sum + (Number(line.amount) || 0), 0))}</strong>
              </div>

              <div className="field">

                <label>
                  Amount *
                </label>

                <input
                  type="number"
                  name="amount"
                  value={
                    form.amount
                  }
                  onChange={
                    handleChange
                  }
                  placeholder="0.00"
                  min="0"
                  step="0.01"
                  required
                />

              </div>

              <div className="field">

                <label>
                  G-Pay / UPI No
                </label>

                <input
                  type="text"
                  name="gpayNo"
                  value={
                    form.gpayNo
                  }
                  onChange={
                    handleChange
                  }
                  placeholder="UPI reference number"
                />

              </div>

              <div className="field">

                <label>
                  Payee Name *
                </label>

                <input
                  type="text"
                  name="payeeName"
                  value={
                    form.payeeName
                  }
                  onChange={
                    handleChange
                  }
                  placeholder="Enter payee name"
                  required
                />

              </div>

              <div className="field">

                <label>
                  Bill / Invoice No
                </label>

                <input
                  type="text"
                  name="billNo"
                  value={
                    form.billNo
                  }
                  onChange={
                    handleChange
                  }
                  placeholder="Bill / Invoice No"
                />

              </div>

              <div className="field full-width">

                <label>
                  Description / Remark
                </label>

                <textarea
                  name="description"
                  value={
                    form.description
                  }
                  onChange={
                    handleChange
                  }
                  placeholder="Enter description or remark"
                  rows="4"
                />

              </div>

            </div>

            {selectedFile && (
              <div className="selected-file-box">

                <div className="file-icon">
                  📄
                </div>

                <div className="file-info">

                  <strong>
                    {
                      selectedFile.name
                    }
                  </strong>

                  <span>
                    {(
                      selectedFile.size /
                      1024 /
                      1024
                    ).toFixed(2)}{" "}
                    MB
                  </span>

                </div>

                <button
                  type="button"
                  className="remove-file-button"
                  onClick={
                    clearSelectedFile
                  }
                >
                  ×
                </button>

              </div>
            )}

            <div className="form-actions">

              <button
                type="button"
                className="secondary-button"
                onClick={
                  resetForm
                }
                disabled={
                  loading ||
                  ocrLoading
                }
              >
                Clear
              </button>

              <button
                type="submit"
                className="primary-button"
                disabled={
                  loading ||
                  ocrLoading
                }
              >
                {loading
                  ? "Saving..."
                  : "Save Expense"}
              </button>

            </div>

          </form>

        </section>
        )}

        {/* SUMMARY */}

        {canViewExpenses && (
        <section className="expense-card summary-card">

          <div className="summary-header">

            <div>
              <h2>
                Expense Summary
              </h2>

              <p>
                Current expense
                status
              </p>
            </div>

            <div className="summary-main-icon">
              ₹
            </div>

          </div>

          <div className="summary-item">
            <span>
              Total Entries
            </span>

            <strong>
              {expenses.length}
            </strong>
          </div>

          <div className="summary-item">
            <span>
              Pending
            </span>

            <strong className="orange-text">
              {pendingCount}
            </strong>
          </div>

          <div className="summary-item">
            <span>
              Approved
            </span>

            <strong className="green-text">
              {approvedCount}
            </strong>
          </div>

          <div className="summary-item">
            <span>
              Rejected
            </span>

            <strong className="red-text">
              {rejectedCount}
            </strong>
          </div>

          <div className="summary-total">
            <span>
              Total Amount
            </span>

            <strong>
              {formatAmount(
                totalAmount
              )}
            </strong>
          </div>

        </section>
        )}

      </div>
      )}

      {/* EXISTING EXPENSES */}

      {canViewExpenses && activeExpenseTab === "existing" && (
      <section className="expense-card existing-card">

        <div className="existing-header">

          <div>
            <h2>
              Existing Expenses
            </h2>

            <p>
              All expenses stored
              in MongoDB
            </p>
          </div>

          <div className="existing-actions">

            {canCreateExpense && (
              <button
                type="button"
                className="outline-upload-button"
                onClick={openUploadModal}
              >
                + Add Bill
              </button>
            )}

            <span className="count-badge">
              {expenses.length}
            </span>

          </div>

        </div>

        {loadingExpenses ? (
          <div className="empty-state">

            <div className="loading-spinner">
              ⟳
            </div>

            <p>
              Loading expenses...
            </p>

          </div>
        ) : expenses.length === 0 ? (
          <div className="empty-state">

            <div className="empty-icon">
              ₹
            </div>

            <h4>
              No expenses found
            </h4>

            <p>
              Start by adding
              your first office
              expense.
            </p>

            {canCreateExpense && (
              <button
                type="button"
                className="empty-action"
                onClick={openUploadModal}
              >
                📎 Upload / Scan Bill
              </button>
            )}

          </div>
        ) : (
          <div className="table-wrapper">

            <table>

              <thead>

                <tr>
                  <th>Date</th>
                  <th>Nature</th>
                  <th>Payee</th>
                  <th>Bill No</th>
                  <th>G-Pay No</th>
                  <th>Amount</th>
                  <th>Status</th>
                  <th>Action</th>
                </tr>

              </thead>

              <tbody>

                {expenses.map(
                  (expense) => (
                    <tr
                      key={
                        expense._id
                      }
                    >

                      <td>
                        {formatDate(
                          expense.date
                        )}
                      </td>

                      <td>

                        <strong>
                          {
                            expense.natureOfExpense
                          }
                        </strong>

                        {expense.description && (
                          <small>
                            {
                              expense.description
                            }
                          </small>
                        )}

                      </td>

                      <td>
                        {
                          expense.payeeName
                        }
                      </td>

                      <td>
                        {expense.billNo ||
                          "-"}
                      </td>

                      <td>
                        {expense.gpayNo ||
                          "-"}
                      </td>

                      <td>
                        {(expense.paymentStatus || "pending") === "pending" ? (
                          <button type="button" className="amount-document-button" title="Click to create a standard payment document" onClick={() => setPaymentDocumentExpense(expense)}>
                            {formatAmount(expense.amount)}
                          </button>
                        ) : (
                          <strong>{formatAmount(expense.amount)}</strong>
                        )}
                        {Number(expense.paidAmount || 0) > 0 && <small className="payment-paid-subtext">Paid: {formatAmount(expense.paidAmount)} · Due: {formatAmount(getExpenseDue(expense))}</small>}
                      </td>

                      <td>
                        <span className={`payment-status ${(expense.paymentStatus || "pending") === "completed" ? "completed" : "pending"}`}>
                          {(expense.paymentStatus || "pending") === "completed" ? "Payment Completed" : "Payment Pending"}
                        </span>
                        <small className="approval-status-subtext">Approval: {expense.status || "pending"}</small>
                      </td>

                      <td>

                        <div className="action-buttons">

                          {canRecordPayment && getExpenseDue(expense) > 0.009 && (
                            <button type="button" className="payment-entry-action" onClick={() => openPaymentEntry(expense)}>
                              Record Payment
                            </button>
                          )}

                          {isAdmin && (
                            <button
                              className="secondary-button"
                              type="button"
                              onClick={() => openEditExpense(expense)}
                            >
                              Edit
                            </button>
                          )}

                          {expense.status === "pending" && canApproveExpense && (
                              <button
                                className="approve-button"
                                type="button"
                                onClick={() =>
                                  updateStatus(
                                    expense._id,
                                    "approve"
                                  )
                                }
                              >
                                ✓ Approve
                              </button>
                          )}

                          {expense.status === "pending" && canRejectExpense && (
                              <button
                                className="reject-button"
                                type="button"
                                onClick={() =>
                                  updateStatus(
                                    expense._id,
                                    "reject"
                                  )
                                }
                              >
                                × Reject
                              </button>
                          )}

                          {canDeleteExpense && (
                          <button
                            className="delete-button"
                            type="button"
                            onClick={() =>
                              deleteExpense(
                                expense._id
                              )
                            }
                          >
                            Delete
                          </button>
                          )}

                        </div>

                      </td>

                    </tr>
                  )
                )}

              </tbody>

            </table>

          </div>
        )}

      </section>
      )}

      {/* PAYMENT ENTRY */}
      {canRecordPayment && activeExpenseTab === "payment" && (
        <section className="expense-card payment-entry-card">
          <div className="existing-header">
            <div>
              <h2>Payment Entry</h2>
              <p>Record full or partial payments against existing expense vouchers.</p>
            </div>
            <span className="count-badge">{pendingPaymentExpenses.length} Pending</span>
          </div>

          <div className="payment-summary-grid">
            <div><span>Pending Vouchers</span><strong>{pendingPaymentExpenses.length}</strong></div>
            <div><span>Total Amount Due</span><strong>{formatAmount(totalPaymentDue)}</strong></div>
            <div><span>Completed Vouchers</span><strong>{completedPaymentExpenses.length}</strong></div>
          </div>

          <div className="payment-import-panel">
            <div className="payment-import-heading">
              <div>
                <h3>Import Bank / UPI Statement</h3>
                <p>Upload Excel, CSV, PDF or a statement screenshot. The file is read into a preview; nothing is posted until you choose an expense and click Record Payment.</p>
              </div>
              {paymentImportRows.length > 0 && <button type="button" className="payment-import-clear" onClick={clearPaymentImport}>Clear Import</button>}
            </div>
            <div className="payment-import-upload-row">
              <input
                ref={paymentImportInputRef}
                type="file"
                accept=".xlsx,.xls,.csv,.pdf,.jpg,.jpeg,.png,.webp,.bmp,.tif,.tiff"
                onChange={handlePaymentStatementFile}
                disabled={paymentImportLoading}
              />
              {paymentImportLoading && <span className="payment-import-reading">Reading file and detecting transactions...</span>}
            </div>
            {paymentImportFileName && <div className="payment-import-meta"><strong>{paymentImportFileName}</strong>{paymentImportEngine && <span>Reader: {paymentImportEngine}</span>}</div>}
            {paymentImportWarning && <div className="payment-import-warning">{paymentImportWarning}</div>}
            {paymentImportRows.length > 0 && (
              <>
                <div className="payment-import-note">Review every row. Incoming credits and party-ledger invoice rows are shown for reference but cannot be posted as outgoing expense payments. Duplicate UTR/transaction references will be rejected.</div>
                <div className="table-wrapper payment-import-table-wrap">
                  <table className="payment-import-table">
                    <thead>
                      <tr><th>Date / Time</th><th>Description / Payee</th><th>Mode</th><th>UTR / Reference</th><th>Amount (₹)</th><th>Direction</th><th>Match Expense</th><th>Action</th></tr>
                    </thead>
                    <tbody>
                      {paymentImportRows.map((row, index) => {
                        const rowCanPost = row.kind === "bank_transaction" && row.direction === "debit" && !row.recorded;
                        const compatibleExpenses = pendingPaymentExpenses.filter((expense) => getExpenseDue(expense) + 0.009 >= Number(row.amount || 0));
                        return (
                          <tr key={row.id || index} className={row.recorded ? "payment-import-recorded-row" : ""}>
                            <td>
                              <input type="date" value={row.date || ""} onChange={(event) => updateImportedPaymentRow(index, { date: event.target.value })} disabled={row.recorded} />
                              {row.time && <small>{row.time}</small>}
                            </td>
                            <td className="payment-import-description-cell">
                              <span>{row.description || row.payeeName || "-"}</span>
                              {row.kind !== "bank_transaction" && <small>{row.kind === "receipt" ? "Incoming receipt - not an expense payment" : row.kind === "ledger_entry" ? "Party ledger entry - not a bank payment" : "Not confirmed as a bank payment"}</small>}
                            </td>
                            <td>{row.paymentMode === "upi" ? "UPI" : row.paymentMode === "bank_transfer" ? "Bank" : row.paymentMode === "cheque" ? "Cheque" : row.paymentMode === "cash" ? "Cash" : "Other"}</td>
                            <td><input type="text" value={row.reference || ""} onChange={(event) => updateImportedPaymentRow(index, { reference: event.target.value })} disabled={row.recorded} /></td>
                            <td><input type="number" min="0.01" step="0.01" value={row.amount || ""} onChange={(event) => updateImportedPaymentRow(index, { amount: event.target.value })} disabled={row.recorded} /></td>
                            <td>
                              <select value={row.direction || "unknown"} onChange={(event) => updateImportedPaymentRow(index, { direction: event.target.value })} disabled={row.recorded || row.kind === "ledger_entry" || row.kind === "receipt"}>
                                <option value="unknown">Check</option><option value="debit">Debit / Outgoing</option><option value="credit">Credit / Incoming</option>
                              </select>
                            </td>
                            <td>
                              <select value={row.expenseId || ""} onChange={(event) => updateImportedPaymentRow(index, { expenseId: event.target.value })} disabled={row.recorded || !rowCanPost}>
                                <option value="">Select pending expense</option>
                                {compatibleExpenses.map((expense) => <option key={expense._id} value={expense._id}>{expense.payeeName} · {expense.natureOfExpense} · Due {formatAmount(getExpenseDue(expense))}</option>)}
                              </select>
                            </td>
                            <td>
                              {row.recorded ? <span className="payment-status completed">Recorded</span> : (
                                <button type="button" className="payment-entry-action" disabled={!rowCanPost || !row.expenseId || row.saving} onClick={() => recordImportedPayment(row, index)}>
                                  {row.saving ? "Saving..." : row.kind !== "bank_transaction" ? "Not a payment" : row.direction !== "debit" ? "Debit required" : "Record Payment"}
                                </button>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </div>

          <form className="payment-entry-form" onSubmit={savePaymentEntry}>
            <div className="payment-entry-title">Record Payment</div>
            <div className="payment-form-grid">
              <div className="full-width">
                <label htmlFor="payment-expense-id">Select Expense / Payee *</label>
                <select id="payment-expense-id" value={paymentForm.expenseId} onChange={handlePaymentExpenseChange} required>
                  <option value="">Select pending expense</option>
                  {pendingPaymentExpenses.map((item) => (
                    <option key={item._id} value={item._id}>
                      {formatDate(item.date)} · {item.payeeName} · {item.natureOfExpense} · Due {formatAmount(getExpenseDue(item))}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="payment-date">Payment Date *</label>
                <input id="payment-date" type="date" value={paymentForm.paymentDate} onChange={(event) => setPaymentForm((previous) => ({ ...previous, paymentDate: event.target.value }))} required />
              </div>
              <div>
                <label htmlFor="payment-amount">Payment Amount (₹) *</label>
                <input id="payment-amount" type="number" min="0.01" step="0.01" value={paymentForm.amount} onChange={(event) => setPaymentForm((previous) => ({ ...previous, amount: event.target.value }))} required />
              </div>
              <div>
                <label htmlFor="payment-mode">Payment Mode *</label>
                <select id="payment-mode" value={paymentForm.paymentMode} onChange={(event) => setPaymentForm((previous) => ({ ...previous, paymentMode: event.target.value }))}>
                  <option value="upi">G-Pay / UPI</option>
                  <option value="bank_transfer">Bank Transfer / NEFT / RTGS</option>
                  <option value="cash">Cash</option>
                  <option value="cheque">Cheque</option>
                  <option value="other">Other</option>
                </select>
              </div>
              <div>
                <label htmlFor="payment-reference">Transaction / Cheque No</label>
                <input id="payment-reference" type="text" value={paymentForm.reference} onChange={(event) => setPaymentForm((previous) => ({ ...previous, reference: event.target.value }))} maxLength={150} placeholder="Enter transaction reference" />
              </div>
              <div className="full-width">
                <label htmlFor="payment-remarks">Remarks</label>
                <textarea id="payment-remarks" value={paymentForm.remarks} onChange={(event) => setPaymentForm((previous) => ({ ...previous, remarks: event.target.value }))} rows="2" maxLength={1000} placeholder="Optional payment note" />
              </div>
            </div>
            <div className="payment-form-footer">
              {paymentForm.expenseId && (() => { const selected = expenses.find((item) => item._id === paymentForm.expenseId); return selected ? <span>Current due: <strong>{formatAmount(getExpenseDue(selected))}</strong></span> : null; })()}
              <button type="submit" className="primary-button" disabled={savingPayment || !pendingPaymentExpenses.length}>
                {savingPayment ? "Saving Payment..." : "Save Payment Entry"}
              </button>
            </div>
          </form>

          <div className="payment-entry-title payment-register-title">Pending Payment Register</div>
          <div className="table-wrapper">
            <table className="payment-register-table">
              <thead><tr><th>Date</th><th>Nature</th><th>Payee</th><th>Bill No</th><th>Amount</th><th>Paid</th><th>Due</th><th>Action</th></tr></thead>
              <tbody>
                {pendingPaymentExpenses.length ? pendingPaymentExpenses.map((item) => (
                  <tr key={item._id}>
                    <td>{formatDate(item.date)}</td><td>{item.natureOfExpense || "-"}</td><td>{item.payeeName || "-"}</td><td>{item.billNo || "-"}</td>
                    <td>{formatAmount(item.amount)}</td><td>{formatAmount(item.paidAmount || 0)}</td><td><strong>{formatAmount(getExpenseDue(item))}</strong></td>
                    <td><button type="button" className="payment-entry-action" onClick={() => setPaymentForm({ expenseId: item._id, paymentDate: getToday(), amount: getExpenseDue(item).toFixed(2), paymentMode: "upi", reference: "", remarks: "" })}>Select</button></td>
                  </tr>
                )) : <tr><td colSpan="8" className="report-empty-cell">There are no pending payments.</td></tr>}
              </tbody>
            </table>
          </div>

          <div className="payment-entry-title payment-register-title">Completed Payment Transactions</div>
          <p className="payment-completed-help">Each row is an individual recorded payment. Select View / Download to create a receipt for that transaction only.</p>
          <div className="table-wrapper">
            <table className="payment-register-table completed-payment-table">
              <thead><tr><th>Payment Date</th><th>Nature</th><th>Payee</th><th>Bill No</th><th>Mode</th><th>UTR / Reference</th><th>Transaction Amount</th><th>Status</th><th>Action</th></tr></thead>
              <tbody>
                {completedPaymentTransactions.length ? completedPaymentTransactions.map(({ expense, payment, index }) => (
                  <tr key={`${expense._id}-${payment._id || index}`}>
                    <td>{formatDate(payment.paymentDate)}</td>
                    <td>{expense.natureOfExpense || "-"}</td>
                    <td>{expense.payeeName || "-"}</td>
                    <td>{expense.billNo || "-"}</td>
                    <td>{getPaymentModeLabel(payment.paymentMode)}</td>
                    <td>{payment.reference || "-"}</td>
                    <td><strong>{formatAmount(payment.amount)}</strong></td>
                    <td><span className="payment-status completed">Payment Completed</span></td>
                    <td><button type="button" className="payment-entry-action" onClick={() => setCompletedPaymentReceipt({ expense, payment, index })}>View / Download</button></td>
                  </tr>
                )) : <tr><td colSpan="9" className="report-empty-cell">No individual payment transaction details are recorded for completed expenses yet.</td></tr>}
              </tbody>
            </table>
          </div>
          {completedExpensesWithoutPaymentHistory.length > 0 && (
            <div className="payment-import-warning">
              {completedExpensesWithoutPaymentHistory.length} older completed expense(s) have no individual payment history saved. A transaction-specific receipt cannot be created for those records until their payment details are entered.
            </div>
          )}
        </section>
      )}

      {paymentDocumentExpense && (
        <div className="modal-overlay" onMouseDown={(event) => { if (event.target === event.currentTarget) setPaymentDocumentExpense(null); }}>
          <div className="payment-document-modal">
            <div className="upload-modal-header">
              <div><div className="modal-title-icon">▤</div><div><h2>Payment Document</h2><p>Download a standard expense payment voucher.</p></div></div>
              <button type="button" className="close-modal-button" onClick={() => setPaymentDocumentExpense(null)}>×</button>
            </div>
            <div className="payment-document-body">
              <div className="payment-document-status"><span className="payment-status pending">Payment Pending</span><strong>{formatAmount(paymentDocumentExpense.amount)}</strong></div>
              <div><b>Payee:</b> {paymentDocumentExpense.payeeName || "-"}</div>
              <div><b>Nature:</b> {paymentDocumentExpense.natureOfExpense || "-"}</div>
              <div><b>Bill No:</b> {paymentDocumentExpense.billNo || "-"}</div>
              <p>Select a download format. PDF opens the print dialog; choose “Save as PDF”. JPG and PNG download as image files.</p>
              <div className="payment-document-format-actions">
                <button type="button" onClick={() => downloadPaymentDocument("pdf")}>Download PDF</button>
                <button type="button" onClick={() => downloadPaymentDocument("jpg")}>Download JPG</button>
                <button type="button" onClick={() => downloadPaymentDocument("png")}>Download PNG</button>
              </div>
            </div>
          </div>
        </div>
      )}

      {completedPaymentReceipt && (
        <div className="modal-overlay" onMouseDown={(event) => { if (event.target === event.currentTarget) setCompletedPaymentReceipt(null); }}>
          <div className="payment-document-modal completed-payment-receipt-modal">
            <div className="upload-modal-header">
              <div><div className="modal-title-icon">₹</div><div><h2>Completed Payment Details</h2><p>Download a receipt for this individual transaction.</p></div></div>
              <button type="button" className="close-modal-button" onClick={() => setCompletedPaymentReceipt(null)}>×</button>
            </div>
            <div className="payment-document-body">
              <div className="payment-document-status"><span className="payment-status completed">Payment Completed</span><strong>{formatAmount(completedPaymentReceipt.payment.amount)}</strong></div>
              <div><b>Payment Date:</b> {formatDate(completedPaymentReceipt.payment.paymentDate)}</div>
              <div><b>Payee:</b> {completedPaymentReceipt.expense.payeeName || "-"}</div>
              <div><b>Nature:</b> {completedPaymentReceipt.expense.natureOfExpense || "-"}</div>
              <div><b>Payment Mode:</b> {getPaymentModeLabel(completedPaymentReceipt.payment.paymentMode)}</div>
              <div><b>Transaction / UTR:</b> {completedPaymentReceipt.payment.reference || "-"}</div>
              <div><b>Bill No:</b> {completedPaymentReceipt.expense.billNo || "-"}</div>
              <div><b>Remarks:</b> {completedPaymentReceipt.payment.remarks || "-"}</div>
              <p>The downloaded receipt contains only this transaction, with the related expense voucher details and payment balance.</p>
              <div className="payment-document-format-actions">
                <button type="button" onClick={() => downloadCompletedPaymentReceipt("pdf")}>Download PDF</button>
                <button type="button" onClick={() => downloadCompletedPaymentReceipt("jpg")}>Download JPG</button>
                <button type="button" onClick={() => downloadCompletedPaymentReceipt("png")}>Download PNG</button>
                <button type="button" className="payment-whatsapp-share-button" onClick={() => downloadCompletedPaymentReceipt("png", true)}>Share on WhatsApp</button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* SCANNED NATURE REVIEW / ADMIN-ONLY MASTER ADD */}
      {canCreateExpense && showNaturePrompt && (
        <div className="modal-overlay" onMouseDown={(event) => { if (event.target === event.currentTarget && !savingNature) cancelNaturePrompt(); }}>
          <div className="nature-confirm-modal">
            <div className="nature-confirm-icon">{naturePromptSource === "scan" ? "✓" : "＋"}</div>
            <h2>{naturePromptSource === "scan" ? "Confirm Scanned Nature of Payment" : "Add New Nature of Payment"}</h2>
            {naturePromptSource === "scan" ? (
              <>
                <p>The scan found this Nature. Confirm the matching dropdown name, or choose another existing name. Only Admin can add a new Nature.</p>
                <div className="scan-nature-value"><strong>Scanned text:</strong> {pendingNatureCandidate || "Not detected"}</div>
                {pendingNatureMatch && <p className="scan-nature-match">Suggested match: <strong>{pendingNatureMatch}</strong></p>}
                <label htmlFor="scanned-nature-choice">Use this dropdown Nature</label>
                <select id="scanned-nature-choice" value={pendingNatureMatch} onChange={(event) => setPendingNatureMatch(event.target.value)}>
                  <option value="">Choose an existing Nature</option>
                  {natureOptions.map((name) => <option key={name} value={name}>{name}</option>)}
                </select>
                {isAdmin && (
                  <div className="admin-nature-add">
                    <label htmlFor="new-expense-nature">Or add as a new dropdown name (Admin only)</label>
                    <input id="new-expense-nature" type="text" maxLength={150} value={pendingNatureCandidate} onChange={(event) => setPendingNatureCandidate(event.target.value)} placeholder="e.g. Transportation Charges" />
                  </div>
                )}
              </>
            ) : (
              <>
                <p>Enter a new Nature name. Only Admin can save new names to the dropdown.</p>
                <label htmlFor="new-expense-nature">Nature Name</label>
                <input id="new-expense-nature" type="text" maxLength={150} value={pendingNatureCandidate} onChange={(event) => setPendingNatureCandidate(event.target.value)} placeholder="e.g. Transportation Charges" autoFocus />
              </>
            )}
            <div className="modal-actions">
              <button type="button" className="secondary-button" onClick={cancelNaturePrompt} disabled={savingNature}>Cancel</button>
              {naturePromptSource === "scan" && (
                <button type="button" className="secondary-button" onClick={useSelectedNature} disabled={!pendingNatureMatch || savingNature}>Use Selected Nature</button>
              )}
              {isAdmin && (
                <button type="button" className="primary-button" onClick={saveNewNature} disabled={savingNature || !pendingNatureCandidate.trim()}>{savingNature ? "Adding..." : "Add New Nature"}</button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ADMIN EDIT EXPENSE MODAL */}
      {isAdmin && editingExpense && editExpenseForm && (
        <div className="modal-overlay" onMouseDown={(event) => { if (event.target === event.currentTarget) closeEditExpense(); }}>
          <form className="nature-confirm-modal expense-edit-modal" onSubmit={saveExpenseEdit}>
            <div className="nature-confirm-icon">✎</div>
            <h2>Edit Expense (Admin)</h2>
            <p>Admin can correct the saved voucher, including approved or rejected entries.</p>
            <div className="expense-edit-grid">
              <div><label htmlFor="edit-expense-date">Date</label><input id="edit-expense-date" name="date" type="date" value={editExpenseForm.date} onChange={handleEditExpenseChange} required /></div>
              <div><label htmlFor="edit-expense-amount">Amount (₹)</label><input id="edit-expense-amount" name="amount" type="number" min="0.01" step="0.01" value={editExpenseForm.amount} onChange={handleEditExpenseChange} required /></div>
              <div className="full-width"><label htmlFor="edit-expense-nature">Nature of Payment</label><select id="edit-expense-nature" name="natureOfExpense" value={editExpenseForm.natureOfExpense} onChange={handleEditExpenseChange} required><option value="">Select Nature</option>{natureOptions.map((name) => <option key={name} value={name}>{name}</option>)}{!natureOptions.includes(editExpenseForm.natureOfExpense) && editExpenseForm.natureOfExpense && <option value={editExpenseForm.natureOfExpense}>{editExpenseForm.natureOfExpense}</option>}</select></div>
              <div className="full-width"><label htmlFor="edit-expense-payee">Payee Name</label><input id="edit-expense-payee" name="payeeName" type="text" maxLength="150" value={editExpenseForm.payeeName} onChange={handleEditExpenseChange} required /></div>
              <div><label htmlFor="edit-expense-gpay">G-Pay / UPI No</label><input id="edit-expense-gpay" name="gpayNo" type="text" maxLength="120" value={editExpenseForm.gpayNo} onChange={handleEditExpenseChange} /></div>
              <div><label htmlFor="edit-expense-bill">Bill No</label><input id="edit-expense-bill" name="billNo" type="text" maxLength="120" value={editExpenseForm.billNo} onChange={handleEditExpenseChange} /></div>
              <div className="full-width"><label htmlFor="edit-expense-description">Description / Remark</label><textarea id="edit-expense-description" name="description" value={editExpenseForm.description} onChange={handleEditExpenseChange} maxLength="2000" rows="3" /></div>
            </div>
            <div className="modal-actions">
              <button type="button" className="secondary-button" onClick={closeEditExpense} disabled={savingExpenseEdit}>Cancel</button>
              <button type="submit" className="primary-button" disabled={savingExpenseEdit}>{savingExpenseEdit ? "Saving..." : "Save Changes"}</button>
            </div>
          </form>
        </div>
      )}

      {/* UPLOAD / SCAN MODAL */}

      {canCreateExpense && showUploadModal && (
        <div
          className="modal-overlay"
          onMouseDown={(event) => {
            if (
              event.target ===
                event.currentTarget &&
              !ocrLoading
            ) {
              closeUploadModal();
            }
          }}
        >

          <div className="upload-modal">

            {/* HEADER */}

            <div className="upload-modal-header">

              <div>

                <div className="modal-title-icon">
                  📎
                </div>

                <div>
                  <h2>
                    Upload / Scan
                    Bill
                  </h2>

                  <p>
                    Add your bill or
                    invoice
                  </p>
                </div>

              </div>

              <button
                type="button"
                className="close-modal-button"
                onClick={
                  closeUploadModal
                }
                disabled={
                  ocrLoading
                }
                aria-label="Close"
              >
                ×
              </button>

            </div>

            {/* FILE INPUT */}

            <input
              ref={
                fileInputRef
              }
              type="file"
              accept="image/jpeg,image/png,image/webp,image/bmp,image/tiff"
              onChange={
                handleFileSelect
              }
              style={{
                display: "none",
              }}
            />

            {/* CAMERA */}

            <input
              ref={
                cameraInputRef
              }
              type="file"
              accept="image/*"
              capture="environment"
              onChange={
                handleFileSelect
              }
              style={{
                display: "none",
              }}
            />

            {!selectedFile ? (
              <div className="upload-options">

                <button
                  type="button"
                  className="upload-option"
                  onClick={
                    openFilePicker
                  }
                >

                  <div className="upload-option-icon blue">
                    📁
                  </div>

                  <div>
                    <strong>
                      Upload Bill
                    </strong>

                    <span>
                      Choose image from
                      your device
                    </span>
                  </div>

                  <b>
                    →
                  </b>

                </button>

                <button
                  type="button"
                  className="upload-option"
                  onClick={
                    openCamera
                  }
                >

                  <div className="upload-option-icon green">
                    📷
                  </div>

                  <div>
                    <strong>
                      Scan Bill
                    </strong>

                    <span>
                      Use camera to
                      capture the bill
                    </span>
                  </div>

                  <b>
                    →
                  </b>

                </button>

                <div className="upload-info">

                  <span>
                    ✓ JPG, PNG, WEBP
                  </span>

                  <span>
                    ✓ BMP / TIFF
                  </span>

                  <span>
                    ✓ Maximum 10 MB
                  </span>

                  <span>
                    ✓ Tesseract OCR
                  </span>

                </div>

              </div>
            ) : (
              <div className="file-preview-section">

                <div className="preview-header">

                  <div>
                    <strong>
                      Selected Bill
                    </strong>

                    <span>
                      Review before
                      scanning
                    </span>
                  </div>

                  <button
                    type="button"
                    className="change-file-button"
                    onClick={
                      openFilePicker
                    }
                    disabled={
                      ocrLoading
                    }
                  >
                    Change
                  </button>

                </div>

                {previewUrl && (
                  <div className="image-preview">

                    <img
                      src={
                        previewUrl
                      }
                      alt="Bill preview"
                    />

                  </div>
                )}

                <div className="selected-file-info">

                  <div>
                    <span>
                      File name
                    </span>

                    <strong>
                      {
                        selectedFile.name
                      }
                    </strong>
                  </div>

                  <div>
                    <span>
                      File size
                    </span>

                    <strong>
                      {(
                        selectedFile.size /
                        1024 /
                        1024
                      ).toFixed(
                        2
                      )}{" "}
                      MB
                    </strong>
                  </div>

                  <div>
                    <span>
                      OCR Engine
                    </span>

                    <strong>
                      {ocrEngine}
                    </strong>
                  </div>

                </div>

              </div>
            )}

            {/* FOOTER */}

            <div className="upload-modal-footer">

              <button
                type="button"
                className="secondary-button"
                onClick={
                  closeUploadModal
                }
                disabled={
                  ocrLoading
                }
              >
                Close
              </button>

              {selectedFile && (
                <button
                  type="button"
                  className="primary-button scan-button"
                  onClick={
                    useUploadedBill
                  }
                  disabled={
                    ocrLoading
                  }
                >
                  {ocrLoading ? (
                    <>
                      <span className="scan-spinner">
                        ⟳
                      </span>

                      {ocrStage || "Scanning..."}
                    </>
                  ) : (
                    <>
                      🔍 Scan & Fill
                      Form
                    </>
                  )}
                </button>
              )}

            </div>

          </div>

        </div>
      )}

      {/* DUPLICATE MODAL */}

      {showDuplicate && (
        <div
          className="modal-overlay"
          onMouseDown={(event) => {
            if (
              event.target ===
              event.currentTarget
            ) {
              setShowDuplicate(
                false
              );

              setDuplicateExpense(
                null
              );
            }
          }}
        >

          <div className="duplicate-modal">

            <button
              type="button"
              className="duplicate-close-button"
              onClick={() => {
                setShowDuplicate(
                  false
                );

                setDuplicateExpense(
                  null
                );
              }}
            >
              ×
            </button>

            <div className="warning-icon">
              ⚠
            </div>

            <h2>
              Possible Duplicate
              Found
            </h2>

            <p>
              {"A similar expense already exists in the system. "}
              {"Please compare the date, payee, amount and reference before deciding."}
            </p>
            {duplicateExpense?.matchReason && (
              <p className="duplicate-match-reason">
                Match: {duplicateExpense.matchReason}
              </p>
            )}

            {duplicateExpense && (
              <div className="duplicate-details">

                <div>
                  <span>
                    Date
                  </span>

                  <strong>
                    {formatDate(
                      duplicateExpense.date
                    )}
                  </strong>
                </div>

                <div>
                  <span>
                    Payee
                  </span>

                  <strong>
                    {
                      duplicateExpense.payeeName
                    }
                  </strong>
                </div>

                <div>
                  <span>
                    Amount
                  </span>

                  <strong>
                    {formatAmount(
                      duplicateExpense.amount
                    )}
                  </strong>
                </div>

                <div>
                  <span>
                    Nature
                  </span>

                  <strong>
                    {
                      duplicateExpense.natureOfExpense
                    }
                  </strong>
                </div>

                <div>
                  <span>
                    Bill No
                  </span>

                  <strong>
                    {
                      duplicateExpense.billNo ||
                      "-"
                    }
                  </strong>
                </div>

                <div>
                  <span>
                    G-Pay / UPI No
                  </span>

                  <strong>
                    {
                      duplicateExpense.gpayNo ||
                      "-"
                    }
                  </strong>
                </div>

              </div>
            )}

            <div className="modal-actions">
              <button
                type="button"
                className="secondary-button"
                onClick={() => {
                  setShowDuplicate(false);
                  setDuplicateExpense(null);
                }}
              >
                No — Do Not Save
              </button>

              {canApproveDuplicate() ? (
                <button
                  type="button"
                  className="primary-button"
                  onClick={saveDuplicateAnyway}
                  disabled={savingAnyway}
                >
                  {savingAnyway ? "Saving..." : "Yes — Allow Entry"}
                </button>
              ) : (
                <p className="duplicate-admin-note">
                  Duplicate entries can only be allowed by an Admin or Manager. Please ask them to review this voucher.
                </p>
              )}
            </div>

          </div>

        </div>
      )}

      {/* =====================================================
          CSS
      ===================================================== */}

      <style>{`

        * {
          box-sizing: border-box;
        }

        .ocr-text-review {
          margin: 12px 0;
          padding: 12px 14px;
          border: 1px solid #dbe3ef;
          border-radius: 10px;
          background: #ffffff;
          color: #334155;
        }

        .ocr-text-review summary {
          cursor: pointer;
          font-weight: 700;
          font-size: 13px;
        }

        .ocr-text-review pre {
          max-height: 220px;
          overflow: auto;
          white-space: pre-wrap;
          overflow-wrap: anywhere;
          margin: 10px 0 0;
          font: 12px/1.5 Consolas, monospace;
        }

        .expense-report-card {
          background: #ffffff;
          border: 1px solid #e1e8f0;
          border-radius: 16px;
          padding: 22px;
          margin: 20px 0 24px;
          box-shadow: 0 6px 18px rgba(15, 23, 42, 0.04);
        }
        .report-heading-row { display:flex; align-items:center; justify-content:space-between; gap:16px; margin-bottom:18px; }
        .report-heading-row h2 { margin:0; font-size:20px; font-weight:800; }
        .report-heading-row p { margin:5px 0 0; color:#667085; font-size:13px; }
        .report-download-actions { display:flex; flex-wrap:wrap; gap:8px; }
        .report-excel-button,.report-pdf-button { border:0; border-radius:9px; padding:10px 14px; font-weight:700; cursor:pointer; }
        .report-excel-button { background:#e8f7ee; color:#166534; }
        .report-pdf-button { background:#fff0ed; color:#b42318; }
        .report-excel-button:disabled { opacity:.6; cursor:wait; }
        .report-filter-grid { display:grid; grid-template-columns:repeat(4,minmax(140px,1fr)) auto; gap:12px; align-items:end; padding:15px; background:#f8fafc; border-radius:12px; }
        .report-filter-grid .field { display:flex; flex-direction:column; gap:6px; min-width:0; }
        .report-filter-grid label { font-size:12px; font-weight:700; color:#475467; }
        .report-filter-grid input,.report-filter-grid select { width:100%; min-height:40px; border:1px solid #d0d5dd; border-radius:8px; padding:8px 10px; background:#fff; color:#172b4d; font:inherit; }
        .report-filter-reset button { min-height:40px; padding:8px 12px; border:1px solid #d0d5dd; border-radius:8px; background:#fff; cursor:pointer; font-weight:700; }
        .report-summary-strip { display:flex; gap:14px; margin:16px 0; flex-wrap:wrap; }
        .report-summary-strip div { min-width:180px; border:1px solid #e4eaf2; border-radius:10px; padding:10px 14px; }
        .report-summary-strip span { display:block; color:#667085; font-size:12px; }
        .report-summary-strip strong { display:block; font-size:18px; margin-top:4px; }
        .report-summary-tables { display:grid; grid-template-columns:1fr 1fr; gap:14px; }
        .report-summary-panel { border:1px solid #e4eaf2; border-radius:12px; padding:14px; min-width:0; }
        .report-summary-panel h3,.report-details-table h3 { margin:0 0 10px; font-size:14px; font-weight:800; }
        .report-mini-table-wrap { overflow:auto; max-height:260px; }
        .report-mini-table-wrap table { width:100%; border-collapse:collapse; font-size:12px; }
        .report-mini-table-wrap th,.report-mini-table-wrap td { border-bottom:1px solid #edf1f5; padding:8px; text-align:left; white-space:nowrap; }
        .report-mini-table-wrap th { background:#f8fafc; position:sticky; top:0; }
        .report-details-table { margin-top:18px; }
        .report-pdf-note { margin:10px 0 0; color:#667085; font-size:11px; }
        .report-empty-cell { text-align:center; color:#667085; padding:18px !important; }
        .nature-confirm-modal { width:min(520px,calc(100vw - 32px)); background:#fff; border-radius:16px; padding:26px; box-shadow:0 24px 70px rgba(15,23,42,.25); }
        .nature-confirm-icon { width:42px; height:42px; display:grid; place-items:center; border-radius:12px; background:#edf5ff; color:#175cd3; font-size:25px; font-weight:800; margin-bottom:14px; }
        .nature-confirm-modal h2 { margin:0 0 8px; font-size:19px; }
        .nature-confirm-modal p { color:#667085; line-height:1.5; margin:0 0 16px; }
        .nature-confirm-modal label { display:block; margin-bottom:6px; font-size:12px; font-weight:700; }
        .nature-confirm-modal input,.nature-confirm-modal select,.nature-confirm-modal textarea { width:100%; border:1px solid #d0d5dd; border-radius:9px; padding:11px 12px; font:inherit; background:#fff; color:#172b4d; }
        .nature-confirm-modal select,.nature-confirm-modal textarea { margin-bottom:14px; }
        .nature-confirm-modal .modal-actions { display:flex; justify-content:flex-end; flex-wrap:wrap; gap:8px; margin-top:20px; }
        .scan-nature-value { padding:10px 12px; margin:8px 0 12px; border-radius:9px; background:#f8fafc; color:#344054; overflow-wrap:anywhere; }
        .scan-nature-match { padding:9px 12px; border-left:3px solid #175cd3; background:#eff6ff; border-radius:6px; }
        .admin-nature-add { margin-top:14px; padding-top:14px; border-top:1px solid #eaecf0; }
        .expense-edit-modal { width:min(680px,calc(100vw - 32px)); max-height:92vh; overflow:auto; }
        .expense-edit-grid { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:12px; }
        .expense-edit-grid > div { min-width:0; }
        .expense-edit-grid .full-width { grid-column:1 / -1; }
        .expense-edit-grid input,.expense-edit-grid select,.expense-edit-grid textarea { margin:0; }
        @media(max-width:560px) { .expense-edit-grid { grid-template-columns:1fr; } .expense-edit-grid .full-width { grid-column:auto; } }
        @media(max-width:900px) { .report-filter-grid { grid-template-columns:repeat(2,minmax(140px,1fr)); } .report-summary-tables { grid-template-columns:1fr; } }
        @media(max-width:560px) { .expense-report-card { padding:14px; } .report-heading-row { align-items:flex-start; flex-direction:column; } .report-filter-grid { grid-template-columns:1fr; } .report-summary-strip div { flex:1; min-width:140px; } }

        .expense-page {
          min-height: 100vh;
          padding: 30px;
          background: #f5f7fb;
          font-family: Inter, Arial, Helvetica, sans-serif;
          color: #172b4d;
        }

        .expense-header {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 20px;
          margin-bottom: 24px;
        }

        .expense-header h1 {
          margin: 0;
          font-size: 30px;
          font-weight: 800;
        }

        .expense-header p {
          margin: 6px 0 0;
          color: #667085;
        }

        .header-actions {
          display: flex;
          align-items: center;
          gap: 10px;
        }

        .upload-button,
        .refresh-button {
          padding: 11px 16px;
          border-radius: 10px;
          font-weight: 700;
          cursor: pointer;
          font-family: inherit;
        }

        .upload-button {
          border: 1px solid #d6e4f3;
          background: #eef5fc;
          color: #245a96;
        }

        .upload-button:hover {
          background: #e4effb;
        }

        .refresh-button {
          border: none;
          background: #eef2f6;
          color: #344054;
        }

        .alert {
          padding: 13px 15px;
          border-radius: 10px;
          margin-bottom: 18px;
          font-size: 14px;
          font-weight: 600;
          display: flex;
          gap: 10px;
          align-items: center;
        }

        .alert.success {
          background: #ecfdf3;
          color: #027a48;
          border: 1px solid #abefc6;
        }

        .alert.error {
          background: #fef3f2;
          color: #b42318;
          border: 1px solid #fecdca;
        }

        .top-summary-grid {
          display: grid;
          grid-template-columns: repeat(4, 1fr);
          gap: 16px;
          margin-bottom: 20px;
        }

        .top-summary-card {
          background: #ffffff;
          border: 1px solid #e7eaf0;
          border-radius: 15px;
          padding: 17px;
          display: flex;
          align-items: center;
          gap: 13px;
          box-shadow: 0 4px 15px rgba(16, 24, 40, 0.035);
        }

        .top-summary-icon {
          width: 43px;
          height: 43px;
          border-radius: 11px;
          display: flex;
          align-items: center;
          justify-content: center;
          font-weight: 800;
          font-size: 18px;
        }

        .top-summary-icon.blue {
          background: #eaf2fb;
          color: #245994;
        }

        .top-summary-icon.orange {
          background: #fff3e4;
          color: #d47a18;
        }

        .top-summary-icon.green {
          background: #e6f7ed;
          color: #24864b;
        }

        .top-summary-icon.red {
          background: #fff0ef;
          color: #c8493e;
        }

        .top-summary-card span {
          display: block;
          color: #7d8798;
          font-size: 11px;
          margin-bottom: 4px;
        }

        .top-summary-card strong {
          font-size: 18px;
          color: #1c2637;
        }

        .expense-grid {
          display: grid;
          grid-template-columns: minmax(0, 2fr) minmax(280px, 1fr);
          gap: 20px;
          margin-bottom: 20px;
        }

        .expense-card {
          background: #ffffff;
          border: 1px solid #e7eaf0;
          border-radius: 18px;
          padding: 24px;
          box-shadow: 0 8px 25px rgba(16, 24, 40, 0.05);
        }

        .card-title-row {
          display: flex;
          align-items: flex-start;
          justify-content: space-between;
          gap: 15px;
          margin-bottom: 20px;
        }

        .card-title {
          display: flex;
          align-items: center;
          gap: 12px;
        }

        .card-title-icon {
          width: 40px;
          height: 40px;
          border-radius: 10px;
          background: #eaf2fb;
          color: #245994;
          display: flex;
          align-items: center;
          justify-content: center;
          font-weight: 800;
        }

        .card-title h2,
        .summary-card h2,
        .existing-header h2 {
          margin: 0;
          font-size: 20px;
        }

        .card-title p,
        .existing-header p {
          margin: 5px 0 0;
          color: #667085;
          font-size: 13px;
        }

        .small-upload-button {
          border: 1px solid #d6e4f3;
          background: #f5f9fe;
          color: #245a96;
          padding: 9px 12px;
          border-radius: 9px;
          font-size: 12px;
          font-weight: 700;
          cursor: pointer;
        }

        .form-grid {
          display: grid;
          grid-template-columns: 1fr 1fr;
          gap: 18px;
        }

        .field {
          display: flex;
          flex-direction: column;
          gap: 7px;
        }

        .full-width {
          grid-column: 1 / -1;
        }

        .field label {
          font-size: 13px;
          font-weight: 700;
          color: #344054;
        }

        .field input,
        .field textarea {
          width: 100%;
          border: 1px solid #d0d5dd;
          border-radius: 10px;
          padding: 12px 13px;
          font-size: 14px;
          outline: none;
          background: #ffffff;
          color: #101828;
          transition: 0.2s;
          font-family: inherit;
        }

        .field textarea {
          resize: vertical;
        }

        .field input:focus,
        .field textarea:focus {
          border-color: #245a96;
          box-shadow: 0 0 0 3px rgba(36, 90, 150, 0.1);
        }

        .selected-file-box {
          display: flex;
          align-items: center;
          gap: 12px;
          margin-top: 18px;
          padding: 12px;
          border-radius: 11px;
          border: 1px solid #d9e7f5;
          background: #f7fbff;
        }

        .file-icon {
          width: 38px;
          height: 38px;
          border-radius: 9px;
          background: #eaf2fb;
          display: flex;
          align-items: center;
          justify-content: center;
        }

        .file-info {
          flex: 1;
          min-width: 0;
        }

        .file-info strong {
          display: block;
          font-size: 12px;
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
        }

        .file-info span {
          display: block;
          margin-top: 3px;
          color: #667085;
          font-size: 10px;
        }

        .remove-file-button {
          width: 30px;
          height: 30px;
          border: none;
          background: #fff0ef;
          color: #b42318;
          border-radius: 8px;
          cursor: pointer;
          font-size: 20px;
        }

        .form-actions {
          display: flex;
          justify-content: flex-end;
          gap: 12px;
          margin-top: 22px;
        }

        button {
          border: 0;
          cursor: pointer;
          font-family: inherit;
        }

        button:disabled {
          cursor: not-allowed;
          opacity: 0.65;
        }

        .primary-button,
        .secondary-button {
          padding: 11px 18px;
          border-radius: 10px;
          font-weight: 700;
        }

        .primary-button {
          background: #245a96;
          color: #ffffff;
        }

        .primary-button:hover:not(:disabled) {
          background: #1d4d82;
        }

        .secondary-button {
          background: #eef2f6;
          color: #344054;
        }

        .summary-card {
          height: fit-content;
        }

        .summary-header {
          display: flex;
          justify-content: space-between;
          align-items: flex-start;
          margin-bottom: 12px;
        }

        .summary-header p {
          margin: 5px 0 0;
          color: #667085;
          font-size: 12px;
        }

        .summary-main-icon {
          width: 42px;
          height: 42px;
          border-radius: 10px;
          background: #eaf2fb;
          color: #245994;
          display: flex;
          align-items: center;
          justify-content: center;
          font-weight: 800;
        }

        .summary-item {
          display: flex;
          align-items: center;
          justify-content: space-between;
          padding: 17px 0;
          border-bottom: 1px solid #eef0f4;
        }

        .summary-item span {
          color: #667085;
          font-size: 14px;
        }

        .summary-item strong {
          font-size: 20px;
        }

        .orange-text {
          color: #d47a18;
        }

        .green-text {
          color: #24864b;
        }

        .red-text {
          color: #c8493e;
        }

        .summary-total {
          margin-top: 16px;
          padding: 15px;
          border-radius: 12px;
          background: #f5f9fe;
          display: flex;
          justify-content: space-between;
          align-items: center;
          gap: 10px;
        }

        .summary-total span {
          color: #667085;
          font-size: 12px;
        }

        .summary-total strong {
          color: #245994;
          font-size: 16px;
        }

        .existing-card {
          overflow: hidden;
        }

        .existing-header {
          display: flex;
          align-items: flex-start;
          justify-content: space-between;
          gap: 15px;
          margin-bottom: 18px;
        }

        .existing-actions {
          display: flex;
          align-items: center;
          gap: 10px;
        }

        .outline-upload-button {
          border: 1px solid #d6e4f3;
          background: #ffffff;
          color: #245a96;
          padding: 8px 11px;
          border-radius: 8px;
          font-size: 11px;
          font-weight: 700;
        }

        .count-badge {
          min-width: 34px;
          height: 34px;
          padding: 0 10px;
          display: flex;
          align-items: center;
          justify-content: center;
          border-radius: 20px;
          background: #eef4fb;
          color: #245a96;
          font-weight: 800;
        }

        .table-wrapper {
          width: 100%;
          overflow-x: auto;
        }

        table {
          width: 100%;
          border-collapse: collapse;
          min-width: 1050px;
        }

        th {
          text-align: left;
          background: #f8fafc;
          color: #667085;
          font-size: 12px;
          text-transform: uppercase;
          padding: 13px;
          border-bottom: 1px solid #e4e7ec;
        }

        td {
          padding: 14px 13px;
          border-bottom: 1px solid #eef0f4;
          font-size: 13px;
          vertical-align: middle;
        }

        td small {
          display: block;
          margin-top: 4px;
          color: #667085;
          max-width: 240px;
        }

        .status {
          display: inline-flex;
          padding: 5px 9px;
          border-radius: 20px;
          font-size: 11px;
          font-weight: 800;
          text-transform: capitalize;
        }

        .status.pending {
          background: #fff7e6;
          color: #b54708;
        }

        .status.approved {
          background: #ecfdf3;
          color: #027a48;
        }

        .status.rejected {
          background: #fef3f2;
          color: #b42318;
        }

        .action-buttons {
          display: flex;
          flex-wrap: wrap;
          gap: 6px;
        }

        .amount-document-button {
          border: 0; background: transparent; color: #176b84; padding: 0;
          font: 800 13px "Segoe UI", Arial, sans-serif; text-decoration: underline;
          text-underline-offset: 3px; cursor: pointer;
        }
        .amount-document-button:hover { color: #123c55; }
        .payment-paid-subtext,.approval-status-subtext { display:block; margin-top:5px; color:#6a7c86; font-size:10px; white-space:nowrap; }
        .payment-status { display:inline-flex; align-items:center; padding:6px 9px; border-radius:3px; font-size:10px; font-weight:800; white-space:nowrap; }
        .payment-status.pending { background:#fff3d6; border:1px solid #efd99d; color:#795b0c; }
        .payment-status.completed { background:#e6f5eb; border:1px solid #b9dec6; color:#176b3a; }
        .payment-entry-action { border:1px solid #b8d9d2; background:#eaf5f2; color:#21685f; padding:7px 9px; border-radius:3px; font-size:10px; font-weight:800; cursor:pointer; }
        .payment-entry-action:hover { background:#d7ece6; }
        .payment-import-panel { border:1px solid #cbdce4; background:#f4f8fa; padding:16px; margin:14px 0 20px; }
        .payment-import-heading { display:flex; justify-content:space-between; align-items:flex-start; gap:14px; }
        .payment-import-heading h3 { margin:0 0 5px; color:#17374c; font-size:14px; font-weight:800; }
        .payment-import-heading p { margin:0; max-width:850px; color:#607986; font-size:11px; line-height:1.5; }
        .payment-import-upload-row { display:flex; align-items:center; gap:12px; flex-wrap:wrap; margin-top:13px; }
        .payment-import-upload-row input[type=file] { max-width:100%; padding:8px; border:1px solid #cbd8df; background:#fff; color:#29495b; font-size:11px; }
        .payment-import-reading { color:#176b64; font-size:11px; font-weight:800; }
        .payment-import-meta { display:flex; gap:14px; flex-wrap:wrap; margin-top:9px; color:#607986; font-size:10px; }
        .payment-import-meta strong { color:#17374c; }
        .payment-import-warning { margin-top:9px; padding:9px 11px; background:#fff5dc; border:1px solid #ecd79c; color:#74580a; font-size:11px; }
        .payment-import-note { margin:12px 0 8px; color:#526c78; font-size:10px; line-height:1.5; }
        .payment-import-table { min-width:1250px; }
        .payment-import-table th { background:#17445d; color:#fff; }
        .payment-import-table td { vertical-align:middle; }
        .payment-import-table input,.payment-import-table select { width:100%; min-width:105px; border:1px solid #cbd8df; background:#fff; padding:7px; border-radius:3px; color:#203c4e; font-size:10px; }
        .payment-import-description-cell { min-width:230px; max-width:340px; white-space:normal; line-height:1.45; }
        .payment-import-description-cell small { display:block; margin-top:5px; color:#8a650c; font-size:9px; }
        .payment-import-table td small { display:block; color:#607986; margin-top:4px; font-size:9px; }
        .payment-import-recorded-row { background:#eef8f1; }
        .payment-import-clear { border:1px solid #cbd8df; background:#fff; color:#31566a; padding:8px 12px; font-size:10px; font-weight:800; cursor:pointer; }
        .payment-entry-card { margin-bottom:18px; }
        .payment-summary-grid { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:12px; margin:16px 0 20px; }
        .payment-summary-grid > div { border:1px solid #d7e1e6; background:#f6fafb; padding:15px; border-radius:3px; }
        .payment-summary-grid span { display:block; color:#607986; font-size:11px; margin-bottom:6px; }
        .payment-summary-grid strong { display:block; color:#17374c; font-size:18px; }
        .payment-entry-form { border:1px solid #d7e1e6; background:#fbfdfd; padding:18px; margin:10px 0 20px; }
        .payment-entry-title { color:#17374c; font-size:15px; font-weight:800; margin:0 0 14px; padding-bottom:9px; border-bottom:1px solid #d7e1e6; }
        .payment-form-grid { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:14px; }
        .payment-form-grid > div { display:flex; flex-direction:column; gap:6px; }
        .payment-form-grid .full-width { grid-column:1/-1; }
        .payment-form-grid label { color:#526a77; font-size:11px; font-weight:800; }
        .payment-form-grid input,.payment-form-grid select,.payment-form-grid textarea { width:100%; min-height:39px; padding:9px 10px; border:1px solid #cbd8df; border-radius:3px; background:#fff; color:#203c4e; font:12px "Segoe UI",Arial,sans-serif; }
        .payment-form-grid textarea { resize:vertical; }
        .payment-form-footer { display:flex; align-items:center; justify-content:space-between; gap:12px; margin-top:16px; flex-wrap:wrap; color:#526a77; font-size:12px; }
        .payment-register-title { margin:22px 0 10px; }
        .payment-register-table { min-width:900px; }
        .payment-register-table.completed-payment-table { min-width:1120px; }
        .payment-completed-help { margin:-5px 0 10px; color:#607986; font-size:11px; line-height:1.5; }
        .payment-document-modal.completed-payment-receipt-modal { width:min(620px,100%); }
        .payment-document-modal { width:min(560px,100%); background:#fff; border-radius:8px; box-shadow:0 25px 70px rgba(0,0,0,.22); overflow:hidden; }
        .payment-document-body { padding:20px 24px 24px; color:#354e5d; font-size:12px; }
        .payment-document-body > div:not(.payment-document-status) { margin:8px 0; }
        .payment-document-status { display:flex; align-items:center; justify-content:space-between; gap:12px; margin-bottom:14px; }
        .payment-document-status strong { color:#17374c; font-size:17px; }
        .payment-document-body p { color:#71838e; line-height:1.55; margin:16px 0; }
        .payment-document-format-actions { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:9px; margin-top:18px; }
        .payment-document-format-actions button { border:1px solid #cbdde2; background:#eaf3f5; color:#173f55; border-radius:3px; min-height:42px; padding:9px; font-size:11px; font-weight:800; cursor:pointer; }
        .payment-document-format-actions button:hover { background:#d9e9ed; }

        .approve-button,
        .reject-button,
        .delete-button {
          padding: 7px 9px;
          border-radius: 7px;
          font-size: 11px;
          font-weight: 700;
        }

        .approve-button {
          background: #ecfdf3;
          color: #027a48;
        }

        .reject-button {
          background: #fff7e6;
          color: #b54708;
        }

        .delete-button {
          background: #fef3f2;
          color: #b42318;
        }

        .empty-state {
          padding: 55px 20px;
          text-align: center;
          color: #667085;
        }

        .empty-icon {
          width: 52px;
          height: 52px;
          border-radius: 13px;
          background: #f0f5fa;
          color: #7092b4;
          display: flex;
          align-items: center;
          justify-content: center;
          font-size: 21px;
          font-weight: 800;
          margin: auto;
        }

        .empty-state h4 {
          margin: 12px 0 4px;
          font-size: 13px;
          color: #475266;
        }

        .empty-state p {
          margin: 7px 0;
          color: #99a2b0;
          font-size: 11px;
        }

        .empty-action {
          margin-top: 15px;
          border: 1px solid #dbe5f0;
          background: #f7faff;
          color: #245994;
          border-radius: 7px;
          padding: 9px 13px;
          font-size: 11px;
          font-weight: 700;
        }

        .loading-spinner {
          font-size: 25px;
          color: #245994;
        }

        .modal-overlay {
          position: fixed;
          inset: 0;
          z-index: 5000;
          background: rgba(16, 24, 40, 0.58);
          display: flex;
          align-items: center;
          justify-content: center;
          padding: 20px;
        }

        .upload-modal,
        .duplicate-modal {
          width: min(560px, 100%);
          max-height: 90vh;
          overflow-y: auto;
          background: #ffffff;
          border-radius: 20px;
          box-shadow: 0 25px 70px rgba(0, 0, 0, 0.22);
        }

        .upload-modal-header {
          padding: 22px 24px;
          border-bottom: 1px solid #eef0f4;
          display: flex;
          align-items: flex-start;
          justify-content: space-between;
        }

        .upload-modal-header > div:first-child {
          display: flex;
          gap: 12px;
        }

        .modal-title-icon {
          width: 43px;
          height: 43px;
          border-radius: 11px;
          background: #eaf2fb;
          color: #245994;
          display: flex;
          align-items: center;
          justify-content: center;
          font-size: 20px;
        }

        .upload-modal-header h2 {
          margin: 0;
          font-size: 20px;
          color: #172033;
        }

        .upload-modal-header p {
          margin: 5px 0 0;
          color: #667085;
          font-size: 12px;
        }

        .close-modal-button,
        .duplicate-close-button {
          width: 34px;
          height: 34px;
          border-radius: 9px;
          background: #f4f6f8;
          color: #667085;
          font-size: 23px;
          line-height: 1;
          cursor: pointer;
        }

        .close-modal-button:hover,
        .duplicate-close-button:hover {
          background: #fef3f2;
          color: #b42318;
        }

        .upload-options {
          padding: 24px;
        }

        .upload-option {
          width: 100%;
          display: flex;
          align-items: center;
          gap: 14px;
          padding: 16px;
          margin-bottom: 12px;
          border: 1px solid #e5e9ef;
          background: #ffffff;
          border-radius: 13px;
          text-align: left;
          transition: 0.2s;
        }

        .upload-option:hover {
          border-color: #c8dced;
          background: #f8fbff;
          transform: translateY(-1px);
        }

        .upload-option-icon {
          width: 45px;
          height: 45px;
          flex-shrink: 0;
          border-radius: 11px;
          display: flex;
          align-items: center;
          justify-content: center;
          font-size: 20px;
        }

        .upload-option-icon.blue {
          background: #eaf2fb;
          color: #245994;
        }

        .upload-option-icon.green {
          background: #e6f7ed;
          color: #24864b;
        }

        .upload-option > div:nth-child(2) {
          flex: 1;
        }

        .upload-option strong {
          display: block;
          color: #253047;
          font-size: 14px;
        }

        .upload-option span {
          display: block;
          color: #8993a5;
          font-size: 11px;
          margin-top: 4px;
        }

        .upload-option b {
          color: #9aa4b5;
          font-size: 18px;
        }

        .upload-info {
          margin-top: 20px;
          padding: 13px;
          border-radius: 10px;
          background: #f8fafc;
          display: flex;
          flex-wrap: wrap;
          gap: 10px;
        }

        .upload-info span {
          color: #667085;
          font-size: 10px;
        }

        .file-preview-section {
          padding: 24px;
        }

        .preview-header {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 10px;
          margin-bottom: 15px;
        }

        .preview-header strong {
          display: block;
          font-size: 14px;
        }

        .preview-header span {
          display: block;
          margin-top: 4px;
          color: #8993a5;
          font-size: 11px;
        }

        .change-file-button {
          border: 1px solid #dbe5f0;
          background: #f7faff;
          color: #245994;
          padding: 8px 11px;
          border-radius: 8px;
          font-size: 11px;
          font-weight: 700;
        }

        .image-preview {
          width: 100%;
          height: 300px;
          border: 1px solid #e5e9ef;
          border-radius: 12px;
          overflow: hidden;
          background: #f8fafc;
          display: flex;
          align-items: center;
          justify-content: center;
        }

        .image-preview img {
          max-width: 100%;
          max-height: 100%;
          object-fit: contain;
        }

        .selected-file-info {
          margin-top: 13px;
          padding: 12px;
          background: #f8fafc;
          border-radius: 10px;
        }

        .selected-file-info div {
          display: flex;
          justify-content: space-between;
          gap: 10px;
          padding: 6px 0;
        }

        .selected-file-info span {
          color: #8993a5;
          font-size: 10px;
        }

        .selected-file-info strong {
          font-size: 10px;
          max-width: 65%;
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
        }

        .upload-modal-footer {
          border-top: 1px solid #eef0f4;
          padding: 17px 24px;
          display: flex;
          justify-content: flex-end;
          gap: 10px;
        }

        .scan-button {
          display: flex;
          align-items: center;
          gap: 8px;
        }

        .scan-spinner {
          display: inline-block;
          animation: spin 1s linear infinite;
          font-size: 18px;
        }

        @keyframes spin {
          from {
            transform: rotate(0deg);
          }

          to {
            transform: rotate(360deg);
          }
        }

        .duplicate-modal {
          position: relative;
          padding: 28px;
        }

        .duplicate-close-button {
          position: absolute;
          top: 17px;
          right: 17px;
        }

        .warning-icon {
          width: 48px;
          height: 48px;
          display: flex;
          align-items: center;
          justify-content: center;
          border-radius: 50%;
          background: #fff7e6;
          font-size: 24px;
          margin-bottom: 15px;
        }

        .duplicate-modal h2 {
          margin: 0;
          font-size: 21px;
        }

        .duplicate-modal > p {
          color: #667085;
          font-size: 14px;
          margin: 7px 0 20px;
        }

        .duplicate-details {
          background: #f8fafc;
          border-radius: 12px;
          padding: 15px;
        }

        .duplicate-details div {
          display: flex;
          justify-content: space-between;
          gap: 15px;
          padding: 9px 0;
          border-bottom: 1px solid #eaecf0;
          font-size: 13px;
        }

        .duplicate-details div:last-child {
          border-bottom: 0;
        }

        .duplicate-details span {
          color: #667085;
        }

        .modal-actions {
          display: flex;
          justify-content: flex-end;
          gap: 10px;
          margin-top: 22px;
        }

        @media (max-width: 1100px) {

          .top-summary-grid {
            grid-template-columns: repeat(2, 1fr);
          }

          .expense-grid {
            grid-template-columns: 1fr;
          }

        }

        @media (max-width: 650px) {

          .expense-page {
            padding: 16px;
          }

          .expense-header {
            align-items: flex-start;
            flex-direction: column;
          }

          .header-actions {
            width: 100%;
          }

          .header-actions button {
            flex: 1;
          }

          .top-summary-grid {
            grid-template-columns: 1fr 1fr;
            gap: 10px;
          }

          .top-summary-card {
            padding: 12px;
          }

          .top-summary-icon {
            width: 36px;
            height: 36px;
          }

          .form-grid {
            grid-template-columns: 1fr;
          }

          .full-width {
            grid-column: auto;
          }

          .card-title-row {
            flex-direction: column;
          }

          .small-upload-button {
            width: 100%;
          }

          .form-actions {
            flex-direction: column-reverse;
          }

          .form-actions button {
            width: 100%;
          }

          .existing-header {
            flex-direction: column;
          }

          .existing-actions {
            width: 100%;
            justify-content: space-between;
          }

          .upload-modal,
          .duplicate-modal {
            max-height: 94vh;
          }

          .upload-modal-header,
          .upload-options,
          .file-preview-section,
          .upload-modal-footer {
            padding-left: 17px;
            padding-right: 17px;
          }

        }

        @media (max-width: 420px) {

          .top-summary-grid {
            grid-template-columns: 1fr;
          }

          .expense-header h1 {
            font-size: 25px;
          }

          .header-actions {
            flex-direction: column;
          }

          .header-actions button {
            width: 100%;
          }

          .upload-modal-footer {
            flex-direction: column;
          }

          .upload-modal-footer button {
            width: 100%;
          }

        }

        /* Accounts Sales / Purchase / Production visual theme */
        .expense-page {
          min-height:100vh; padding:22px 26px 30px; background:#f2f6f8; color:#152a3a;
          font-family:"Segoe UI",Arial,sans-serif;
        }
        .expense-page .expense-header {
          margin:-22px -26px 0; padding:17px 26px; background:#123c55; color:#fff;
          border-bottom:1px solid #0d3044; box-shadow:none;
        }
        .expense-page .expense-header h1 { color:#fff; font-size:22px; letter-spacing:.1px; }
        .expense-page .expense-header p { color:#c8d9e2; font-size:12px; }
        .expense-page .header-actions { gap:8px; }
        .expense-page .expense-dashboard-button,.expense-page .refresh-button {
          min-height:36px; padding:8px 13px; border:1px solid #668397; border-radius:3px;
          background:transparent; color:#fff; font:700 12px "Segoe UI",Arial,sans-serif; cursor:pointer;
        }
        .expense-page .expense-dashboard-button:hover,.expense-page .refresh-button:hover { background:#1d526d; }
        .expense-tabs {
          display:flex; align-items:stretch; gap:4px; overflow-x:auto; white-space:nowrap;
          margin:0 -26px 18px; padding:9px 26px; background:#e5eff4;
          border-bottom:1px solid #d0dfe6;
        }
        .expense-tabs button {
          display:inline-flex; align-items:center; gap:8px; min-width:170px; min-height:42px;
          padding:10px 15px; border:1px solid transparent; border-radius:2px;
          border-bottom:3px solid transparent; background:transparent; color:#1a3446;
          font:700 12px "Segoe UI",Arial,sans-serif; text-align:left; cursor:pointer;
        }
        .expense-tabs button:hover { background:#d6e7ef; border-color:#9bbbc8; }
        .expense-tabs button.active { background:#f4c648; border-color:#e3b53d; border-bottom-color:#d19a17; color:#183348; }
        .expense-tab-icon { display:inline-grid; place-items:center; width:23px; height:23px;
          background:#d4e4eb; color:#27786e; font-size:15px; font-weight:900; }
        .expense-tabs button.active .expense-tab-icon { background:#fff1bd; color:#71560d; }
        .expense-page .expense-report-card,.expense-page .expense-card {
          border:1px solid #d7e1e6; border-radius:4px; background:#fff; box-shadow:none;
        }
        .expense-page .expense-card { padding:20px; }
        .expense-page .report-heading-row h2,.expense-page .card-title h2,.expense-page .existing-header h2 { color:#17374c; }
        .expense-page .report-filter-grid { background:#f5f9fa; border:1px solid #d7e4e8; border-radius:3px; }
        .expense-page .report-summary-panel,.expense-page .report-summary-strip div { border-color:#d7e1e6; border-radius:3px; }
        .expense-page .report-summary-panel h3 { color:#27786e; }
        .expense-page .report-excel-button { background:#e9f5f1; color:#27786e; border:1px solid #cde4dc; border-radius:3px; }
        .expense-page .report-pdf-button { background:#fff6df; color:#71560d; border:1px solid #f0dfae; border-radius:3px; }
        .expense-page .primary-button,.expense-page .approve-button,.expense-page .empty-action {
          background:#27786e; border-color:#27786e; color:#fff; border-radius:3px; box-shadow:none;
        }
        .expense-page .primary-button:hover,.expense-page .approve-button:hover,.expense-page .empty-action:hover { background:#21685f; }
        .expense-page .form-grid input,.expense-page .form-grid select,.expense-page .form-grid textarea,
        .expense-page .report-filter-grid input,.expense-page .report-filter-grid select {
          border-radius:3px; border-color:#cbd8df; color:#203c4e;
        }
        .expense-page .table-wrapper table th,.expense-page .report-mini-table-wrap th {
          background:#f1f6f8; color:#526a77; border-color:#dfe7eb;
        }
        .expense-page .table-wrapper table td { border-color:#edf1f3; color:#2f4654; }
        .expense-page .table-wrapper table tbody tr:hover { background:#f3f8fa; }
        @media(max-width:700px) {
          .expense-page { padding:14px; }
          .payment-summary-grid { grid-template-columns:1fr; }
          .payment-form-grid { grid-template-columns:1fr; }
          .payment-form-grid .full-width { grid-column:auto; }
          .payment-document-format-actions { grid-template-columns:1fr; }
          .payment-document-status { align-items:flex-start; flex-direction:column; }
          .expense-page .expense-header { margin:-14px -14px 0; padding:13px 14px; align-items:flex-start; }
          .expense-tabs { margin:0 -14px 14px; padding:8px 14px; }
          .expense-tabs button { min-width:150px; padding:9px 11px; }
        }

      `}</style>

    </div>
  );
}
