import { useState } from "react";
import { Alert, Button, Group, Menu, Modal, Paper, Radio, Stack, Text, Tooltip, UnstyledButton } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { IconAlertTriangle, IconCheck, IconChevronDown, IconInfoCircle } from "@tabler/icons-react";
import {
  api,
  post,
  type Board,
  type Adjustment,
  type DayConflict,
  type DaySchemePlan,
  type DaySchemeResult,
  type Resolution,
  type ShiftScheme,
} from "../../api";
import { OperatorAvatar } from "../../components/OperatorAvatar";
import { describeError } from "../../errors";
import { fmtDay, fmtDayWeekday, fmtTime, localParts } from "../../format";
import { he } from "../../he";
import { useCan } from "../../auth";
import { useList } from "../../hooks";
import classes from "./ShiftsPage.module.css";

/**
 * Per-day shift scheme (e.g. Monday 8-8-8, Tuesday 12-12). Choosing a scheme first asks the server
 * for a plan; if it removes assignments or overlaps an adjacent day's shifts, a dialog asks what to
 * do with each overlapping shift. Cancelling changes nothing.
 */
const adjustedText = (a: Adjustment) =>
  he.shifts.adjusted(a.type_name, fmtDayWeekday(a.day), fmtTime(a.old_start), fmtTime(a.new_start));

export function DaySchemeMenu({ board, day }: { board: Board; day: string }) {
  const qc = useQueryClient();
  const can = useCan();
  const { data: schemes } = useList<ShiftScheme>("/shift-schemes");
  const [pending, setPending] = useState<{ scheme: ShiftScheme; plan: DaySchemePlan } | null>(null);
  const [choices, setChoices] = useState<Record<string, Resolution>>({});

  const dayShifts = board.shifts.filter((s) => s.day === day);
  const schemeOf = new Map(board.columns.map((c) => [c.shift_type_id, c.scheme_name]));
  const current = [...new Set(dayShifts.map((s) => schemeOf.get(s.shift_type_id)))].join(" + ");
  const started =
    dayShifts.some((s) => new Date(s.starts_at).getTime() <= Date.now()) ||
    (!dayShifts.length && day < localParts(new Date()).date);

  const fail = (e: unknown) =>
    notifications.show({ color: "red", autoClose: 8000, message: describeError(e).message });

  const apply = useMutation({
    mutationFn: (v: { scheme: ShiftScheme; resolutions: Record<string, Resolution> }) =>
      api<DaySchemeResult>("/shifts/day-scheme", {
        method: "PUT",
        body: JSON.stringify({ day, scheme_id: v.scheme.id, resolutions: v.resolutions }),
      }),
    onSuccess: (r) => {
      setPending(null);
      qc.invalidateQueries({ queryKey: ["shifts"] });
      notifications.show({ color: "teal", message: he.shifts.schemeChanged(r.created) });
      if (r.moved_operators)
        notifications.show({ color: "blue", message: he.shifts.operatorsMoved(r.moved_operators) });
    },
    onError: fail,
  });

  const preview = useMutation({
    mutationFn: (scheme: ShiftScheme) =>
      post<DaySchemePlan>("/shifts/day-scheme/preview", { day, scheme_id: scheme.id }),
    onSuccess: (plan, scheme) => {
      if (!plan.conflicts.length && !plan.removed_assignments) {
        apply.mutate({ scheme, resolutions: {} });
        for (const a of plan.adjusted) notifications.show({ color: "blue", autoClose: 8000, message: adjustedText(a) });
        return;
      }
      // a shift that can no longer change can only be kept: preselect that
      setChoices(Object.fromEntries(plan.conflicts.filter((c) => !c.can_replace).map((c) => [c.shift_id, "keep"])));
      setPending({ scheme, plan });
    },
    onError: fail,
  });

  const plan = pending?.plan;
  const allChosen = !!plan && plan.conflicts.every((c) => choices[c.shift_id]);

  // a viewer sees the day's scheme, without the menu that changes it (spec 4.9)
  if (!can.edit) return <span className={classes.schemeStatic}>{current || he.shifts.noScheme}</span>;

  return (
    <>
      <Menu position="bottom" withinPortal disabled={started}>
        <Menu.Target>
          <Tooltip label={started ? he.shifts.dayStarted : he.shifts.changeScheme} openDelay={400}>
            <UnstyledButton
              className={classes.schemeBtn}
              data-disabled={started || undefined}
              aria-label={he.shifts.dayScheme}
            >
              <Text size="xs" inherit span>
                {current || he.shifts.noScheme}
              </Text>
              {!started && <IconChevronDown size={12} />}
            </UnstyledButton>
          </Tooltip>
        </Menu.Target>
        <Menu.Dropdown>
          <Menu.Label>{he.shifts.dayScheme}</Menu.Label>
          {schemes
            ?.filter((s) => s.is_active)
            .map((s) => (
              <Menu.Item
                key={s.id}
                onClick={() => preview.mutate(s)}
                rightSection={current === s.name ? <IconCheck size={14} /> : null}
              >
                {s.name}
              </Menu.Item>
            ))}
        </Menu.Dropdown>
      </Menu>

      <Modal
        opened={!!pending}
        onClose={() => setPending(null)}
        title={`${he.shifts.setSchemeTitle(`${fmtDayWeekday(day)} ${fmtDay(day)}`)}: ${pending?.scheme.name ?? ""}`}
        size="lg"
        centered
      >
        {plan && (
          <Stack>
            <Stack gap={2}>
              <Text size="sm">{he.shifts.planCreate(plan.to_create.join(", "))}</Text>
              {plan.skipped_covered.length > 0 && (
                <Text size="sm" c="dimmed">
                  {he.shifts.planCovered(plan.skipped_covered.join(", "))}
                </Text>
              )}
              {plan.adjusted.map((a) => (
                <Text key={a.type_name + a.day} size="sm" c="blue.8">
                  {adjustedText(a)}
                </Text>
              ))}
              {plan.auto_removed > 0 && (
                <Text size="sm" c="dimmed">
                  {he.shifts.planAutoRemoved(plan.auto_removed)}
                </Text>
              )}
            </Stack>
            {plan.removed_assignments > 0 && (
              <Alert color="orange" icon={<IconAlertTriangle size={18} />} p="xs">
                {he.shifts.setSchemeWarn(plan.removed_assignments)}
              </Alert>
            )}
            {plan.conflicts.length > 0 && (
              <Stack gap="xs">
                <Text fw={700} size="sm">
                  {he.shifts.conflictsTitle}
                </Text>
                {plan.conflicts.map((c) => (
                  <ConflictCard
                    key={c.shift_id}
                    conflict={c}
                    value={choices[c.shift_id] ?? null}
                    onChange={(v) => setChoices((x) => ({ ...x, [c.shift_id]: v }))}
                  />
                ))}
              </Stack>
            )}
            <Group justify="space-between">
              {!allChosen ? (
                <Group gap={4} c="dimmed">
                  <IconInfoCircle size={16} />
                  <Text size="xs">{he.shifts.chooseAll}</Text>
                </Group>
              ) : (
                <span />
              )}
              <Group>
                <Button variant="default" onClick={() => setPending(null)}>
                  {he.common.cancel}
                </Button>
                <Button
                  color="orange"
                  disabled={!allChosen}
                  loading={apply.isPending}
                  onClick={() => pending && apply.mutate({ scheme: pending.scheme, resolutions: choices })}
                >
                  {he.shifts.setSchemeConfirm}
                </Button>
              </Group>
            </Group>
          </Stack>
        )}
      </Modal>
    </>
  );
}

function ConflictCard({
  conflict: c,
  value,
  onChange,
}: {
  conflict: DayConflict;
  value: Resolution | null;
  onChange: (v: Resolution) => void;
}) {
  const names = c.new_type_names.join(", ");
  return (
    <Paper withBorder p="sm">
      <Group justify="space-between" mb={6} wrap="nowrap">
        <Text size="sm" fw={600}>
          {c.type_name} · {fmtDayWeekday(c.day)} {fmtDay(c.day)} ·{" "}
          <span className="tabular">
            {fmtTime(c.starts_at)}–{fmtTime(c.ends_at)}
          </span>
        </Text>
        <Text size="xs" c="dimmed">
          {he.shifts.conflictWith(names)}
        </Text>
      </Group>
      <Group gap="xs" mb="xs">
        {c.operators.length === 0 ? (
          <Text size="xs" c="dimmed">
            {he.shifts.noOperators}
          </Text>
        ) : (
          c.operators.map((o) => (
            <Group key={o.id} gap={4} wrap="nowrap">
              <OperatorAvatar person={o} size={20} />
              <Text size="sm">{o.full_name}</Text>
            </Group>
          ))
        )}
      </Group>
      <Radio.Group value={value} onChange={(v) => onChange(v as Resolution)}>
        <Stack gap={6}>
          <Radio value="keep" label={he.shifts.resKeep(names)} />
          <Radio value="replace" label={he.shifts.resReplace} disabled={!c.can_replace} />
          {c.operators.length > 0 && (
            <Radio value="move" label={he.shifts.resMove(names)} disabled={!c.can_replace} />
          )}
        </Stack>
      </Radio.Group>
      {!c.can_replace && (
        <Text size="xs" c="dimmed" mt={4}>
          {he.shifts.resLocked}
        </Text>
      )}
    </Paper>
  );
}
