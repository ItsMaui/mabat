import { AppShell, UnstyledButton } from "@mantine/core";
import { NavLink, Outlet, useLocation } from "react-router-dom";
import { NAV } from "../App";
import { useLockStatus } from "../hooks";
import { ErrorBoundary } from "./ErrorBoundary";
import { LockBanner } from "./LockBanner";
import { TopBar } from "./TopBar";
import classes from "./AppLayout.module.css";

export function AppLayout() {
  const { data: lock } = useLockStatus();
  const { pathname } = useLocation();
  return (
    <AppShell header={{ height: 104 }} padding={0}>
      <AppShell.Header className={classes.header} withBorder={false}>
        <div className={classes.top}>
          <TopBar />
        </div>
        <nav className={classes.nav}>
          {NAV.map((n) => (
            <UnstyledButton
              key={n.path}
              component={NavLink}
              to={n.path}
              end={n.path === "/"}
              className={classes.link}
            >
              <n.icon size={18} stroke={1.7} />
              {n.label}
              {n.path === "/handover" && lock?.pending.length ? (
                <span className={classes.dot} data-locked={lock.locked || undefined} />
              ) : null}
            </UnstyledButton>
          ))}
        </nav>
      </AppShell.Header>
      <AppShell.Main className={classes.main}>
        <div className={classes.page}>
          <LockBanner />
          <ErrorBoundary key={pathname}>
            <Outlet />
          </ErrorBoundary>
        </div>
      </AppShell.Main>
    </AppShell>
  );
}
