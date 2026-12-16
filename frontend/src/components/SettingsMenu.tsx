import { ActionIcon, Menu, Tooltip } from "@mantine/core";
import { IconSettings } from "@tabler/icons-react";
import { useNavigate } from "react-router-dom";
import { useMe } from "../auth";
import { he } from "../he";
import classes from "./TopBar.module.css";

const ITEMS = [
  { key: "descriptors", label: he.settings.descriptors },
  { key: "approval-rules", label: he.settings.approvalRules },
  { key: "shift-types", label: he.settings.shiftTypes },
  { key: "order-templates", label: he.settings.orderTemplates },
  { key: "users", label: he.settings.users },
  { key: "backups", label: he.settings.backups },
];

export function SettingsMenu() {
  const { data: me } = useMe();
  const navigate = useNavigate();
  if (!me?.is_admin) return null;
  return (
    <Menu position="bottom-end" withArrow>
      <Menu.Target>
        <Tooltip label={he.topbar.settings}>
          <ActionIcon variant="subtle" size="lg" aria-label={he.topbar.settings} className={classes.tool}>
            <IconSettings size={20} stroke={1.7} />
          </ActionIcon>
        </Tooltip>
      </Menu.Target>
      <Menu.Dropdown>
        <Menu.Label>{he.topbar.settings}</Menu.Label>
        {ITEMS.map((i) => (
          <Menu.Item key={i.key} onClick={() => navigate(`/settings/${i.key}`)}>
            {i.label}
          </Menu.Item>
        ))}
      </Menu.Dropdown>
    </Menu>
  );
}
