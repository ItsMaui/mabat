import { Navigate, Outlet, Route, Routes } from "react-router-dom";
import { RequireAuth } from "./auth";
import { AppLayout } from "./components/AppLayout";
import { LoginPage } from "./pages/LoginPage";
import { PlaceholderPage } from "./pages/PlaceholderPage";
import { NotFoundPage } from "./pages/NotFoundPage";
import { DescriptorsPage } from "./pages/descriptors/DescriptorsPage";
import { ShiftsPage } from "./pages/shifts/ShiftsPage";
import { ApprovalRulesPage, RequireAdmin, ShiftSettingsPage, UsersPage } from "./pages/settings/SettingsPages";
import { he } from "./he";

export const NAV = [
  { path: "/", label: he.nav.dashboard },
  { path: "/works", label: he.nav.works },
  { path: "/incidents", label: he.nav.incidents },
  { path: "/orders", label: he.nav.orders },
  { path: "/shifts", label: he.nav.shifts },
  { path: "/handover", label: he.nav.handover },
  { path: "/descriptors", label: he.nav.descriptors },
  { path: "/audit", label: he.nav.audit },
] as const;

export function App() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route
        element={
          <RequireAuth>
            <AppLayout />
          </RequireAuth>
        }
      >
        {NAV.filter((n) => n.path !== "/descriptors" && n.path !== "/shifts").map((n) => (
          <Route key={n.path} path={n.path} element={<PlaceholderPage title={n.label} />} />
        ))}
        <Route path="/descriptors/:kind?" element={<DescriptorsPage />} />
        <Route path="/shifts" element={<ShiftsPage />} />
        <Route path="/settings" element={<RequireAdmin><Outlet /></RequireAdmin>}>
          <Route path="descriptors" element={<Navigate to="/descriptors" replace />} />
          <Route path="approval-rules" element={<ApprovalRulesPage />} />
          <Route path="shift-types" element={<ShiftSettingsPage />} />
          <Route path="users" element={<UsersPage />} />
          <Route path="order-templates" element={<PlaceholderPage title={he.settings.orderTemplates} />} />
        </Route>
        <Route path="/dashboard" element={<Navigate to="/" replace />} />
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  );
}
