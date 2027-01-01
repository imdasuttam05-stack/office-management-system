import express from "express";
import multer from "multer";

import {
  createExpense,
  getExpenses,
  getExpenseById,
  updateExpense,
  deleteExpense,
  approveExpense,
  rejectExpense,
  getExpenseNatures,
  createExpenseNature,
  exportExpenseReportExcel,
  recordExpensePayment,
  previewExpensePaymentImport,
} from "../controllers/expenseController.js";

import auth from "../middleware/auth.js";
import requireCompanyContext from "../middleware/companyContext.js";
import requirePermission from "../middleware/permission.js";

const router = express.Router();

const paymentStatementUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024, files: 1 },
  fileFilter(_req, file, callback) {
    const fileName = String(file.originalname || "").toLowerCase();
    if (!/\.(xlsx|xls|csv)$/.test(fileName)) {
      return callback(new Error("Upload an .xlsx, .xls or .csv statement file."));
    }
    return callback(null, true);
  },
});

function handlePaymentStatementUpload(req, res, next) {
  paymentStatementUpload.single("file")(req, res, (error) => {
    if (!error) return next();
    if (error.code === "LIMIT_FILE_SIZE") {
      return res.status(413).json({ success: false, message: "Statement file is too large. Maximum size is 15 MB." });
    }
    return res.status(400).json({ success: false, message: error.message || "Statement upload failed." });
  });
}
router.use(auth, requireCompanyContext);

function requireExpenseAdmin(req, res, next) {
  const isAdmin = Boolean(req.user?.isMainAdmin) ||
    String(req.user?.role || "").trim().toLowerCase() === "admin";
  if (!isAdmin) {
    return res.status(403).json({
      success: false,
      message: "Only an Admin can perform this Expense action.",
    });
  }
  return next();
}


router.post(
  "/",
  requirePermission("expense.create"),
  createExpense
);

router.get(
  "/",
  requirePermission("expense.view"),
  getExpenses
);

router.get(
  "/natures",
  requirePermission("expense.view", "expense.create"),
  getExpenseNatures
);

router.post(
  "/natures",
  requireExpenseAdmin,
  createExpenseNature
);

router.get(
  "/report.xlsx",
  requirePermission("expense.view"),
  exportExpenseReportExcel
);

router.get(
  "/:id",
  requirePermission("expense.view"),
  getExpenseById
);

router.put(
  "/:id",
  requireExpenseAdmin,
  updateExpense
);

router.delete(
  "/:id",
  requirePermission("expense.delete"),
  deleteExpense
);


router.post(
  "/payment-import/preview",
  requirePermission("expense.payment", "expense.approve"),
  handlePaymentStatementUpload,
  previewExpensePaymentImport
);

router.patch(
  "/:id/payment",
  requirePermission("expense.payment", "expense.approve"),
  recordExpensePayment
);

router.patch(
  "/:id/approve",
  requirePermission("expense.approve"),
  approveExpense
);

router.patch(
  "/:id/reject",
  requirePermission("expense.reject"),
  rejectExpense
);

export default router;
