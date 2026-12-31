import express from "express";

import auth from "../middleware/auth.js";
import requireCompanyContext from "../middleware/companyContext.js";
import requirePermission from "../middleware/permission.js";

import {
  createPayroll,
  getPayrolls,
  getPayrollById,
} from "../controllers/payrollController.js";

const router = express.Router();

router.use(auth, requireCompanyContext);
router.use((req, res, next) => {
  const permission = req.method === "GET" ? "payroll.view" : "payroll.generate";
  return requirePermission(permission)(req, res, next);
});

router.get("/", getPayrolls);

router.post("/", createPayroll);

router.get("/:id", getPayrollById);

export default router;
