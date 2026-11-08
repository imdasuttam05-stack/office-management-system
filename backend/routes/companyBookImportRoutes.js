import express from "express";
import multer from "multer";
import auth from "../middleware/auth.js";
import requireCompanyContext from "../middleware/companyContext.js";
import businessAudit from "../middleware/businessAudit.js";
import { previewCompanyBookImport, importCompanyBookRows } from "../controllers/companyBookImportController.js";

const router = express.Router();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, callback) => {
    const name = String(file.originalname || "").toLowerCase();
    if (!/\.(xlsx|xls|csv)$/.test(name)) return callback(new Error("Upload an .xlsx, .xls or .csv file."));
    callback(null, true);
  },
});

router.use(auth, requireCompanyContext, businessAudit);
router.post("/preview", upload.single("file"), previewCompanyBookImport);
router.post("/import", importCompanyBookRows);

export default router;
