import express from "express";
import auth from "../middleware/auth.js";
import requireCompanyContext from "../middleware/companyContext.js";
import businessAudit from "../middleware/businessAudit.js";
import requirePermission from "../middleware/permission.js";
import { listGroups, createGroup, listLedgers, createLedger, listVouchers, createVoucher, ledgerStatement, listOpenBills, reverseVoucher, partyLedgerReport } from "../controllers/accountingController.js";

const router = express.Router();
router.use(auth, requireCompanyContext, businessAudit);
function accountingPermission(req) {
  const path = String(req.path || "/");
  const method = String(req.method || "GET").toUpperCase();
  if (path.startsWith("/vouchers") && method === "POST") {
    const type = String(req.body?.voucherType || "").toUpperCase();
    if (["PURCHASE", "RAW_PURCHASE"].includes(type)) return "purchase.create";
    if (type === "SALE") return "sales.create";
    if (type === "EXPENSE") return "expense.create";
    if (type === "PURCHASE_RETURN") return "purchase.edit";
    if (type === "SALE_RETURN") return "sales.edit";
    return "accounts.journal";
  }
  if (path.startsWith("/groups") || path.startsWith("/ledgers")) return method === "GET" ? "accounts.view" : "accounts.journal";
  if (path.startsWith("/vouchers") || path.startsWith("/open-bills") || path.startsWith("/party-ledger")) return "accounts.view";
  return "accounts.view";
}
router.use((req, res, next) => requirePermission(accountingPermission(req))(req, res, next));
router.get('/groups', listGroups);
router.post('/groups', createGroup);
router.get('/ledgers', listLedgers);
router.post('/ledgers', createLedger);
router.get('/vouchers', listVouchers);
router.get('/open-bills', listOpenBills);
router.get('/party-ledger', partyLedgerReport);
router.post('/vouchers', createVoucher);
router.post('/vouchers/:id/reverse', reverseVoucher);
router.get('/ledgers/:id/statement', ledgerStatement);
export default router;
