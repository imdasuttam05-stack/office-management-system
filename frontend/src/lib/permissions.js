// Keep this fallback catalogue aligned with backend/config/permissions.js.
// The backend login response remains the source of truth for granted permissions.
const ALL_BUSINESS_PERMISSIONS = [
  "dashboard.view",
  "users.view", "users.create", "users.edit", "users.disable", "users.changeRole",
  "employees.view", "employees.create", "employees.edit", "employees.delete",
  "attendance.view", "attendance.create", "attendance.edit",
  "leave.view", "leave.create", "leave.approve",
  "payroll.view", "payroll.create", "payroll.edit", "payroll.generate",
  "expense.view", "expense.viewAll", "expense.create", "expense.edit", "expense.delete", "expense.approve", "expense.reject", "expense.payment",
  "purchase.view", "purchase.create", "purchase.edit", "purchase.delete",
  "sales.view", "sales.create", "sales.edit", "sales.delete",
  "stock.view", "stock.issue", "stock.receive", "stock.transfer", "stock.adjust",
  "accounts.view", "accounts.payment", "accounts.receipt", "accounts.journal", "accounts.debitNote", "accounts.creditNote",
  "manufacturing.view", "manufacturing.jobOrder", "manufacturing.production", "manufacturing.packing", "manufacturing.costing",
  "reports.view", "reports.export",
  "security.audit", "security.sessions",
];

export const ROLE_DEFAULT_PERMISSIONS = {
  Admin: ALL_BUSINESS_PERMISSIONS,
  Manager: [
    "dashboard.view", "users.view", "employees.view", "employees.create", "employees.edit",
    "attendance.view", "attendance.create", "attendance.edit", "leave.view", "leave.approve",
    "expense.view", "expense.viewAll", "expense.create", "expense.edit", "expense.approve", "expense.reject", "expense.payment",
    "purchase.view", "purchase.create", "purchase.edit", "sales.view", "sales.create", "sales.edit",
    "stock.view", "stock.issue", "stock.receive", "stock.transfer", "manufacturing.view",
    "manufacturing.jobOrder", "manufacturing.production", "manufacturing.packing", "manufacturing.costing",
    "accounts.view", "reports.view", "reports.export",
  ],
  HR: [
    "dashboard.view", "users.view", "employees.view", "employees.create", "employees.edit",
    "attendance.view", "attendance.create", "attendance.edit", "leave.view", "leave.create",
    "leave.approve", "payroll.view", "payroll.create", "payroll.edit", "payroll.generate", "reports.view", "reports.export",
  ],
  BM: [
    "dashboard.view", "users.view", "employees.view", "employees.create", "employees.edit",
    "attendance.view", "attendance.create", "leave.view", "leave.approve", "expense.view", "expense.create",
    "expense.approve", "expense.payment", "purchase.view", "purchase.create", "sales.view", "sales.create", "stock.view",
    "stock.issue", "stock.receive", "stock.transfer", "accounts.view", "reports.view",
  ],
  HO: [
    "dashboard.view", "users.view", "employees.view", "attendance.view", "leave.view", "payroll.view",
    "expense.view", "purchase.view", "sales.view", "stock.view", "accounts.view", "manufacturing.view",
    "reports.view", "reports.export",
  ],
  Accountant: [
    "dashboard.view", "accounts.view", "accounts.payment", "accounts.receipt", "accounts.journal",
    "accounts.debitNote", "accounts.creditNote", "expense.view", "expense.create", "expense.edit", "expense.payment",
    "reports.view", "reports.export",
  ],
  Sales: ["dashboard.view", "sales.view", "sales.create", "sales.edit", "accounts.view", "accounts.receipt", "reports.view"],
  Purchase: ["dashboard.view", "purchase.view", "purchase.create", "purchase.edit", "accounts.view", "reports.view"],
  Store: ["dashboard.view", "stock.view", "stock.issue", "stock.receive", "stock.transfer", "stock.adjust", "purchase.view", "sales.view", "reports.view"],
  Employee: ["dashboard.view", "employees.view", "attendance.view", "attendance.create", "leave.view", "leave.create", "expense.view", "expense.create"],
};

export function getEffectivePermissions(user) {
  if (user?.isMainAdmin) return ["*"];
  if (user?.permissionsCustomized === true) {
    return Array.isArray(user.permissions) ? user.permissions.filter(Boolean) : [];
  }
  if (Array.isArray(user?.permissions) && user.permissions.length) {
    return user.permissions.filter(Boolean);
  }
  return ROLE_DEFAULT_PERMISSIONS[user?.role] || [];
}

export function hasPermission(user, permission) {
  const granted = getEffectivePermissions(user);
  return granted.includes("*") || granted.includes(permission);
}

export function hasAnyPermission(user, required) {
  const keys = Array.isArray(required) ? required : [required];
  if (!keys.length) return true;
  return keys.some((key) => hasPermission(user, key));
}

export function getAccessibleLandingPath(user) {
  const paths = [
    { permission: "dashboard.view", path: "/dashboard" },
    { permission: ["expense.view", "expense.create"], path: "/expenses" },
    { permission: "employees.view", path: "/employees" },
    { permission: "attendance.view", path: "/attendance" },
    { permission: "leave.view", path: "/leave" },
    { permission: "payroll.view", path: "/payroll" },
    { permission: "purchase.view", path: "/raw-material-purchase" },
    { permission: "sales.view", path: "/sales" },
    { permission: "stock.view", path: "/inventory" },
    { permission: "manufacturing.view", path: "/manufacturing" },
    { permission: "accounts.view", path: "/accounts" },
    { permission: "reports.view", path: "/reports" },
    { permission: "users.view", path: "/users" },
  ];
  return paths.find((item) => hasAnyPermission(user, item.permission))?.path || "";
}
