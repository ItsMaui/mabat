import { Navigate, Route, Routes } from "react-router-dom";
import { RequireAuth } from "./auth";
import { AppLayout } from "./components/AppLayout";
import { LoginPage } from "./pages/LoginPage";
import { PlaceholderPage } from "./pages/PlaceholderPage";
import { NotFoundPage } from "./pages/NotFoundPage";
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
        {NAV.map((n) => (
          <Route key={n.path} path={n.path} element={<PlaceholderPage title={n.label} />} />
        ))}
        <Route path="/settings/:section" element={<PlaceholderPage title={he.topbar.settings} />} />
        <Route path="/dashboard" element={<Navigate to="/" replace />} />
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  );
}
