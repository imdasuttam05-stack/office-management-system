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
} from "../controllers/expenseController.js";

import auth from "../middleware/auth.js";
import requireCompanyContext from "../middleware/companyContext.js";
import requirePermission from "../middleware/permission.js";

const router = express.Router();
router.use(auth, requireCompanyContext);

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
  requirePermission("expense.create"),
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
  requirePermission("expense.edit"),
  updateExpense
);

router.delete(
  "/:id",
  requirePermission("expense.delete"),
  deleteExpense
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
