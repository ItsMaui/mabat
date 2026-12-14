import { Divider, Group, Image, Stack, Text, Title, Tooltip } from "@mantine/core";
import { he } from "../he";
import { CurrentShift } from "./CurrentShift";
import { LiveClock } from "./LiveClock";
import { SettingsMenu } from "./SettingsMenu";
import { UserMenu } from "./UserMenu";

const LOGOS = [
  { src: "/assets/logos/tikshuv-pzn.svg", alt: he.logos.tikshuvPzn },
  { src: "/assets/logos/matkap-north.svg", alt: he.logos.matkapNorth },
  { src: "/assets/logos/pzn.svg", alt: he.logos.pzn },
];

export function TopBar() {
  return (
    <Group h="100%" px="md" justify="space-between" wrap="nowrap" gap="lg">
      <Group gap="sm" wrap="nowrap">
        <Image src="/assets/logos/mabat.svg" alt={he.app.name} w={44} h={44} />
        <Stack gap={0}>
          <Title order={2} lh={1}>
            {he.app.name}
          </Title>
          <Text size="xs" c="dimmed">
            {he.app.tagline}
          </Text>
        </Stack>
        <Divider orientation="vertical" mx={4} />
        <Group gap={6} wrap="nowrap" visibleFrom="lg">
          {LOGOS.map((l) => (
            <Tooltip key={l.src} label={l.alt}>
              <Image src={l.src} alt={l.alt} w={36} h={36} />
            </Tooltip>
          ))}
        </Group>
      </Group>

      <Group gap="xl" wrap="nowrap" style={{ minWidth: 0 }}>
        <CurrentShift />
        <LiveClock />
      </Group>

      <Group gap="sm" wrap="nowrap">
        <SettingsMenu />
        <UserMenu />
      </Group>
    </Group>
  );
}
