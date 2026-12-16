import { Navigate, Outlet, Route, Routes } from "react-router-dom";
import { RequireAuth } from "./auth";
import { AppLayout } from "./components/AppLayout";
import { MapPage } from "./pages/map/MapPage";
import { ReportsPage } from "./pages/reports/ReportsPage";
import { WallPage } from "./pages/wall/WallPage";
import { LogPage } from "./pages/log/LogPage";
import { PhonebookPage } from "./pages/phonebook/PhonebookPage";
import { BackupsPage } from "./pages/settings/BackupsPage";
import { LoginPage } from "./pages/LoginPage";
import { IncidentsPage } from "./pages/incidents/IncidentsPage";
import { DashboardPage } from "./pages/dashboard/DashboardPage";
import { AuditPage } from "./pages/audit/AuditPage";
import { HandoverPage } from "./pages/handover/HandoverPage";
import { WorksPage } from "./pages/works/WorksPage";
import { OrderEditPage } from "./pages/orders/OrderEditPage";
import { OrderPrintPage } from "./pages/orders/OrderPrintPage";
import { OrdersPage } from "./pages/orders/OrdersPage";
import { OrderTemplatePage } from "./pages/settings/OrderTemplatePage";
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
  IconMap2,
  IconChartBar,
  IconNotebook,
  IconAddressBook,
} from "@tabler/icons-react";

export const NAV = [
  { path: "/", icon: IconLayoutDashboard, label: he.nav.dashboard },
  { path: "/works", icon: IconTool, label: he.nav.works },
  { path: "/incidents", icon: IconAlertTriangle, label: he.nav.incidents },
  { path: "/orders", icon: IconFileText, label: he.nav.orders },
  { path: "/shifts", icon: IconCalendarWeek, label: he.nav.shifts },
  { path: "/log", icon: IconNotebook, label: he.nav.log },
  { path: "/handover", icon: IconArrowsExchange, label: he.nav.handover },
  { path: "/phonebook", icon: IconAddressBook, label: he.nav.phonebook },
  { path: "/descriptors", icon: IconDatabase, label: he.nav.descriptors },
  { path: "/map", icon: IconMap2, label: he.nav.map },
  { path: "/reports", icon: IconChartBar, label: he.nav.reports },
  { path: "/audit", icon: IconHistory, label: he.nav.audit },
] as const;

export function App() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route
        path="/orders/:id/print"
        element={
          <RequireAuth>
            <OrderPrintPage />
          </RequireAuth>
        }
      />
      <Route
        path="/wall"
        element={
          <RequireAuth>
            <WallPage />
          </RequireAuth>
        }
      />
      <Route
        element={
          <RequireAuth>
            <AppLayout />
          </RequireAuth>
        }
      >
        <Route path="/descriptors/:kind?" element={<DescriptorsPage />} />
        <Route path="/shifts" element={<ShiftsPage />} />
        <Route path="/works" element={<WorksPage />} />
        <Route path="/incidents" element={<IncidentsPage />} />
        <Route path="/handover" element={<HandoverPage />} />
        <Route path="/log" element={<LogPage />} />
        <Route path="/phonebook" element={<PhonebookPage />} />
        <Route path="/audit" element={<AuditPage />} />
        <Route path="/map" element={<MapPage />} />
        <Route path="/reports" element={<ReportsPage />} />
        <Route path="/" element={<DashboardPage />} />
        <Route path="/orders" element={<OrdersPage />} />
        <Route path="/orders/:id" element={<OrderEditPage />} />
        <Route path="/settings" element={<RequireAdmin><Outlet /></RequireAdmin>}>
          <Route path="descriptors" element={<Navigate to="/descriptors" replace />} />
          <Route path="approval-rules" element={<ApprovalRulesPage />} />
          <Route path="shift-types" element={<ShiftSettingsPage />} />
          <Route path="users" element={<UsersPage />} />
          <Route path="backups" element={<BackupsPage />} />
          <Route path="order-templates" element={<OrderTemplatePage />} />
        </Route>
        <Route path="/dashboard" element={<Navigate to="/" replace />} />
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  );
}
