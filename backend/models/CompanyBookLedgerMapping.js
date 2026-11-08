import mongoose from "mongoose";
import companyScopePlugin from "./companyScopePlugin.js";

const schema = new mongoose.Schema({
  sourceLedgerName: { type: String, required: true, trim: true },
  ledgerId: { type: mongoose.Schema.Types.ObjectId, ref: "Ledger", required: true },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
}, { timestamps: true });

schema.index({ companyId: 1, sourceLedgerName: 1 }, { unique: true });
schema.plugin(companyScopePlugin, { financialYear: false });

export default mongoose.models.CompanyBookLedgerMapping || mongoose.model("CompanyBookLedgerMapping", schema);
