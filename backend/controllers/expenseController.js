import mongoose from "mongoose";
import Expense from "../models/Expense.js";
import ExpenseNature from "../models/ExpenseNature.js";
import XLSX from "xlsx";

/* =========================================================
   HELPERS
========================================================= */

function cleanString(value, maxLength = 2000) {
  return String(value ?? "")
    .trim()
    .slice(0, maxLength);
}

function escapeRegex(value) {
  return String(value || "").replace(
    /[.*+?^${}()|[\]\\]/g,
    "\\$&"
  );
}

function hasPermission(req, permission) {
  return Boolean(req.user?.isMainAdmin) ||
    req.permissions?.includes("*") ||
    req.permissions?.includes(permission);
}

function isExpenseAdmin(req) {
  return Boolean(req.user?.isMainAdmin) ||
    String(req.user?.role || "").trim().toLowerCase() === "admin";
}

function canSeeAllExpenses(req) {
  // Admin users can see the complete Expense register. Other roles need the
  // explicit expense.viewAll permission; expense.view alone is not enough.
  return isExpenseAdmin(req) || hasPermission(req, "expense.viewAll");
}

function canManageExpense(req, expense) {
  if (isExpenseAdmin(req) || canSeeAllExpenses(req)) {
    return true;
  }

  return (
    String(expense.createdBy?._id || expense.createdBy) ===
    String(req.user?._id)
  );
}

function validExpenseId(id) {
  return mongoose.isValidObjectId(id);
}

function parseAmount(value) {
  const amount = Number(value);

  if (
    !Number.isFinite(amount) ||
    amount <= 0 ||
    amount > 1000000000
  ) {
    return null;
  }

  return amount;
}

function parseDate(value) {
  if (value === undefined || value === null || value === "") {
    return null;
  }

  // HTML date inputs submit YYYY-MM-DD. Parse this explicitly so it is
  // not affected by browser/server locale handling.
  if (typeof value === "string") {
    const raw = value.trim();
    if (!raw) return null;

    let match = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (match) {
      const [, yearText, monthText, dayText] = match;
      const year = Number(yearText);
      const month = Number(monthText);
      const day = Number(dayText);
      const date = new Date(Date.UTC(year, month - 1, day));

      if (
        date.getUTCFullYear() !== year ||
        date.getUTCMonth() !== month - 1 ||
        date.getUTCDate() !== day
      ) {
        return null;
      }

      return date;
    }

    // Also accept common manually-entered/OCR dates in day-first format.
    match = raw.match(/^(\d{1,2})[\/-](\d{1,2})[\/-](\d{4})$/);
    if (match) {
      const [, dayText, monthText, yearText] = match;
      const year = Number(yearText);
      const month = Number(monthText);
      const day = Number(dayText);
      const date = new Date(Date.UTC(year, month - 1, day));

      if (
        date.getUTCFullYear() !== year ||
        date.getUTCMonth() !== month - 1 ||
        date.getUTCDate() !== day
      ) {
        return null;
      }

      return date;
    }
  }

  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date;
}

function getExpenseDateFromBody(body = {}) {
  return body.date ?? body.expenseDate ?? body.expense_date ?? null;
}

/* =========================================================
   SAFE EXPENSE RESPONSE
========================================================= */

function safeExpense(expense) {
  if (!expense) {
    return null;
  }

  const data =
    typeof expense.toObject === "function"
      ? expense.toObject()
      : { ...expense };

  delete data.__v;

  return data;
}

/* =========================================================
   CREATE EXPENSE
========================================================= */

export const createExpense = async (
  req,
  res
) => {
  try {
    if (!req.user?._id) {
      return res.status(401).json({
        success: false,
        message:
          "Authentication required.",
      });
    }

    const body = req.body || {};
    const {
      natureOfExpense,
      natureItems,
      amount,
      gpayNo,
      payeeName,
      billNo,
      description,
      forceSave,
    } = body;

    // Keep compatibility with clients that use expenseDate / expense_date.
    const parsedDate = parseDate(getExpenseDateFromBody(body));

    const cleanNatureItems = Array.isArray(natureItems)
      ? natureItems.map((item) => ({ natureOfExpense: cleanString(item?.natureOfExpense, 150), amount: parseAmount(item?.amount) })).filter((item) => item.natureOfExpense && item.amount > 0)
      : [];
    const natureItemsTotal = cleanNatureItems.reduce((sum, item) => sum + item.amount, 0);
    const expenseAmount = cleanNatureItems.length ? Number(natureItemsTotal.toFixed(2)) : parseAmount(amount);

    const cleanNature =
      cleanString(
        natureOfExpense,
        150
      );

    const cleanPayee =
      cleanString(
        payeeName,
        150
      );

    const cleanGpay =
      cleanString(
        gpayNo,
        120
      );

    const cleanBillNo =
      cleanString(
        billNo,
        120
      );

    const cleanDescription =
      cleanString(
        description,
        2000
      );

    /* -------------------------
       VALIDATION
    ------------------------- */

    if (!parsedDate) {
      return res.status(400).json({
        success: false,
        message:
          "A valid expense date is required.",
      });
    }

    if (!cleanNature) {
      return res.status(400).json({
        success: false,
        message:
          "Nature of expense is required.",
      });
    }

    if (expenseAmount === null) {
      return res.status(400).json({
        success: false,
        message:
          "A valid expense amount is required.",
      });
    }

    if (!cleanPayee) {
      return res.status(400).json({
        success: false,
        message:
          "Payee name is required.",
      });
    }

    /* -------------------------
       DUPLICATE DETECTION
    ------------------------- */

    // Check the same transaction reference / invoice number exactly, and
    // check similar payee + amount entries in a +/- 3 calendar-day window.
    const expenseDay = new Date(Date.UTC(
      parsedDate.getUTCFullYear(),
      parsedDate.getUTCMonth(),
      parsedDate.getUTCDate()
    ));
    const dateWindowStart = new Date(expenseDay.getTime() - 3 * 24 * 60 * 60 * 1000);
    const dateWindowEnd = new Date(expenseDay.getTime() + 3 * 24 * 60 * 60 * 1000 + 24 * 60 * 60 * 1000 - 1);

    const exactReferenceConditions = [];
    if (cleanGpay) {
      exactReferenceConditions.push({
        gpayNo: { $regex: `^${escapeRegex(cleanGpay)}$`, $options: "i" },
      });
    }
    if (cleanBillNo) {
      exactReferenceConditions.push({
        billNo: { $regex: `^${escapeRegex(cleanBillNo)}$`, $options: "i" },
        payeeName: { $regex: `^${escapeRegex(cleanPayee)}$`, $options: "i" },
        amount: expenseAmount,
      });
    }

    const nearDateCondition = {
      amount: expenseAmount,
      payeeName: { $regex: `^${escapeRegex(cleanPayee)}$`, $options: "i" },
      date: { $gte: dateWindowStart, $lte: dateWindowEnd },
    };
    const duplicateConditions = [nearDateCondition, ...exactReferenceConditions];
    const duplicateFilter = {
      isDeleted: false,
      $or: duplicateConditions,
    };
    if (!canSeeAllExpenses(req)) {
      duplicateFilter.createdBy = req.user._id;
    }
    const duplicate = await Expense.findOne(duplicateFilter)
      .sort({ createdAt: -1 })
      .lean();

    /*
      Only Admin / Manager can bypass
      duplicate protection.
    */

    const isOverride =
      Boolean(forceSave) &&
      hasPermission(req, "expense.approve");

    if (
      duplicate &&
      !isOverride
    ) {
      let similarity = 85;

      let matchReason = "Same payee and amount within 3 days";
      if (
        cleanGpay && duplicate.gpayNo &&
        cleanGpay.toLowerCase() === String(duplicate.gpayNo).toLowerCase()
      ) {
        similarity = 100;
        matchReason = "Same G-Pay / UPI transaction reference";
      } else if (
        cleanBillNo && duplicate.billNo &&
        cleanBillNo.toLowerCase() === String(duplicate.billNo).toLowerCase()
      ) {
        similarity = 98;
        matchReason = "Same bill / invoice number, payee and amount";
      } else if (
        String(duplicate.natureOfExpense || "").toLowerCase() === cleanNature.toLowerCase()
      ) {
        similarity = 92;
        matchReason = "Same payee, amount and expense nature within 3 days";
      }

      return res.status(409).json({
        success: false,

        duplicate: true,

        message:
          "Possible duplicate expense found. Manager or Admin approval is required to save it anyway.",

        similarity,
        matchReason,

        existingExpense: {
          id:
            duplicate._id,

          date:
            duplicate.date,

          natureOfExpense:
            duplicate.natureOfExpense,

          amount:
            duplicate.amount,

          payeeName:
            duplicate.payeeName,

          billNo:
            duplicate.billNo || "",

          gpayNo:
            duplicate.gpayNo || "",

          matchReason,
        },
      });
    }

    /* -------------------------
       CREATE
    ------------------------- */

    const expense =
      await Expense.create({
        date:
          parsedDate,

        natureOfExpense:
          cleanNature,

        amount:
          expenseAmount,

        natureItems: cleanNatureItems,

        gpayNo:
          cleanGpay,

        payeeName:
          cleanPayee,

        billNo:
          cleanBillNo,

        description:
          cleanDescription,

        createdBy:
          req.user._id,

        status:
          "pending",

        duplicateOverrideBy:
          isOverride
            ? req.user._id
            : null,

        duplicateOverrideAt:
          isOverride
            ? new Date()
            : null,
      });

    return res.status(201).json({
      success: true,

      duplicate: false,

      message:
        "Expense created successfully.",

      expense:
        safeExpense(expense),
    });
  } catch (error) {
    console.error(
      "CREATE EXPENSE ERROR:",
      error.message
    );

    return res.status(500).json({
      success: false,
      message:
        "Unable to create expense.",
    });
  }
};

/* =========================================================
   GET EXPENSES
========================================================= */

export const getExpenses = async (
  req,
  res
) => {
  try {
    if (!req.user?._id) {
      return res.status(401).json({
        success: false,
        message:
          "Authentication required.",
      });
    }

    const filter = {
      isDeleted: false,
    };

    /*
      Admin / Manager:
      See all expenses.

      Employee:
      See only own expenses.
    */

    if (
      !canSeeAllExpenses(req)
    ) {
      filter.createdBy =
        req.user._id;
    }

    const expenses =
      await Expense.find(filter)
        .populate(
          "createdBy",
          "name email role"
        )
        .populate(
          "approvedBy",
          "name email role"
        )
        .populate(
          "rejectedBy",
          "name email role"
        )
        .sort({
          date: -1,
          createdAt: -1,
        })
        .lean();

    return res.status(200).json({
      success: true,

      count:
        expenses.length,

      expenses,
    });
  } catch (error) {
    console.error(
      "GET EXPENSES ERROR:",
      error.message
    );

    return res.status(500).json({
      success: false,
      message:
        "Unable to fetch expenses.",
    });
  }
};

/* =========================================================
   GET EXPENSE BY ID
========================================================= */

export const getExpenseById = async (
  req,
  res
) => {
  try {
    const { id } =
      req.params;

    if (
      !validExpenseId(id)
    ) {
      return res.status(400).json({
        success: false,
        message:
          "Invalid expense ID.",
      });
    }

    const expense =
      await Expense.findOne({
        _id: id,
        isDeleted: false,
      })
        .populate(
          "createdBy",
          "name email role"
        )
        .populate(
          "approvedBy",
          "name email role"
        )
        .populate(
          "rejectedBy",
          "name email role"
        )
        .lean();

    if (!expense) {
      return res.status(404).json({
        success: false,
        message:
          "Expense not found.",
      });
    }

    /*
      Employee can only access
      their own expense.
    */

    if (
      !canSeeAllExpenses(req) &&
      String(
        expense.createdBy?._id
      ) !==
        String(
          req.user?._id
        )
    ) {
      return res.status(403).json({
        success: false,
        message:
          "You do not have access to this expense.",
      });
    }

    return res.status(200).json({
      success: true,
      expense,
    });
  } catch (error) {
    console.error(
      "GET EXPENSE ERROR:",
      error.message
    );

    return res.status(500).json({
      success: false,
      message:
        "Unable to fetch expense.",
    });
  }
};

/* =========================================================
   UPDATE EXPENSE
========================================================= */

export const updateExpense = async (
  req,
  res
) => {
  try {
    const { id } =
      req.params;

    if (
      !validExpenseId(id)
    ) {
      return res.status(400).json({
        success: false,
        message:
          "Invalid expense ID.",
      });
    }

    const expense =
      await Expense.findOne({
        _id: id,
        isDeleted: false,
      });

    if (!expense) {
      return res.status(404).json({
        success: false,
        message:
          "Expense not found.",
      });
    }

    if (
      !canManageExpense(req, expense)
    ) {
      return res.status(403).json({
        success: false,
        message:
          "You do not have permission to edit this expense.",
      });
    }

    // Admins may correct a voucher even after approval/rejection. Non-admin
    // editors (where enabled) remain restricted to their own pending vouchers.
    if (!isExpenseAdmin(req) && expense.status !== "pending") {
      return res.status(409).json({
        success: false,
        message: "Only pending expenses can be edited by non-admin users.",
      });
    }

    const body =
      req.body || {};

    /* -------------------------
       DATE
    ------------------------- */

    const submittedDate = getExpenseDateFromBody(body);
    if (submittedDate !== null) {
      const date = parseDate(submittedDate);

      if (!date) {
        return res.status(400).json({
          success: false,
          message:
            "Invalid date.",
        });
      }

      expense.date =
        date;
    }

    /* -------------------------
       NATURE
    ------------------------- */

    if (
      body.natureOfExpense !==
      undefined
    ) {
      const value =
        cleanString(
          body.natureOfExpense,
          150
        );

      if (!value) {
        return res.status(400).json({
          success: false,
          message:
            "Nature of expense is required.",
        });
      }

      expense.natureOfExpense =
        value;
    }

    /* -------------------------
       AMOUNT
    ------------------------- */

    if (
      body.amount !==
      undefined
    ) {
      const amount =
        parseAmount(
          body.amount
        );

      if (
        amount === null
      ) {
        return res.status(400).json({
          success: false,
          message:
            "Invalid amount.",
        });
      }

      expense.amount =
        amount;
    }

    /* -------------------------
       PAYEE
    ------------------------- */

    if (
      body.payeeName !==
      undefined
    ) {
      const value =
        cleanString(
          body.payeeName,
          150
        );

      if (!value) {
        return res.status(400).json({
          success: false,
          message:
            "Payee name is required.",
        });
      }

      expense.payeeName =
        value;
    }

    /* -------------------------
       GPAY
    ------------------------- */

    if (
      body.gpayNo !==
      undefined
    ) {
      expense.gpayNo =
        cleanString(
          body.gpayNo,
          120
        );
    }

    /* -------------------------
       BILL NUMBER
    ------------------------- */

    if (
      body.billNo !==
      undefined
    ) {
      expense.billNo =
        cleanString(
          body.billNo,
          120
        );
    }

    /* -------------------------
       DESCRIPTION
    ------------------------- */

    if (
      body.description !==
      undefined
    ) {
      expense.description =
        cleanString(
          body.description,
          2000
        );
    }

    if (Number(expense.paidAmount || 0) + 0.009 >= Number(expense.amount || 0)) {
      expense.paymentStatus = "completed";
    } else {
      expense.paymentStatus = "pending";
    }

    expense.updatedBy =
      req.user._id;

    await expense.save();

    return res.status(200).json({
      success: true,

      message:
        "Expense updated successfully.",

      expense:
        safeExpense(expense),
    });
  } catch (error) {
    console.error(
      "UPDATE EXPENSE ERROR:",
      error.message
    );

    return res.status(500).json({
      success: false,
      message:
        "Unable to update expense.",
    });
  }
};

/* =========================================================
   DELETE EXPENSE
   ADMIN ONLY
========================================================= */

export const deleteExpense = async (
  req,
  res
) => {
  try {
    const { id } =
      req.params;

    if (
      !validExpenseId(id)
    ) {
      return res.status(400).json({
        success: false,
        message:
          "Invalid expense ID.",
      });
    }

    const expense =
      await Expense.findOne({
        _id: id,
        isDeleted: false,
      });

    if (!expense) {
      return res.status(404).json({
        success: false,
        message:
          "Expense not found.",
      });
    }

    if (!canManageExpense(req, expense)) {
      return res.status(403).json({
        success: false,
        message: "You do not have permission to delete this expense.",
      });
    }

    /*
      Soft delete.
      Data remains in database for audit.
    */

    expense.isDeleted =
      true;

    expense.deletedBy =
      req.user._id;

    expense.deletedAt =
      new Date();

    expense.updatedBy =
      req.user._id;

    await expense.save();

    return res.status(200).json({
      success: true,

      message:
        "Expense deleted successfully.",
    });
  } catch (error) {
    console.error(
      "DELETE EXPENSE ERROR:",
      error.message
    );

    return res.status(500).json({
      success: false,
      message:
        "Unable to delete expense.",
    });
  }
};

/* =========================================================
   APPROVE EXPENSE
   ADMIN / MANAGER ONLY
========================================================= */

export const approveExpense = async (
  req,
  res
) => {
  try {
    const { id } =
      req.params;

    if (
      !validExpenseId(id)
    ) {
      return res.status(400).json({
        success: false,
        message:
          "Invalid expense ID.",
      });
    }

    const expense =
      await Expense.findOne({
        _id: id,
        isDeleted: false,
      });

    if (!expense) {
      return res.status(404).json({
        success: false,
        message:
          "Expense not found.",
      });
    }

    if (!canManageExpense(req, expense)) {
      return res.status(403).json({
        success: false,
        message: "You do not have permission to approve or reject this expense.",
      });
    }

    if (
      expense.status !==
      "pending"
    ) {
      return res.status(409).json({
        success: false,
        message:
          "Only pending expenses can be approved.",
      });
    }

    expense.status =
      "approved";

    expense.approvedBy =
      req.user._id;

    expense.approvedAt =
      new Date();

    expense.rejectedBy =
      null;

    expense.rejectedAt =
      null;

    expense.rejectedReason =
      "";

    expense.updatedBy =
      req.user._id;

    await expense.save();

    return res.status(200).json({
      success: true,

      message:
        "Expense approved successfully.",

      expense:
        safeExpense(expense),
    });
  } catch (error) {
    console.error(
      "APPROVE EXPENSE ERROR:",
      error.message
    );

    return res.status(500).json({
      success: false,
      message:
        "Unable to approve expense.",
    });
  }
};

/* =========================================================
   REJECT EXPENSE
   ADMIN / MANAGER ONLY
========================================================= */

export const rejectExpense = async (
  req,
  res
) => {
  try {
    const { id } =
      req.params;

    if (
      !validExpenseId(id)
    ) {
      return res.status(400).json({
        success: false,
        message:
          "Invalid expense ID.",
      });
    }

    const expense =
      await Expense.findOne({
        _id: id,
        isDeleted: false,
      });

    if (!expense) {
      return res.status(404).json({
        success: false,
        message:
          "Expense not found.",
      });
    }

    if (!canManageExpense(req, expense)) {
      return res.status(403).json({
        success: false,
        message: "You do not have permission to approve or reject this expense.",
      });
    }

    if (
      expense.status !==
      "pending"
    ) {
      return res.status(409).json({
        success: false,
        message:
          "Only pending expenses can be rejected.",
      });
    }

    const reason =
      cleanString(
        req.body?.reason,
        1000
      );

    if (!reason) {
      return res.status(400).json({
        success: false,
        message:
          "Rejection reason is required.",
      });
    }

    expense.status =
      "rejected";

    expense.rejectedBy =
      req.user._id;

    expense.rejectedAt =
      new Date();

    expense.rejectedReason =
      reason;

    expense.updatedBy =
      req.user._id;

    await expense.save();

    return res.status(200).json({
      success: true,

      message:
        "Expense rejected successfully.",

      expense:
        safeExpense(expense),
    });
  } catch (error) {
    console.error(
      "REJECT EXPENSE ERROR:",
      error.message
    );

    return res.status(500).json({
      success: false,
      message:
        "Unable to reject expense.",
    });
  }
};


/* =========================================================
   EXPENSE NATURE MASTER
========================================================= */

function normalizeNatureName(value) {
  return cleanString(value, 150)
    .normalize("NFKC")
    .toLocaleLowerCase("en-IN")
    .replace(/\s+/g, " ");
}

export const getExpenseNatures = async (req, res) => {
  try {
    const [savedNatures, usedNatures] = await Promise.all([
      ExpenseNature.find({ isActive: true }).sort({ name: 1 }).lean(),
      Expense.distinct("natureOfExpense", { isDeleted: false }),
    ]);

    const names = new Map();
    for (const item of savedNatures) {
      const name = cleanString(item.name, 150);
      if (name) names.set(normalizeNatureName(name), name);
    }
    for (const item of usedNatures) {
      const name = cleanString(item, 150);
      if (name && !names.has(normalizeNatureName(name))) {
        names.set(normalizeNatureName(name), name);
      }
    }

    return res.status(200).json({
      success: true,
      natures: [...names.values()].sort((a, b) => a.localeCompare(b, "en-IN")),
    });
  } catch (error) {
    console.error("GET EXPENSE NATURES ERROR:", error?.message || error);
    return res.status(500).json({ success: false, message: "Unable to load expense nature options." });
  }
};

export const createExpenseNature = async (req, res) => {
  try {
    const name = cleanString(req.body?.name, 150);
    const normalizedName = normalizeNatureName(name);
    if (!name) {
      return res.status(400).json({ success: false, message: "Please enter a nature name." });
    }

    let nature = await ExpenseNature.findOne({ normalizedName, isActive: true });
    if (!nature) {
      try {
        nature = await ExpenseNature.create({
          name,
          normalizedName,
          createdBy: req.user?._id || null,
        });
      } catch (error) {
        if (error?.code !== 11000) throw error;
        nature = await ExpenseNature.findOne({ normalizedName, isActive: true });
      }
    }

    return res.status(200).json({
      success: true,
      message: "Expense nature is available in the dropdown.",
      nature: nature ? { _id: nature._id, name: nature.name } : { name },
    });
  } catch (error) {
    console.error("CREATE EXPENSE NATURE ERROR:", error?.message || error);
    return res.status(500).json({ success: false, message: "Unable to save expense nature." });
  }
};


/* =========================================================
   RECORD EXPENSE PAYMENT (supports partial payments)
========================================================= */

export const recordExpensePayment = async (req, res) => {
  try {
    if (!req.user?._id) {
      return res.status(401).json({ success: false, message: "Authentication required." });
    }

    const { id } = req.params;
    if (!validExpenseId(id)) {
      return res.status(400).json({ success: false, message: "Invalid expense ID." });
    }

    const expense = await Expense.findOne({ _id: id, isDeleted: false });
    if (!expense) {
      return res.status(404).json({ success: false, message: "Expense not found." });
    }

    if (!canManageExpense(req, expense)) {
      return res.status(403).json({ success: false, message: "You do not have permission to record payment for this expense." });
    }

    const body = req.body || {};
    const paymentDate = parseDate(body.paymentDate);
    const parsedPaymentAmount = parseAmount(body.amount);
    const paymentAmount = parsedPaymentAmount === null ? null : Number(parsedPaymentAmount.toFixed(2));
    const paymentMode = cleanString(body.paymentMode || "upi", 30).toLowerCase();
    const allowedModes = ["cash", "bank_transfer", "upi", "cheque", "other"];

    if (!paymentDate) {
      return res.status(400).json({ success: false, message: "Please enter a valid payment date." });
    }
    if (paymentAmount === null) {
      return res.status(400).json({ success: false, message: "Please enter a valid payment amount." });
    }
    if (!allowedModes.includes(paymentMode)) {
      return res.status(400).json({ success: false, message: "Please select a valid payment mode." });
    }

    const currentPaid = Number(expense.paidAmount || 0);
    const dueAmount = Math.max(0, Number((Number(expense.amount || 0) - currentPaid).toFixed(2)));
    if (dueAmount <= 0.009 || paymentAmount > dueAmount + 0.009) {
      return res.status(409).json({
        success: false,
        message: dueAmount <= 0.009 ? "This expense is already fully paid." : `Payment amount cannot exceed the due amount of ${dueAmount.toFixed(2)}.`,
      });
    }

    const paymentReference = cleanString(body.reference, 150);
    if (paymentReference) {
      const referencePattern = `^${escapeRegex(paymentReference)}$`;
      const duplicateReference = await Expense.findOne({
        _id: { $ne: expense._id },
        isDeleted: false,
        "paymentEntries.reference": { $regex: referencePattern, $options: "i" },
      }).select("_id payeeName").lean();
      const repeatedOnSameExpense = (expense.paymentEntries || []).some((entry) =>
        String(entry.reference || "").trim().toLowerCase() === paymentReference.toLowerCase()
      );
      if (duplicateReference || repeatedOnSameExpense) {
        return res.status(409).json({
          success: false,
          code: "DUPLICATE_PAYMENT_REFERENCE",
          message: "This transaction reference has already been recorded. Please check the imported bank row before saving again.",
        });
      }
    }

    expense.paymentEntries.push({
      paymentDate,
      amount: paymentAmount,
      paymentMode,
      reference: paymentReference,
      remarks: cleanString(body.remarks, 1000),
      recordedBy: req.user._id,
      recordedAt: new Date(),
    });
    expense.paidAmount = Number((currentPaid + paymentAmount).toFixed(2));
    expense.paymentStatus = expense.paidAmount + 0.009 >= Number(expense.amount || 0) ? "completed" : "pending";
    expense.updatedBy = req.user._id;

    await expense.save();

    return res.status(200).json({
      success: true,
      message: expense.paymentStatus === "completed" ? "Payment completed successfully." : "Payment entry saved. Remaining amount is still pending.",
      expense: safeExpense(expense),
      dueAmount: Math.max(0, Number(expense.amount || 0) - Number(expense.paidAmount || 0)),
    });
  } catch (error) {
    console.error("RECORD EXPENSE PAYMENT ERROR:", error?.stack || error?.message || error);
    return res.status(500).json({ success: false, message: "Unable to record expense payment." });
  }
};



/* =========================================================
   PAYMENT IMPORT PREVIEW (EXCEL / CSV)
   This endpoint only reads and previews rows. It never posts a payment.
========================================================= */

function paymentImportHeaderKey(value) {
  return String(value ?? "").trim().toLowerCase().replace(/[^a-z0-9]/g, "");
}

function findPaymentImportColumn(headers, aliases) {
  const wanted = new Set(aliases.map(paymentImportHeaderKey));
  return headers.findIndex((value) => wanted.has(paymentImportHeaderKey(value)));
}

function parsePaymentImportMoney(value) {
  if (value === null || value === undefined || value === "") return 0;
  if (typeof value === "number") return Number.isFinite(value) ? Math.round(value * 100) / 100 : 0;
  const raw = String(value).replace(/[₹,\s]/g, "").replace(/\((.*)\)/, "-$1").replace(/[^0-9.-]/g, "");
  const amount = Number(raw);
  return Number.isFinite(amount) ? Math.round(amount * 100) / 100 : 0;
}

function parsePaymentImportDate(value) {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, "0")}-${String(value.getDate()).padStart(2, "0")}`;
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    const parsed = XLSX.SSF.parse_date_code(value);
    if (parsed) return `${parsed.y}-${String(parsed.m).padStart(2, "0")}-${String(parsed.d).padStart(2, "0")}`;
  }
  const raw = String(value ?? "").trim();
  if (!raw) return "";
  let match = raw.match(/^(\d{1,2})[-\s]([A-Za-z]{3})[-\s](\d{2,4})$/);
  if (match) {
    const monthIndex = ["jan","feb","mar","apr","may","jun","jul","aug","sep","oct","nov","dec"].indexOf(match[2].slice(0, 3).toLowerCase());
    let year = Number(match[3]);
    if (year < 100) year += year < 70 ? 2000 : 1900;
    if (monthIndex >= 0) return `${year}-${String(monthIndex + 1).padStart(2, "0")}-${String(Number(match[1])).padStart(2, "0")}`;
  }
  match = raw.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})$/);
  if (match) {
    let year = Number(match[3]);
    if (year < 100) year += year < 70 ? 2000 : 1900;
    const day = Number(match[1]);
    const month = Number(match[2]);
    const date = new Date(Date.UTC(year, month - 1, day));
    if (date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day) return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  }
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) return "";
  return `${parsed.getFullYear()}-${String(parsed.getMonth() + 1).padStart(2, "0")}-${String(parsed.getDate()).padStart(2, "0")}`;
}

function inferImportedPaymentMode(modeText, description) {
  const text = `${modeText || ""} ${description || ""}`.toLowerCase();
  if (/upi|gpay|google pay|phonepe|paytm/.test(text)) return "upi";
  if (/neft|rtgs|imps|bank transfer|nach|ecs/.test(text)) return "bank_transfer";
  if (/cheque|\bchq\b/.test(text)) return "cheque";
  if (/cash/.test(text)) return "cash";
  return "other";
}

export const previewExpensePaymentImport = async (req, res) => {
  try {
    if (!req.user?._id) return res.status(401).json({ success: false, message: "Authentication required." });
    if (!req.file?.buffer) return res.status(400).json({ success: false, message: "Choose an Excel or CSV statement file first." });

    const workbook = XLSX.read(req.file.buffer, { type: "buffer", cellDates: true });
    if (!workbook.SheetNames.length) return res.status(400).json({ success: false, message: "The uploaded file does not contain a worksheet." });
    const sheet = workbook.Sheets[workbook.SheetNames[0]];
    const matrix = XLSX.utils.sheet_to_json(sheet, { header: 1, raw: true, defval: null, blankrows: false });
    let headerIndex = -1;
    let columns = null;

    for (let index = 0; index < Math.min(matrix.length, 20); index += 1) {
      const headers = matrix[index] || [];
      const date = findPaymentImportColumn(headers, ["Date", "Transaction Date", "Txn Date", "Tran Date", "Value Date", "Trans Date"]);
      const amount = findPaymentImportColumn(headers, ["Amount", "Transaction Amount", "Txn Amount", "Withdrawal Amount", "Deposit Amount"]);
      const debit = findPaymentImportColumn(headers, ["Debit", "Dr", "Withdrawal", "Withdrawals", "Withdrawal Amt", "Withdrawal Amount", "Paid Out", "Debit Amount"]);
      const credit = findPaymentImportColumn(headers, ["Credit", "Cr", "Deposit", "Deposits", "Deposit Amt", "Deposit Amount", "Paid In", "Credit Amount"]);
      const description = findPaymentImportColumn(headers, ["Description", "Narration", "Narration / Particulars", "Particulars", "Transaction Details", "Remarks", "Details"]);
      if (date >= 0 && (amount >= 0 || debit >= 0 || credit >= 0) && (description >= 0 || debit >= 0 || credit >= 0)) {
        headerIndex = index;
        columns = {
          date,
          time: findPaymentImportColumn(headers, ["Time", "Transaction Time", "Txn Time"]),
          description,
          mode: findPaymentImportColumn(headers, ["Mode", "Type", "Channel", "Transaction Type", "Payment Mode"]),
          reference: findPaymentImportColumn(headers, ["UTR", "UTR No", "RRN", "Reference", "Reference No", "Transaction Reference", "Transaction ID", "Txn ID", "UPI Ref", "UPI Transaction ID"]),
          payee: findPaymentImportColumn(headers, ["Payee", "Beneficiary", "Counterparty", "Party Name", "Recipient", "Paid To"]),
          amount,
          debit,
          credit,
          direction: findPaymentImportColumn(headers, ["Dr Cr", "Debit Credit", "Direction", "Transaction Direction"]),
        };
        break;
      }
    }

    if (!columns) {
      return res.status(400).json({
        success: false,
        message: "Statement columns were not recognised. Include Date plus Amount or Debit/Credit, and preferably Narration/Description and UTR/Reference.",
      });
    }

    const transactions = [];
    for (let rowIndex = headerIndex + 1; rowIndex < matrix.length && transactions.length < 1500; rowIndex += 1) {
      const row = matrix[rowIndex] || [];
      if (!row.some((value) => value !== null && value !== undefined && String(value).trim() !== "")) continue;
      const date = parsePaymentImportDate(row[columns.date]);
      const description = String(columns.description >= 0 ? row[columns.description] ?? "" : "").trim().slice(0, 1000);
      const modeText = String(columns.mode >= 0 ? row[columns.mode] ?? "" : "").trim();
      const rawDirection = String(columns.direction >= 0 ? row[columns.direction] ?? "" : "").trim().toLowerCase();
      const debitValue = columns.debit >= 0 ? parsePaymentImportMoney(row[columns.debit]) : 0;
      const creditValue = columns.credit >= 0 ? parsePaymentImportMoney(row[columns.credit]) : 0;
      let amount = 0;
      let direction = "unknown";
      if (debitValue > 0) { amount = debitValue; direction = "debit"; }
      else if (creditValue > 0) { amount = creditValue; direction = "credit"; }
      else if (columns.amount >= 0) amount = Math.abs(parsePaymentImportMoney(row[columns.amount]));

      if (direction === "unknown") {
        if (/debit|withdrawal|\bdr\b|paid out/.test(rawDirection) || /upi\s*pay|paid to|debit|dr\b/i.test(`${rawDirection} ${modeText} ${description}`)) direction = "debit";
        else if (/credit|deposit|\bcr\b|paid in/.test(rawDirection) || /upi\s*received|received from|credit|cr\b/i.test(`${rawDirection} ${modeText} ${description}`)) direction = "credit";
      }
      const voucherType = modeText.toLowerCase();
      let kind = "bank_transaction";
      if (/opening balance|closing balance|brought forward|carried forward|subtotal|grand total/i.test(description)) kind = "balance";
      else if (/^receipt$/.test(voucherType)) { kind = "receipt"; if (direction === "unknown") direction = "credit"; }
      else if (/^sales$|^purchase$|credit note|debit note/.test(voucherType)) kind = "ledger_entry";
      if (!date || amount <= 0 || kind === "balance") continue;

      const rawTimeValue = columns.time >= 0 ? row[columns.time] : "";
      const timeValue = String(rawTimeValue ?? "").trim();
      const timeMatch = timeValue.match(/(?:^|\s)([01]?\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?/);
      let time = timeMatch ? `${String(Number(timeMatch[1])).padStart(2, "0")}:${timeMatch[2]}:${timeMatch[3] || "00"}` : "";
      if (!time && typeof rawTimeValue === "number" && Number.isFinite(rawTimeValue)) {
        const totalSeconds = Math.round((rawTimeValue % 1) * 86400) % 86400;
        const hours = Math.floor(totalSeconds / 3600);
        const minutes = Math.floor((totalSeconds % 3600) / 60);
        const seconds = totalSeconds % 60;
        time = `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
      }
      transactions.push({
        id: `excel-${rowIndex + 1}`,
        sourceRow: rowIndex + 1,
        date,
        time,
        description,
        payeeName: String(columns.payee >= 0 ? row[columns.payee] ?? "" : "").trim().slice(0, 150),
        paymentMode: inferImportedPaymentMode(modeText, description),
        reference: String(columns.reference >= 0 ? row[columns.reference] ?? "" : "").trim().slice(0, 150),
        amount,
        direction,
        kind,
        voucherType: modeText.slice(0, 40),
        confidence: 95,
        sourceLine: description,
      });
    }

    if (!transactions.length) {
      return res.status(400).json({ success: false, message: "No transaction rows with a valid date and amount were found in this file." });
    }

    return res.status(200).json({ success: true, transactions, engine: "Excel / CSV Reader", documentType: "bank_statement" });
  } catch (error) {
    console.error("EXPENSE PAYMENT IMPORT PREVIEW ERROR:", error?.stack || error?.message || error);
    return res.status(400).json({ success: false, message: error?.message || "Unable to read the uploaded statement file." });
  }
};


/* =========================================================
   FILTERED EXPENSE REPORT EXPORT (EXCEL)
========================================================= */

function getExpenseReportFilter(req) {
  const filter = { isDeleted: false };
  if (!canSeeAllExpenses(req)) filter.createdBy = req.user._id;

  const from = parseDate(req.query.from);
  const to = parseDate(req.query.to);
  if (from || to) {
    filter.date = {};
    if (from) filter.date.$gte = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate()));
    if (to) {
      const end = new Date(Date.UTC(to.getUTCFullYear(), to.getUTCMonth(), to.getUTCDate() + 1));
      filter.date.$lt = end;
    }
  }

  const payee = cleanString(req.query.payee, 150);
  const nature = cleanString(req.query.nature, 150);
  const status = cleanString(req.query.status, 30);
  if (payee) filter.payeeName = { $regex: `^${escapeRegex(payee)}$`, $options: "i" };
  if (nature) filter.natureOfExpense = { $regex: `^${escapeRegex(nature)}$`, $options: "i" };
  if (["pending", "approved", "rejected"].includes(status)) filter.status = status;
  return filter;
}

function reportDateKey(value) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-${String(date.getUTCDate()).padStart(2, "0")}`;
}

export const exportExpenseReportExcel = async (req, res) => {
  try {
    if (!req.user?._id) {
      return res.status(401).json({ success: false, message: "Authentication required." });
    }

    const expenses = await Expense.find(getExpenseReportFilter(req))
      .populate("createdBy", "name email")
      .sort({ date: 1, payeeName: 1, createdAt: 1 })
      .lean();

    const detailRows = expenses.map((item) => ({
      Date: reportDateKey(item.date),
      Payee: item.payeeName || "",
      Nature: item.natureOfExpense || "",
      Amount: Number(item.amount || 0),
      "Bill No": item.billNo || "",
      "UPI / GPay No": item.gpayNo || "",
      Description: item.description || "",
      "Approval Status": item.status || "pending",
      "Payment Status": item.paymentStatus || "pending",
      "Paid Amount": Number(item.paidAmount || 0),
      "Due Amount": Math.max(0, Number(item.amount || 0) - Number(item.paidAmount || 0)),
      "Entered By": item.createdBy?.name || item.createdBy?.email || "",
    }));

    const dateTotals = new Map();
    const payeeTotals = new Map();
    for (const item of expenses) {
      const date = reportDateKey(item.date);
      const payee = cleanString(item.payeeName, 150) || "Unknown";
      const amount = Number(item.amount || 0);
      const dateEntry = dateTotals.get(date) || { Date: date, Vouchers: 0, Amount: 0 };
      dateEntry.Vouchers += 1;
      dateEntry.Amount += amount;
      dateTotals.set(date, dateEntry);
      const payeeEntry = payeeTotals.get(payee) || { Payee: payee, Vouchers: 0, Amount: 0 };
      payeeEntry.Vouchers += 1;
      payeeEntry.Amount += amount;
      payeeTotals.set(payee, payeeEntry);
    }

    const workbook = XLSX.utils.book_new();
    const detailsSheet = XLSX.utils.json_to_sheet(detailRows.length ? detailRows : [{ Message: "No expenses found for the selected filters." }]);
    detailsSheet["!cols"] = [
      { wch: 13 }, { wch: 24 }, { wch: 26 }, { wch: 14 }, { wch: 18 },
      { wch: 22 }, { wch: 34 }, { wch: 16 }, { wch: 16 }, { wch: 16 },
      { wch: 16 }, { wch: 24 },
    ];
    XLSX.utils.book_append_sheet(workbook, detailsSheet, "Expense Details");

    const dateSheet = XLSX.utils.json_to_sheet([...dateTotals.values()].sort((a, b) => a.Date.localeCompare(b.Date)));
    dateSheet["!cols"] = [{ wch: 16 }, { wch: 14 }, { wch: 18 }];
    XLSX.utils.book_append_sheet(workbook, dateSheet, "Date Wise Summary");

    const payeeSheet = XLSX.utils.json_to_sheet([...payeeTotals.values()].sort((a, b) => a.Payee.localeCompare(b.Payee)));
    payeeSheet["!cols"] = [{ wch: 28 }, { wch: 14 }, { wch: 18 }];
    XLSX.utils.book_append_sheet(workbook, payeeSheet, "Payee Wise Summary");

    const buffer = XLSX.write(workbook, { bookType: "xlsx", type: "buffer" });
    const fromName = cleanString(req.query.from, 10).replace(/[^0-9-]/g, "") || "all";
    const toName = cleanString(req.query.to, 10).replace(/[^0-9-]/g, "") || "all";
    const filename = `expense-report_${fromName}_to_${toName}.xlsx`;
    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
    res.setHeader("Content-Length", buffer.length);
    return res.status(200).send(buffer);
  } catch (error) {
    console.error("EXPORT EXPENSE REPORT ERROR:", error?.stack || error?.message || error);
    return res.status(500).json({ success: false, message: "Unable to export expense report." });
  }
};
