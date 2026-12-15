import { Alert, Button, ColorSwatch, Group, Modal, MultiSelect, Stack, Text } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { IconAlertTriangle } from "@tabler/icons-react";
import { useState } from "react";
import { api, type Board, type BoardColumn, type BoardShift, type Person } from "../../api";
import { describeError } from "../../errors";
import { fmtDay, fmtDayWeekday, fmtTime } from "../../format";
import { he } from "../../he";
import { useList } from "../../hooks";

const overlaps = (aS: string, aE: string, bS: string, bE: string) => aS < bE && aE > bS;

export function AssignModal({
  shift,
  column,
  board,
  onClose,
}: {
  shift: BoardShift;
  column: BoardColumn;
  board: Board;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const { data: people } = useList<Person>("/people");
  const [selected, setSelected] = useState<string[]>(shift.operators.map((o) => o.id));
  const [error, setError] = useState<string | null>(null);

  // Warnings computed from this week's data (the server re-checks overlaps on save)
  const s = new Date(shift.starts_at).toISOString();
  const e = new Date(shift.ends_at).toISOString();
  const warnings = (pid: string): string[] => {
    const out: string[] = [];
    for (const c of board.constraints)
      if (c.person_id === pid && overlaps(new Date(c.starts_at).toISOString(), new Date(c.ends_at).toISOString(), s, e))
        out.push(`${he.shifts.constraintWarning}${c.reason ? `: ${c.reason}` : ""}`);
    for (const other of board.shifts)
      if (
        other.id !== shift.id &&
        other.operators.some((o) => o.id === pid) &&
        overlaps(new Date(other.starts_at).toISOString(), new Date(other.ends_at).toISOString(), s, e)
      )
        out.push(he.shifts.overlapWarning);
    return out;
  };

  const options = (people ?? [])
    .filter((p) => p.category === "shift_operator" && (p.is_active || selected.includes(p.id)))
    .map((p) => ({ value: p.id, label: p.full_name }));
  const colorOf = new Map((people ?? []).map((p) => [p.id, p.color]));

  const done = () => {
    qc.invalidateQueries({ queryKey: ["shifts"] });
    onClose();
  };
  const save = useMutation({
    mutationFn: () =>
      api<BoardShift>(`/shifts/${shift.id}/assignments`, { method: "PUT", body: JSON.stringify({ person_ids: selected }) }),
    onSuccess: () => {
      notifications.show({ color: "teal", message: he.common.saved });
      done();
    },
    onError: (err) => setError(describeError(err).message),
  });
  const remove = useMutation({
    mutationFn: () => api<void>(`/shifts/${shift.id}`, { method: "DELETE" }),
    onSuccess: () => {
      notifications.show({ color: "teal", message: he.shifts.shiftDeleted });
      done();
    },
    onError: (err) => setError(describeError(err).message),
  });

  const selectedWarnings = selected.flatMap((pid) =>
    warnings(pid).map((w) => `${options.find((o) => o.value === pid)?.label}: ${w}`),
  );

  return (
    <Modal opened onClose={onClose} centered size="md" title={<Text fw={700}>{he.shifts.assignTitle}</Text>}>
      <Stack>
        <Text size="sm">
          {column.name} · {fmtDayWeekday(shift.day)} {fmtDay(shift.day)} ·{" "}
          <span className="tabular">
            {fmtTime(shift.starts_at)}–{fmtTime(shift.ends_at)}
          </span>
        </Text>
        <MultiSelect
          label={he.shifts.operators}
          data={options}
          value={selected}
          onChange={(v) => {
            setSelected(v);
            setError(null);
          }}
          searchable
          clearable
          comboboxProps={{ withinPortal: true }}
          renderOption={({ option }) => {
            const w = warnings(option.value);
            return (
              <Stack gap={0}>
                <Group gap={6} wrap="nowrap">
                  <ColorSwatch color={colorOf.get(option.value) ?? "transparent"} size={12} />
                  <Text size="sm">{option.label}</Text>
                </Group>
                {w.map((x) => (
                  <Text key={x} size="xs" c="orange.8">
                    ⚠ {x}
                  </Text>
                ))}
              </Stack>
            );
          }}
        />
        {selectedWarnings.length > 0 && (
          <Alert color="orange" icon={<IconAlertTriangle size={18} />} p="xs">
            {selectedWarnings.map((w) => (
              <Text key={w} size="sm">
                {w}
              </Text>
            ))}
          </Alert>
        )}
        {error && (
          <Alert color="red" p="xs">
            {error}
          </Alert>
        )}
        <Group justify="space-between">
          <Button onClick={() => save.mutate()} loading={save.isPending}>
            {he.common.save}
          </Button>
          {shift.operators.length === 0 && !shift.has_handover && (
            <Button variant="subtle" color="red" onClick={() => remove.mutate()} loading={remove.isPending}>
              {he.shifts.deleteShift}
            </Button>
          )}
        </Group>
      </Stack>
    </Modal>
  );
}
