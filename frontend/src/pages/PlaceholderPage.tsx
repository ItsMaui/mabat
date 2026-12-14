import { Paper, Text, Title } from "@mantine/core";
import { he } from "../he";

export function PlaceholderPage({ title }: { title: string }) {
  return (
    <Paper p="xl" withBorder>
      <Title order={3} mb="xs">
        {title}
      </Title>
      <Text c="dimmed">{he.common.comingSoon}</Text>
    </Paper>
  );
}
