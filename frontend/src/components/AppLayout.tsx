import { AppShell, Box, Group, UnstyledButton } from "@mantine/core";
import { NavLink, Outlet } from "react-router-dom";
import { NAV } from "../App";
import { TopBar } from "./TopBar";
import classes from "./AppLayout.module.css";

export function AppLayout() {
  return (
    <AppShell header={{ height: 120 }} padding="md">
      <AppShell.Header>
        <Box h={76} className={classes.top}>
          <TopBar />
        </Box>
        <Group h={44} px="md" gap={4} className={classes.nav} wrap="nowrap">
          {NAV.map((n) => (
            <UnstyledButton
              key={n.path}
              component={NavLink}
              to={n.path}
              end={n.path === "/"}
              className={classes.link}
            >
              {n.label}
            </UnstyledButton>
          ))}
        </Group>
      </AppShell.Header>
      <AppShell.Main bg="gray.0">
        <Outlet />
      </AppShell.Main>
    </AppShell>
  );
}
