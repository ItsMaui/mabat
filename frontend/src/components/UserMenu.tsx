import { Avatar, Group, Menu, Text, UnstyledButton } from "@mantine/core";
import { IconKey, IconLogout, IconSwitchHorizontal } from "@tabler/icons-react";
import { useState } from "react";
import { ChangePasswordModal } from "./ChangePasswordModal";
import { useNavigate } from "react-router-dom";
import { useLogout, useMe } from "../auth";
import { he } from "../he";

export function initials(name: string) {
  return name
    .split(" ")
    .map((p) => p[0])
    .slice(0, 2)
    .join("");
}

export function UserMenu() {
  const { data: me } = useMe();
  const logout = useLogout();
  const navigate = useNavigate();
  const [pwOpen, setPwOpen] = useState(false);
  if (!me) return null;

  const out = (switching: boolean) =>
    logout.mutate(undefined, { onSuccess: () => navigate("/login", { replace: true, state: { switching } }) });

  return (
    <>
    <ChangePasswordModal opened={pwOpen} onClose={() => setPwOpen(false)} />
    <Menu position="bottom-end" withArrow>
      <Menu.Target>
        <UnstyledButton>
          <Group gap={8} wrap="nowrap">
            <Avatar src={me.person.photo_url} color="night.5" variant="filled" radius="xl" size={34}>
              {initials(me.person.full_name)}
            </Avatar>
            <div>
              <Text size="sm" fw={600} lh={1.2} c="var(--mb-bar-ink)">
                {me.person.full_name}
              </Text>
              <Text size="xs" c="var(--mb-bar-muted)">
                {me.person.rank}
                {me.is_admin && ` · ${he.topbar.admin}`}
              </Text>
            </div>
          </Group>
        </UnstyledButton>
      </Menu.Target>
      <Menu.Dropdown>
        <Menu.Item leftSection={<IconSwitchHorizontal size={16} />} onClick={() => out(true)}>
          {he.topbar.switchUser}
        </Menu.Item>
        <Menu.Item leftSection={<IconKey size={16} />} onClick={() => setPwOpen(true)}>
          {he.users.changePassword}
        </Menu.Item>
        <Menu.Divider />
        <Menu.Item color="red" leftSection={<IconLogout size={16} />} onClick={() => out(false)}>
          {he.topbar.logout}
        </Menu.Item>
      </Menu.Dropdown>
    </Menu>
    </>
  );
}
