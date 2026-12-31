import mongoose from "mongoose";
import Expense from "../models/Expense.js";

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

function canSeeAllExpenses(req) {
  // Seeing the Expense module does not automatically expose every employee's
  // vouchers. Only the separate viewAll permission grants the full register.
  return hasPermission(req, "expense.viewAll");
}

function canManageExpense(req, expense) {
  if (canSeeAllExpenses(req)) {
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
      amount,
      gpayNo,
      payeeName,
      billNo,
      description,
      forceSave,
    } = body;

    // Keep compatibility with clients that use expenseDate / expense_date.
    const parsedDate = parseDate(getExpenseDateFromBody(body));

    const expenseAmount =
      parseAmount(amount);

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

    /*
      Only pending expenses
      can be edited.
    */

    if (
      expense.status !==
      "pending"
    ) {
      return res.status(409).json({
        success: false,
        message:
          "Approved or rejected expenses cannot be edited.",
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
