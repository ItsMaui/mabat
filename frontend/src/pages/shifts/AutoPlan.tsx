import { useState } from "react";
import {
  ActionIcon,
  Alert,
  Button,
  Group,
  Modal,
  NumberInput,
  SegmentedControl,
  Stack,
  Text,
  Tooltip,
} from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { IconAdjustments, IconAlertTriangle, IconWand, IconX } from "@tabler/icons-react";
import {
  api,
  post,
  type Board,
  type Plan,
  type PlanMode,
  type PlannedShift,
  type ScheduleRules,
} from "../../api";
import { useMe } from "../../auth";
import { OperatorAvatar } from "../../components/OperatorAvatar";
import { describeError } from "../../errors";
import { he } from "../../he";
import classes from "./AutoPlan.module.css";

const RULE_KEYS: { key: keyof ScheduleRules; min: number; max: number }[] = [
  { key: "operators_per_shift", min: 1, max: 10 },
  { key: "min_rest_hours", min: 0, max: 48 },
  { key: "max_shifts_per_week", min: 1, max: 21 },
  { key: "max_nights_per_week", min: 0, max: 7 },
  { key: "max_hours_per_week", min: 8, max: 168 },
];

export const useScheduleRules = () =>
  useQuery({ queryKey: ["schedule-rules"], queryFn: () => api<ScheduleRules>("/schedule-rules") });

/** The board as the plan would leave it (operators replaced; constraint warnings kept for those who stay). */
export function boardWithPlan(board: Board, plan: Plan): Board {
  const byId = new Map(plan.shifts.map((p) => [p.shift_id, p]));
  return {
    ...board,
    shifts: board.shifts.map((s) => {
      const p = byId.get(s.id);
      if (!p) return s;
      const ids = new Set(p.operators.map((o) => o.id));
      const conflicts = s.constraint_conflicts.filter((c) => ids.has(c.person_id));
      return { ...s, operators: p.operators, constraint_conflicts: conflicts };
    }),
  };
}

export function planIndex(plan: Plan | null): Map<string, PlannedShift> | undefined {
  return plan ? new Map(plan.shifts.map((p) => [p.shift_id, p])) : undefined;
}

export function AutoPlanPanel({
  board,
  plan,
  onPlan,
  onClose,
}: {
  board: Board;
  plan: Plan | null;
  onPlan: (p: Plan | null) => void;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const { data: me } = useMe();
  const { data: rules } = useScheduleRules();
  const [mode, setMode] = useState<PlanMode>("fill");
  const [editing, setEditing] = useState(false);

  const compute = useMutation({
    mutationFn: () => post<Plan>("/shifts/auto/preview", { week_start: board.week_start, mode }),
    onSuccess: onPlan,
    onError: (e) => notifications.show({ color: "red", message: describeError(e).message }),
  });
  const apply = useMutation({
    mutationFn: (p: Plan) =>
      post<{ changed: number }>("/shifts/auto/apply", {
        week_start: p.week_start,
        assignments: p.shifts
          .filter((s) => s.changed && !s.locked)
          .map((s) => ({ shift_id: s.shift_id, person_ids: s.operators.map((o) => o.id) })),
      }),
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ["shifts"] });
      notifications.show({ color: "teal", message: he.schedule.applied(r.changed) });
      onPlan(null);
      onClose();
    },
    onError: (e) => notifications.show({ color: "red", autoClose: 8000, message: describeError(e).message }),
  });

  const changed = plan?.shifts.filter((s) => s.changed).length ?? 0;
  const unfilled = plan?.shifts.reduce((n, s) => n + s.unfilled, 0) ?? 0;
  const locked = plan?.shifts.filter((s) => s.locked).length ?? 0;
  const shown = plan?.load.filter((l) => l.shifts > 0) ?? [];
  const usedRules = plan?.rules ?? rules;

  return (
    <section className={classes.panel} aria-label={he.schedule.title}>
      <div className={classes.top}>
        <IconWand size={20} className={classes.icon} />
        <div className={classes.heading}>
          <h3 className={classes.title}>{he.schedule.title}</h3>
          <Text size="sm" c="dimmed">
            {he.schedule.intro}
          </Text>
        </div>
        <Tooltip label={he.schedule.close}>
          <ActionIcon
            variant="subtle"
            color="gray"
            onClick={() => {
              onPlan(null);
              onClose();
            }}
            aria-label={he.schedule.close}
          >
            <IconX size={18} />
          </ActionIcon>
        </Tooltip>
      </div>

      <div className={classes.controls}>
        <SegmentedControl
          value={mode}
          onChange={(v) => {
            setMode(v as PlanMode);
            onPlan(null);
          }}
          data={[
            { value: "fill", label: he.schedule.modeFill },
            { value: "replace", label: he.schedule.modeReplace },
          ]}
        />
        <Text size="sm" c="dimmed" className={classes.modeHint}>
          {mode === "fill" ? he.schedule.modeFillHint : he.schedule.modeReplaceHint}
        </Text>
        <Button
          leftSection={<IconWand size={16} />}
          onClick={() => compute.mutate()}
          loading={compute.isPending}
          className={classes.compute}
        >
          {plan ? he.schedule.recompute : he.schedule.compute}
        </Button>
      </div>

      {usedRules && (
        <div className={classes.rules}>
          <span className={classes.rulesLabel}>{he.schedule.rules}</span>
          {RULE_KEYS.map(({ key }) => (
            <span key={key} className={classes.rule}>
              {he.schedule.ruleShort[key](usedRules[key])}
            </span>
          ))}
          {me?.is_admin && (
            <Button
              variant="subtle"
              size="compact-sm"
              leftSection={<IconAdjustments size={15} />}
              onClick={() => setEditing(true)}
            >
              {he.schedule.editRules}
            </Button>
          )}
        </div>
      )}

      {plan && plan.status === "infeasible" && (
        <Alert color="red" variant="light" icon={<IconAlertTriangle size={18} />}>
          {he.schedule.infeasible}
        </Alert>
      )}

      {plan && plan.status !== "infeasible" && (
        <>
          <div className={classes.summary}>
            <span className={classes.stat} data-tone="change">
              {changed ? he.schedule.changedCount(changed) : he.schedule.noChanges}
            </span>
            {unfilled > 0 && (
              <Tooltip label={he.schedule.unfilledHint} multiline w={280}>
                <span className={classes.stat} data-tone="warn">
                  <IconAlertTriangle size={15} />
                  {he.schedule.unfilledCount(unfilled)}
                </span>
              </Tooltip>
            )}
            {locked > 0 && <span className={classes.stat}>{he.schedule.lockedCount(locked)}</span>}
          </div>

          {shown.length > 0 && (
            <div>
              <div className={classes.loadCaption}>
                {he.schedule.load}
                <Tooltip label={he.schedule.nightHint} multiline w={260}>
                  <span className={classes.loadHelp}>?</span>
                </Tooltip>
              </div>
              <ul className={classes.load}>
                {shown.map((l) => (
                  <li key={l.person.id} className={classes.loadItem}>
                    <OperatorAvatar person={l.person} size={22} />
                    <span className={classes.who}>{l.person.full_name}</span>
                    <span className={classes.figures}>
                      <Num v={l.shifts} label={he.shifts.shiftsCount} cap={plan.rules.max_shifts_per_week} />
                      <Num v={l.hours} label={he.schedule.hoursUnit} cap={plan.rules.max_hours_per_week} />
                      <Num v={l.nights} label={he.schedule.nights} cap={plan.rules.max_nights_per_week} />
                      <Num v={l.weekend} label={he.schedule.weekend} />
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <Group gap="sm">
            <Button
              color="teal"
              onClick={() => apply.mutate(plan)}
              loading={apply.isPending}
              disabled={!plan.shifts.some((s) => s.changed && !s.locked)}
            >
              {he.schedule.apply}
            </Button>
            <Button variant="default" onClick={() => onPlan(null)}>
              {he.schedule.discard}
            </Button>
          </Group>
        </>
      )}

      {editing && usedRules && <RulesModal rules={usedRules} onClose={() => setEditing(false)} onSaved={() => onPlan(null)} />}
    </section>
  );
}

/** A load figure; over the weekly limit (only possible through locked or existing shifts) is flagged. */
function Num({ v, label, cap }: { v: number; label: string; cap?: number }) {
  return (
    <span className={classes.figure} data-over={cap !== undefined && v > cap ? true : undefined}>
      <b className="tabular">{v}</b> {label}
    </span>
  );
}

function RulesModal({
  rules,
  onClose,
  onSaved,
}: {
  rules: ScheduleRules;
  onClose: () => void;
  onSaved: () => void;
}) {
  const qc = useQueryClient();
  const [values, setValues] = useState<ScheduleRules>(rules);
  const save = useMutation({
    mutationFn: () => api<ScheduleRules>("/schedule-rules", { method: "PUT", body: JSON.stringify(values) }),
    onSuccess: (r) => {
      qc.setQueryData(["schedule-rules"], r);
      notifications.show({ color: "teal", message: he.schedule.rulesSaved });
      onSaved();
      onClose();
    },
    onError: (e) => notifications.show({ color: "red", message: describeError(e).message }),
  });
  return (
    <Modal opened onClose={onClose} title={he.schedule.rules} centered>
      <Stack gap="sm">
        {RULE_KEYS.map(({ key, min, max }) => (
          <NumberInput
            key={key}
            label={he.schedule[key]}
            min={min}
            max={max}
            clampBehavior="strict"
            allowDecimal={false}
            value={values[key]}
            onChange={(v) => setValues((s) => ({ ...s, [key]: typeof v === "number" ? v : min }))}
          />
        ))}
        <Group justify="flex-end" mt="xs">
          <Button variant="default" onClick={onClose}>
            {he.schedule.discard}
          </Button>
          <Button onClick={() => save.mutate()} loading={save.isPending}>
            {he.common.save}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
