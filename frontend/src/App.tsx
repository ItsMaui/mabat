import { Navigate, Outlet, Route, Routes } from "react-router-dom";
import { RequireAuth } from "./auth";
import { AppLayout } from "./components/AppLayout";
import { LoginPage } from "./pages/LoginPage";
import { IncidentsPage } from "./pages/incidents/IncidentsPage";
import { DashboardPage } from "./pages/dashboard/DashboardPage";
import { AuditPage } from "./pages/audit/AuditPage";
import { HandoverPage } from "./pages/handover/HandoverPage";
import { WorksPage } from "./pages/works/WorksPage";
import { PlaceholderPage } from "./pages/PlaceholderPage";
import { NotFoundPage } from "./pages/NotFoundPage";
import { DescriptorsPage } from "./pages/descriptors/DescriptorsPage";
import { ShiftsPage } from "./pages/shifts/ShiftsPage";
import { ApprovalRulesPage, RequireAdmin, ShiftSettingsPage, UsersPage } from "./pages/settings/SettingsPages";
import { he } from "./he";
import {
  IconAlertTriangle,
  IconArrowsExchange,
  IconCalendarWeek,
  IconDatabase,
  IconFileText,
  IconHistory,
  IconLayoutDashboard,
  IconTool,
} from "@tabler/icons-react";

export const NAV = [
  { path: "/", icon: IconLayoutDashboard, label: he.nav.dashboard },
  { path: "/works", icon: IconTool, label: he.nav.works },
  { path: "/incidents", icon: IconAlertTriangle, label: he.nav.incidents },
  { path: "/orders", icon: IconFileText, label: he.nav.orders },
  { path: "/shifts", icon: IconCalendarWeek, label: he.nav.shifts },
  { path: "/handover", icon: IconArrowsExchange, label: he.nav.handover },
  { path: "/descriptors", icon: IconDatabase, label: he.nav.descriptors },
  { path: "/audit", icon: IconHistory, label: he.nav.audit },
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
        {NAV.filter((n) => n.path !== "/descriptors" && n.path !== "/shifts" && n.path !== "/works" && n.path !== "/incidents" && n.path !== "/handover" && n.path !== "/audit" && n.path !== "/").map((n) => (
          <Route key={n.path} path={n.path} element={<PlaceholderPage title={n.label} />} />
        ))}
        <Route path="/descriptors/:kind?" element={<DescriptorsPage />} />
        <Route path="/shifts" element={<ShiftsPage />} />
        <Route path="/works" element={<WorksPage />} />
        <Route path="/incidents" element={<IncidentsPage />} />
        <Route path="/handover" element={<HandoverPage />} />
        <Route path="/audit" element={<AuditPage />} />
        <Route path="/" element={<DashboardPage />} />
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
