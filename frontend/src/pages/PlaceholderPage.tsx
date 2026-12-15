import { Stack, Text, ThemeIcon, Title } from "@mantine/core";
import { IconHammer } from "@tabler/icons-react";
import { he } from "../he";

export function PlaceholderPage({ title }: { title: string }) {
  return (
    <Stack gap="md">
      <Title order={2} fz={24}>
        {title}
      </Title>
      <Stack
        align="center"
        gap="xs"
        py={64}
        style={{
          background: "var(--mb-surface)",
          border: "1px dashed var(--mb-line-2)",
          borderRadius: 12,
        }}
      >
        <ThemeIcon variant="light" size={48} radius="xl">
          <IconHammer size={24} stroke={1.6} />
        </ThemeIcon>
        <Text c="dimmed">{he.common.comingSoon}</Text>
      </Stack>
    </Stack>
  );
}
