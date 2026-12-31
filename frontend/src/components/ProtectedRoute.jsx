import React from "react";
import { Navigate, Outlet, useLocation } from "react-router-dom";
import { getAccessibleLandingPath, hasAnyPermission } from "../lib/permissions.js";

export default function ProtectedRoute({ allowedRoles, permission }) {
  const location = useLocation();
  const token = localStorage.getItem("token");
  const userData = localStorage.getItem("user") || localStorage.getItem("currentUser");

  if (!token || !userData) {
    return <Navigate to="/login" replace />;
  }

  let user = {};
  try {
    user = JSON.parse(userData) || {};
  } catch {
    localStorage.removeItem("token");
    localStorage.removeItem("user");
    localStorage.removeItem("currentUser");
    return <Navigate to="/login" replace />;
  }

  if (location.pathname !== "/company-selection") {
    let activeCompany = null;
    try { activeCompany = JSON.parse(localStorage.getItem("oms_active_company") || "null"); } catch { activeCompany = null; }
    const activeFY = localStorage.getItem("oms_active_financial_year");
    if (!activeCompany?._id || !activeFY) {
      return <Navigate to="/company-selection" replace state={{ from: location.pathname }} />;
    }
  }

  if (allowedRoles?.length && !allowedRoles.includes(user.role)) {
    const landing = getAccessibleLandingPath(user);
    return landing && landing !== location.pathname
      ? <Navigate to={landing} replace />
      : <AccessDenied />;
  }

  if (permission && !hasAnyPermission(user, permission)) {
    const landing = getAccessibleLandingPath(user);
    if (landing && landing !== location.pathname) {
      return <Navigate to={landing} replace />;
    }
    return <AccessDenied />;
  }

  return <Outlet />;
}

function AccessDenied() {
  return (
    <div style={{ minHeight: "55vh", display: "grid", placeItems: "center", padding: 24, fontFamily: "Arial, sans-serif" }}>
      <div style={{ maxWidth: 480, padding: 28, border: "1px solid #e4e7ec", borderRadius: 14, background: "#fff", textAlign: "center" }}>
        <h2 style={{ marginTop: 0 }}>Access not granted</h2>
        <p style={{ color: "#667085", lineHeight: 1.6 }}>This screen is not included in your account permissions. Please contact your administrator.</p>
        <button type="button" onClick={() => window.history.back()} style={{ padding: "10px 16px", borderRadius: 8, border: "1px solid #d0d5dd", background: "#fff", cursor: "pointer" }}>Go Back</button>
      </div>
    </div>
  );
}
