import { useQuery } from "@tanstack/react-query";
import { Badge, Group, Stack, Text } from "@mantine/core";
import { api, type CurrentShifts } from "../api";
import { fmtTime } from "../format";
import { he } from "../he";

export function CurrentShift() {
  const { data } = useQuery({
    queryKey: ["shifts", "current"],
    queryFn: () => api<CurrentShifts>("/shifts/current"),
    refetchInterval: 60_000,
  });
  const shifts = data?.current ?? [];

  return (
    <Stack gap={2}>
      <Text size="xs" c="dimmed">
        {he.topbar.currentShift}
      </Text>
      {shifts.length === 0 && <Text size="sm">{he.topbar.noShift}</Text>}
      {/* Several shifts may be active at once (overlapping scheme, e.g. 12-8-8) */}
      {shifts.map((s) => (
        <Group key={s.id} gap={6} wrap="nowrap">
          <Badge variant="light" size="md">
            {s.type_name}
          </Badge>
          <Text size="xs" c="dimmed" className="tabular">
            {fmtTime(s.starts_at)}–{fmtTime(s.ends_at)}
          </Text>
          <Text size="sm" fw={500} truncate>
            {s.operators.length ? s.operators.map((o) => o.full_name).join(" · ") : he.topbar.noOperators}
          </Text>
        </Group>
      ))}
    </Stack>
  );
}
