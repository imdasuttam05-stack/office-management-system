import express from "express";
import auth from "../middleware/auth.js";
import requirePermission from "../middleware/permission.js";
import requireCompanyContext from "../middleware/companyContext.js";
import multer from "multer";
import { getConfiguredMailProvider } from "../services/mailService.js";

import {
  getEmployees,
  createEmployee,
  updateEmployee,

  getOptions,
  saveOptions,
  createCompany,
  updateCompany,
  listCompanies,

  getAttendance,
  saveAttendance,
  importAttendanceExcel,

  getAttendanceSettings,
  saveAttendanceSettings,

  getShifts,
  createShift,
  updateShift,

  getLeaves,
  createLeave,
  updateLeaveStatus,

  getHolidays,
  createHoliday,

  getSalaries,
  generateSalary,
  getSalarySlip,

  payrollApprovals,
  approvePayrollAdjustments,
} from "../controllers/hrController.js";

import {
  getEmployeeTasks,
  createEmployeeTask,
  updateEmployeeTask,
  getEmployeeLetterTypes,
  previewEmployeeLetter,
  sendEmployeeLetter,
  getEmployeeLetters,
} from "../controllers/employeeCommunicationController.js";

import {
  getAttendanceReport,
  exportAttendanceReportExcel,
  getSalaryReport,
  exportSalaryReportExcel,
  getSalarySlip as getDetailedSalarySlip,
  exportSalarySlipExcel,
  sendSalarySlipEmail,
} from "../controllers/reportController.js";

const router = express.Router();

import { carryForwardOpeningBalances, getOpeningBalanceSnapshot } from "../controllers/openingBalanceController.js";

// Resolve a permission for every HR/payroll request. Unknown paths fail closed.
function hrPermissionForRequest(req) {
  let path = String(req.path || "/").replace(/^\/payroll(?=\/)/, "");
  if (!path.startsWith("/")) path = `/${path}`;
  const method = String(req.method || "GET").toUpperCase();

  if (/^\/(?:companies|company)(?:\/|$)/.test(path)) return "users.manageAdmin";
  if (path.startsWith("/financial-year/opening-balances")) return "accounts.view";
  if (path.startsWith("/financial-year/carry-forward")) return "accounts.journal";
  if (path === "/email/status") return "users.manageAdmin";
  if (/^\/(?:employees|employee-tasks|employee-letter-types|employee-letters)(?:\/|$)/.test(path)) {
    if (method === "GET") return "employees.view";
    if (path.includes("/preview")) return "employees.view";
    return method === "POST" ? "employees.create" : "employees.edit";
  }
  if (/^\/(?:attendance|attendance-settings)(?:\/|$)/.test(path)) {
    if (method === "GET") return "attendance.view";
    return method === "POST" ? "attendance.create" : "attendance.edit";
  }
  if (path.startsWith("/shifts")) return method === "GET" ? "attendance.view" : "attendance.edit";
  if (path.startsWith("/leaves")) {
    if (method === "GET") return "leave.view";
    return method === "POST" ? "leave.create" : "leave.approve";
  }
  if (path.startsWith("/holidays")) return method === "GET" ? "leave.view" : "leave.approve";
  if (path.startsWith("/reports/attendance")) return "reports.view";
  if (path.startsWith("/reports/salary")) return "payroll.view";
  if (path.includes("payroll-approvals") || path.startsWith("/approvals")) return "payroll.edit";
  if (path.includes("salary/generate") || path.includes("salaries/generate")) return "payroll.generate";
  if (path.includes("salary-slip") || path.startsWith("/salaries")) return method === "GET" ? "payroll.view" : "payroll.edit";
  if (path.startsWith("/options")) return method === "GET" ? ["employees.view", "reports.view", "payroll.view"] : "employees.edit";
  return "users.manageAdmin";
}

router.use(auth);
router.use((req, res, next) => {
  const required = hrPermissionForRequest(req);
  return requirePermission(...(Array.isArray(required) ? required : [required]))(req, res, next);
});

// All HR/payroll business endpoints are company + financial-year scoped.
// Company list/create must remain available before the first selection.
router.use((req, res, next) => {
  if (/^(?:\/(?:companies|company)(?:\/[^/]+)?|\/payroll\/(?:companies|company)(?:\/[^/]+)?)\/?$/.test(req.path)) return next();
  return requireCompanyContext(req, res, next);
});

/* =========================================================
   ATTENDANCE EXCEL UPLOAD
   Keep the uploaded workbook in memory because the attendance
   importer reads the XLS/XLSX/CSV buffer directly.
========================================================= */
const attendanceUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 10 * 1024 * 1024,
  },
  fileFilter: (req, file, cb) => {
    const name = String(file.originalname || "").toLowerCase();
    const allowed =
      name.endsWith(".xlsx") ||
      name.endsWith(".xls") ||
      name.endsWith(".csv");

    if (!allowed) {
      return cb(
        new Error("Only Excel (.xlsx/.xls) or CSV files are allowed.")
      );
    }

    cb(null, true);
  },
}).single("file");

function handleAttendanceUpload(req, res, next) {
  attendanceUpload(req, res, (err) => {
    if (err) {
      console.error("Attendance upload middleware:", err);
      return res.status(400).json({
        success: false,
        message: err.message || "Attendance file upload failed.",
      });
    }

    next();
  });
}


/* =========================================================
   EMPLOYEES
========================================================= */

// /api/hr/employees
router.get("/employees", getEmployees);
router.post("/employees", createEmployee);
router.put("/employees/:id", updateEmployee);


// Payroll compatibility
// /api/payroll/employees
router.get("/payroll/employees", getEmployees);
router.post("/payroll/employees", createEmployee);
router.put("/payroll/employees/:id", updateEmployee);


/* =========================================================
   EMPLOYEE TASKS & LETTERS
========================================================= */
router.get("/employee-tasks", getEmployeeTasks);
router.post("/employee-tasks", createEmployeeTask);
router.put("/employee-tasks/:id", updateEmployeeTask);

router.get("/employee-letter-types", getEmployeeLetterTypes);
router.post("/employee-letters/preview", previewEmployeeLetter);
router.post("/employee-letters/send", sendEmployeeLetter);
router.get("/employee-letters", getEmployeeLetters);

// /api/payroll compatibility
router.get("/payroll/employee-tasks", getEmployeeTasks);
router.post("/payroll/employee-tasks", createEmployeeTask);
router.put("/payroll/employee-tasks/:id", updateEmployeeTask);
router.get("/payroll/employee-letter-types", getEmployeeLetterTypes);
router.post("/payroll/employee-letters/preview", previewEmployeeLetter);
router.post("/payroll/employee-letters/send", sendEmployeeLetter);
router.get("/payroll/employee-letters", getEmployeeLetters);


/* =========================================================
   OPTIONS
========================================================= */

// /api/hr/options
router.get("/options", getOptions);
router.post("/options", saveOptions);
router.put("/options", saveOptions);


// Payroll compatibility
// /api/payroll/options
router.get("/payroll/options", getOptions);
router.post("/payroll/options", saveOptions);


/* =========================================================
   FINANCIAL YEAR OPENING BALANCE CARRY FORWARD
========================================================= */
router.post("/financial-year/carry-forward", carryForwardOpeningBalances);
router.get("/financial-year/opening-balances", getOpeningBalanceSnapshot);

/* =========================================================
   COMPANY
========================================================= */

router.get("/companies", listCompanies);
router.get("/company", listCompanies);
router.post("/company", createCompany);
router.post("/companies", createCompany);
router.put("/companies/:id", updateCompany);

// Payroll compatibility
router.post("/payroll/company", createCompany);


/* =========================================================
   ATTENDANCE
========================================================= */

// /api/hr/attendance
router.get("/attendance", getAttendance);
router.post("/attendance", saveAttendance);
router.post(
  "/attendance/import",
  handleAttendanceUpload,
  importAttendanceExcel
);


// Payroll compatibility
// /api/payroll/attendance
router.get("/payroll/attendance", getAttendance);
router.post("/payroll/attendance", saveAttendance);
router.post(
  "/payroll/attendance/import",
  handleAttendanceUpload,
  importAttendanceExcel
);


/* =========================================================
   ATTENDANCE SETTINGS
========================================================= */

// /api/hr/attendance-settings
router.get(
  "/attendance-settings",
  getAttendanceSettings
);

router.post(
  "/attendance-settings",
  saveAttendanceSettings
);

router.put(
  "/attendance-settings",
  saveAttendanceSettings
);



router.get("/email/status", (req, res) => {
  const provider = getConfiguredMailProvider();
  const configured = provider === "smtp" || provider === "smtp-gmail" || provider === "gmail"
    ? Boolean(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS)
    : Boolean(process.env.RESEND_API_KEY);

  return res.json({
    success: true,
    provider,
    configured,
    smtp: provider === "smtp" || provider === "smtp-gmail" || provider === "gmail"
      ? {
          host: process.env.SMTP_HOST || "",
          port: Number(process.env.SMTP_PORT || 465),
          secure: String(process.env.SMTP_SECURE ?? "true").toLowerCase() === "true",
          user: process.env.SMTP_USER || "",
          from: process.env.SMTP_FROM || "",
        }
      : null,
  });
});

// /api/payroll/attendance/settings
router.get(
  "/attendance/settings",
  getAttendanceSettings
);

router.post(
  "/attendance/settings",
  saveAttendanceSettings
);

router.put(
  "/attendance/settings",
  saveAttendanceSettings
);


/* =========================================================
   SHIFTS
========================================================= */

// /api/hr/shifts
router.get("/shifts", getShifts);
router.post("/shifts", createShift);
router.put("/shifts/:id", updateShift);


// /api/payroll/shifts
router.get("/payroll/shifts", getShifts);
router.post("/payroll/shifts", createShift);
router.put(
  "/payroll/shifts/:id",
  updateShift
);

// Compatibility: frontend HR API currently uses /api/payroll/attendance/shifts
router.get("/attendance/shifts", getShifts);
router.post("/attendance/shifts", createShift);
router.put(
  "/attendance/shifts/:id",
  updateShift
);


/* =========================================================
   LEAVES
========================================================= */

// /api/hr/leaves
router.get("/leaves", getLeaves);
router.post("/leaves", createLeave);
router.put(
  "/leaves/:id/status",
  updateLeaveStatus
);


// /api/payroll/leaves
router.get("/payroll/leaves", getLeaves);
router.post("/payroll/leaves", createLeave);
router.put(
  "/payroll/leaves/:id/status",
  updateLeaveStatus
);


/* =========================================================
   HOLIDAYS
========================================================= */

// /api/hr/holidays
router.get("/holidays", getHolidays);
router.post("/holidays", createHoliday);


// /api/payroll/holidays
router.get("/payroll/holidays", getHolidays);
router.post("/payroll/holidays", createHoliday);


/* =========================================================
   SALARIES
========================================================= */

// /api/hr/salaries
router.get("/salaries", getSalaries);

router.post(
  "/salary/generate",
  generateSalary
);

router.get(
  "/salary-slip/:id",
  getSalarySlip
);


// /api/payroll/salaries
router.get(
  "/payroll/salaries",
  getSalaries
);

// Backward-compatible aliases for payroll generation
router.post(
  "/salaries/generate",
  generateSalary
);

router.post(
  "/payroll/salary/generate",
  generateSalary
);

router.get(
  "/payroll/salary-slip/:id",
  getSalarySlip
);


/* =========================================================
   PAYROLL APPROVALS
========================================================= */

// /api/hr/payroll-approvals
router.get(
  "/payroll-approvals",
  payrollApprovals
);

router.post(
  "/payroll-approvals/adjustments",
  approvePayrollAdjustments
);


// /api/payroll/approvals
// server.js mounts this router at /api/payroll
router.get(
  "/approvals",
  payrollApprovals
);

router.post(
  "/approvals/bulk",
  approvePayrollAdjustments
);

// Backward-compatible aliases for older frontend builds
router.get(
  "/payroll/approvals",
  payrollApprovals
);

router.post(
  "/payroll/approvals/bulk",
  approvePayrollAdjustments
);

router.post(
  "/payroll/approvals/adjustments",
  approvePayrollAdjustments
);


/* =========================================================
   REPORTS / EXPORTS
========================================================= */
router.get("/reports/attendance", getAttendanceReport);
router.get("/reports/attendance.xlsx", exportAttendanceReportExcel);
router.get("/reports/salary", getSalaryReport);
router.get("/reports/salary.xlsx", exportSalaryReportExcel);

// Detailed salary slip with employee/statutory information.
router.get("/reports/salary-slip/:id", getDetailedSalarySlip);
router.get("/reports/salary-slip/:id.xlsx", exportSalarySlipExcel);
router.post("/reports/salary-slip/:id/email", sendSalarySlipEmail);

// Canonical salary slip API used by the frontend. Keep the old route too.
router.get("/salaries/:id/slip", getDetailedSalarySlip);

/* =========================================================
   EXPORT
========================================================= */

export default router;
