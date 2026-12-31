import express from "express";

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
} from "../controllers/expenseController.js";

import auth from "../middleware/auth.js";
import requireCompanyContext from "../middleware/companyContext.js";
import requirePermission from "../middleware/permission.js";

const router = express.Router();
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
