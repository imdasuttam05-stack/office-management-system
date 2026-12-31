import mongoose from "mongoose";
import companyScopePlugin from "./companyScopePlugin.js";

const expenseNatureSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 150 },
    normalizedName: { type: String, required: true, trim: true, lowercase: true },
    isActive: { type: Boolean, default: true, index: true },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  },
  { timestamps: true }
);

expenseNatureSchema.index({ companyId: 1, normalizedName: 1 }, { unique: true });
expenseNatureSchema.plugin(companyScopePlugin, { financialYear: false });

export default mongoose.model("ExpenseNature", expenseNatureSchema);
