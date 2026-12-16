import { useMemo, useState } from "react";
import {
  ActionIcon,
  Alert,
  Button,
  Center,
  Group,
  Loader,
  Paper,
  ScrollArea,
  Select,
  Stack,
  Table,
  Text,
  Title,
  Tooltip,
  UnstyledButton,
} from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  IconAlertTriangle,
  IconChevronLeft,
  IconChevronRight,
  IconPlus,
  IconWand,
} from "@tabler/icons-react";
import {
  api,
  post,
  type Board,
  type BoardColumn,
  type BoardShift,
  type Constraint,
  type Plan,
  type PlannedShift,
  type ShiftScheme,
} from "../../api";
import { OperatorAvatar } from "../../components/OperatorAvatar";
import { describeError } from "../../errors";
import {
  addDays,
  fmtDateTime,
  fmtDay,
  fmtDayShort,
  fmtDayWeekday,
  fmtTime,
  localParts,
} from "../../format";
import { he } from "../../he";
import { useCan } from "../../auth";
import { toOptions, useList } from "../../hooks";
import { AssignModal } from "./AssignModal";
import { AutoPlanPanel, boardWithPlan, planIndex } from "./AutoPlan";
import { ConstraintModal } from "./ConstraintModal";
import { DaySchemeMenu } from "./DaySchemeMenu";
import { sunTimes } from "../../sun";
import classes from "./ShiftsPage.module.css";

const hhmm = (t: string) => t.slice(0, 5);

export function ShiftsPage() {
  const [weekStart, setWeekStartRaw] = useState<string | null>(null); // null = current week
  const can = useCan(); // a viewer sees the board but changes nothing (spec 4.9)
  const [planOpen, setPlanOpen] = useState(false);
  const [plan, setPlan] = useState<Plan | null>(null); // a computed schedule shown on the board, not saved yet
  const setWeekStart = (w: string | null) => {
    setWeekStartRaw(w);
    setPlan(null);
  };
  const { data: realBoard, isLoading } = useQuery({
    queryKey: ["shifts", "week", weekStart],
    queryFn: () =>
      api<Board>(`/shifts/week${weekStart ? `?start=${weekStart}` : ""}`),
    refetchInterval: 60_000,
  });
  const preview = useMemo(() => planIndex(plan), [plan]);
  const board = useMemo(
    () => (realBoard && plan && plan.week_start === realBoard.week_start ? boardWithPlan(realBoard, plan) : realBoard),
    [realBoard, plan],
  );
  const [assigning, setAssigning] = useState<{
    shift: BoardShift;
    column: BoardColumn;
  } | null>(null);
  const [constraintModal, setConstraintModal] = useState<{
    open: boolean;
    editing: Constraint | null;
  }>({
    open: false,
    editing: null,
  });

  if (isLoading || !board)
    return (
      <Center p="xl">
        <Loader />
      </Center>
    );

  const today = localParts(new Date()).date;
  const go = (days: number) => setWeekStart(addDays(board.week_start, days));

  return (
    <Stack gap="md">
      <div className={classes.head}>
        <Title order={2} fz={24}>
          {he.shifts.title}
        </Title>
        <Text className={classes.range}>
          <span className="tabular">
            {fmtDayShort(board.days[0])} – {fmtDay(board.days[6])}
          </span>
        </Text>
        <div className={classes.controls}>
          {can.edit && !planOpen && board.shifts.length > 0 && (
            <Button
              variant="light"
              color="grape"
              h={36}
              leftSection={<IconWand size={16} />}
              onClick={() => setPlanOpen(true)}
            >
              {he.schedule.open}
            </Button>
          )}
          <Tooltip label={he.shifts.prevWeek}>
            <ActionIcon variant="default" size={36} onClick={() => go(-7)} aria-label={he.shifts.prevWeek}>
              <IconChevronRight size={18} />
            </ActionIcon>
          </Tooltip>
          <Button variant="default" h={36} onClick={() => setWeekStart(null)} disabled={board.days.includes(today)}>
            {he.shifts.thisWeek}
          </Button>
          <Tooltip label={he.shifts.nextWeek}>
            <ActionIcon variant="default" size={36} onClick={() => go(7)} aria-label={he.shifts.nextWeek}>
              <IconChevronLeft size={18} />
            </ActionIcon>
          </Tooltip>
        </div>
      </div>

      {can.edit && board.missing_days.length > 0 && <GeneratePanel board={board} />}

      {planOpen && realBoard && (
        <AutoPlanPanel board={realBoard} plan={plan} onPlan={setPlan} onClose={() => setPlanOpen(false)} />
      )}

      {/* always shown: even an empty week has the per-day scheme menus in its header */}
      <div className={classes.frame}>
        {preview && <div className={classes.previewBanner}>{he.schedule.previewBanner}</div>}
        <ScrollArea>
          <BoardTable
            board={board}
            today={today}
            preview={preview}
            editable={can.edit}
            onCell={(shift, column) => can.edit && !preview && setAssigning({ shift, column })}
          />
        </ScrollArea>
      </div>

      <LoadPanel board={board} />

      <ConstraintsPanel
        board={board}
        onAdd={can.edit ? () => setConstraintModal({ open: true, editing: null }) : undefined}
        onEdit={(c) => can.edit && setConstraintModal({ open: true, editing: c })}
      />

      {assigning && (
        <AssignModal
          shift={assigning.shift}
          column={assigning.column}
          board={board}
          onClose={() => setAssigning(null)}
        />
      )}
      {constraintModal.open && (
        <ConstraintModal
          opened
          editing={constraintModal.editing}
          defaultDay={board.days.includes(today) ? today : board.days[0]}
          onClose={() => setConstraintModal({ open: false, editing: null })}
        />
      )}
    </Stack>
  );
}

function GeneratePanel({ board }: { board: Board }) {
  const qc = useQueryClient();
  const { data: schemes } = useList<ShiftScheme>("/shift-schemes");
  const usedScheme = schemes?.find(
    (s) => s.name === board.columns[0]?.scheme_name,
  )?.id;
  const [schemeId, setSchemeId] = useState<string | null>(null);
  const chosen =
    schemeId ?? usedScheme ?? schemes?.find((s) => s.is_active)?.id ?? null;

  const gen = useMutation({
    mutationFn: () =>
      post<{ created: number; conflict_days: string[] }>("/shifts/generate", {
        scheme_id: chosen,
        date_from: board.missing_days[0],
        date_to: board.missing_days[board.missing_days.length - 1],
      }),
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ["shifts"] });
      notifications.show({
        color: "teal",
        message: he.shifts.generated(r.created),
      });
      if (r.conflict_days.length)
        notifications.show({
          color: "orange",
          autoClose: false,
          message: he.shifts.conflictDays(
            r.conflict_days.map(fmtDayShort).join(", "),
          ),
        });
    },
    onError: (e) =>
      notifications.show({ color: "red", message: describeError(e).message }),
  });

  return (
    <Alert
      color="night"
      variant="light"
      title={
        board.columns.length
          ? he.shifts.missingDays(board.missing_days.length)
          : he.shifts.noShiftsWeek
      }
    >
      <Group align="end">
        <Select
          label={he.shifts.generateFor}
          data={toOptions(schemes, (s) => s.name)}
          value={chosen}
          onChange={setSchemeId}
          w={180}
        />
        <Button
          leftSection={<IconPlus size={16} />}
          onClick={() => gen.mutate()}
          loading={gen.isPending}
          disabled={!chosen}
        >
          {he.shifts.generate}
        </Button>
        <Text size="sm" c="dimmed">
          {board.missing_days.map(fmtDayShort).join(" · ")}
        </Text>
      </Group>
    </Alert>
  );
}

interface BoardRow {
  name: string;
  main: BoardColumn; // the type most used in this row this week (its hours are shown in the row header)
  typeIds: Set<string>;
}

/** One row per shift name (בוקר / צהריים / לילה), whatever scheme each day uses. */
function boardRows(board: Board): BoardRow[] {
  const typeCount = new Map<string, number>();
  for (const s of board.shifts) typeCount.set(s.shift_type_id, (typeCount.get(s.shift_type_id) ?? 0) + 1);
  const schemeSize = new Map<string, number>();
  for (const c of board.columns) schemeSize.set(c.scheme_name, (schemeSize.get(c.scheme_name) ?? 0) + 1);
  // the scheme with most shift types sets the row order (columns arrive in scheme order)
  const ordered = [...board.columns].sort(
    (a, b) => (schemeSize.get(b.scheme_name) ?? 0) - (schemeSize.get(a.scheme_name) ?? 0),
  );
  const rows = new Map<string, BoardRow>();
  for (const c of ordered) {
    const row = rows.get(c.name);
    if (!row) rows.set(c.name, { name: c.name, main: c, typeIds: new Set([c.shift_type_id]) });
    else {
      row.typeIds.add(c.shift_type_id);
      if ((typeCount.get(c.shift_type_id) ?? 0) > (typeCount.get(row.main.shift_type_id) ?? 0)) row.main = c;
    }
  }
  return [...rows.values()];
}

type LayoutCell =
  | { kind: "shifts"; shifts: BoardShift[]; span: number }
  | { kind: "add" } // a shift of the day's own scheme is missing: can be added back
  | { kind: "empty" }
  | { kind: "skip" }; // covered by a cell spanning from another row

/**
 * Per day, one cell per row. A row the day's scheme has no shift for (12-12 has no צהריים) is merged
 * into the neighbouring shift's cell (rowSpan), so a 12-hour shift fills the column without a gap.
 */
function dayLayout(board: Board, rows: BoardRow[], today: string): Map<string, LayoutCell[]> {
  const schemeOf = new Map(board.columns.map((c) => [c.shift_type_id, c.scheme_name]));
  const out = new Map<string, LayoutCell[]>();
  for (const day of board.days) {
    const dayShifts = board.shifts.filter((s) => s.day === day);
    const daySchemes = new Set(dayShifts.map((s) => schemeOf.get(s.shift_type_id)));
    const cells: LayoutCell[] = [];
    let last: number | null = null; // index of the shifts cell gaps merge into
    let pending: number[] = []; // gaps above the first shifts cell
    rows.forEach((row, r) => {
      const shifts = dayShifts.filter((s) => row.typeIds.has(s.shift_type_id));
      if (shifts.length) {
        if (pending.length) {
          const start = pending[0];
          cells[start] = { kind: "shifts", shifts, span: r - start + 1 };
          for (const k of pending.slice(1)) cells[k] = { kind: "skip" };
          cells[r] = { kind: "skip" };
          last = start;
          pending = [];
        } else {
          cells[r] = { kind: "shifts", shifts, span: 1 };
          last = r;
        }
        return;
      }
      const ownScheme = [...daySchemes].every((n) => n === row.main.scheme_name);
      if (!dayShifts.length || ownScheme) {
        cells[r] = dayShifts.length && day >= today ? { kind: "add" } : { kind: "empty" };
        for (const k of pending) cells[k] = { kind: "empty" };
        last = null;
        pending = [];
        return;
      }
      if (last !== null) {
        (cells[last] as { span: number }).span += 1;
        cells[r] = { kind: "skip" };
      } else pending.push(r);
    });
    for (const k of pending) cells[k] = { kind: "empty" };
    out.set(day, cells);
  }
  return out;
}

const HOUR = 3_600_000;

/** Time-of-day colors for a row, from its start hour: morning, afternoon/evening, night. */
function timeOfDay(start: string) {
  const h = Number(start.slice(0, 2));
  if (h >= 5 && h < 12) return "linear-gradient(var(--mb-dawn), var(--mb-day))";
  if (h >= 12 && h < 19) return "linear-gradient(var(--mb-day), var(--mb-dusk))";
  return "linear-gradient(var(--mb-dusk), var(--mb-night))";
}

/** H:MM until `end` */
function remaining(end: string, now: number) {
  const m = Math.max(0, Math.round((new Date(end).getTime() - now) / 60_000));
  return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}`;
}

/** Israel wall-clock "HH:MM" on `day` as an instant (DST-safe). */
function israelInstant(day: string, time: string): number {
  const guess = new Date(`${day}T${time}:00Z`).getTime() - 2 * HOUR;
  const got = localParts(new Date(guess));
  const diff =
    (new Date(`${day}T${time}:00Z`).getTime() - new Date(`${got.date}T${got.time}:00Z`).getTime()) / 60_000;
  return guess + diff * 60_000;
}

/** The day's 24 hours from its first shift, painted day / dusk / night / dawn, with the sun times. */
function Daylight({ board, day, isToday, now }: { board: Board; day: string; isToday: boolean; now: number }) {
  const first = board.shifts
    .filter((s) => s.day === day)
    .reduce<number | null>((m, s) => {
      const t = new Date(s.starts_at).getTime();
      return m === null || t < m ? t : m;
    }, null);
  const start = first ?? israelInstant(day, "08:00");
  const { sunset } = sunTimes(day);
  const { sunrise } = sunTimes(addDays(day, 1));
  const pos = (t: number) => Math.min(100, Math.max(0, ((t - start) / (24 * HOUR)) * 100));
  const ss = pos(sunset.getTime());
  const sr = pos(sunrise.getTime());
  const gradient = `linear-gradient(to left, var(--mb-day) 0 ${ss - 2}%, var(--mb-dusk) ${ss + 1.5}%, var(--mb-night) ${ss + 5}% ${sr - 4}%, var(--mb-dusk) ${sr - 1}%, var(--mb-dawn) ${sr + 2}%)`;
  const inRange = now >= start && now < start + 24 * HOUR;
  return (
    <div className={classes.daylight} style={{ background: gradient }} aria-hidden>
      {isToday && inRange && <i className={classes.nowMark} style={{ insetInlineStart: `${pos(now)}%` }} />}
    </div>
  );
}

function BoardTable({
  board,
  today,
  preview,
  editable,
  onCell,
}: {
  board: Board;
  today: string;
  editable: boolean;
  preview?: Map<string, PlannedShift>; // a computed schedule: changed shifts and empty seats are marked
  onCell: (s: BoardShift, c: BoardColumn) => void;
}) {
  const rows = useMemo(() => boardRows(board), [board]);
  const columnOf = useMemo(() => new Map(board.columns.map((c) => [c.shift_type_id, c])), [board.columns]);
  const qc = useQueryClient();
  const addShift = useMutation({
    mutationFn: (v: { day: string; shift_type_id: string }) => post<BoardShift>("/shifts/single", v),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["shifts"] });
      notifications.show({ color: "teal", message: he.shifts.shiftAdded });
    },
    onError: (e) => notifications.show({ color: "red", autoClose: 8000, message: describeError(e).message }),
  });
  const layout = useMemo(() => dayLayout(board, rows, today), [board, rows, today]);
  const now = Date.now();
  const isNowShift = (s: BoardShift) =>
    new Date(s.starts_at).getTime() <= now && now < new Date(s.ends_at).getTime();

  // Days run across the top (one column per day); each shift name is a row.
  return (
    <table className={classes.board}>
      <thead>
        <tr>
          <th style={{ width: 120 }} aria-label={he.shifts.shift} />
          {board.days.map((day) => {
            const isToday = day === today;
            const sun = isToday ? { set: sunTimes(day).sunset, rise: sunTimes(addDays(day, 1)).sunrise } : null;
            return (
              <th key={day} className={isToday ? classes.todayHead : undefined}>
                <div className={classes.dayHead}>
                  <span className={classes.dayName}>{fmtDayWeekday(day).replace("יום ", "")}</span>
                  <span className={`${classes.dayDate} tabular`}>{fmtDayShort(day)}</span>
                </div>
                <div className={classes.dayline}>
                  <Daylight board={board} day={day} isToday={isToday} now={now} />
                  <DaySchemeMenu board={board} day={day} />
                </div>
                {sun && (
                  <div className={classes.sunTimes}>
                    <span>
                      {he.shifts.sunset} <span className="tabular">{fmtTime(sun.set)}</span>
                    </span>
                    <span>
                      {he.shifts.sunrise} <span className="tabular">{fmtTime(sun.rise)}</span>
                    </span>
                  </div>
                )}
              </th>
            );
          })}
        </tr>
      </thead>
      <tbody>
        {rows.map((row, ri) => (
          <tr key={row.name}>
            <td className={classes.typeCell} style={{ "--tod": timeOfDay(row.main.start_time) } as React.CSSProperties}>
              <div className={classes.typeName}>{row.name}</div>
              <Text size="sm" c="dimmed" className="tabular">
                {hhmm(row.main.start_time)}–{hhmm(row.main.end_time)}
              </Text>
            </td>
            {board.days.map((day) => {
              const cell = layout.get(day)![ri];
              const todayCls = day === today ? classes.todayCol : "";
              if (cell.kind === "skip") return null;
              if (cell.kind === "empty") return <td key={day} className={`${classes.empty} ${todayCls}`} />;
              if (cell.kind === "add" && !editable)
                return <td key={day} className={`${classes.empty} ${todayCls}`} />;
              if (cell.kind === "add")
                return (
                  <td key={day} className={todayCls}>
                    <UnstyledButton
                      className={`${classes.cell} ${classes.addCell}`}
                      disabled={addShift.isPending}
                      onClick={() => addShift.mutate({ day, shift_type_id: row.main.shift_type_id })}
                    >
                      <IconPlus size={15} />
                      {he.shifts.addShift}
                    </UnstyledButton>
                  </td>
                );
              const spanned = cell.span > 1;
              return (
                <td
                  key={day}
                  rowSpan={cell.span}
                  className={`${spanned ? classes.spanCell : ""} ${todayCls}`}
                  style={spanned ? { height: cell.span * 112 } : undefined}
                >
                  {cell.shifts.map((s) => {
                    const col = columnOf.get(s.shift_type_id)!;
                    const isPast = new Date(s.ends_at).getTime() <= now;
                    const live = isNowShift(s);
                    // actual hours, when they differ from the row header (other scheme, or fitted to the next day)
                    const from = fmtTime(s.starts_at);
                    const to = fmtTime(s.ends_at);
                    const ownHours =
                      spanned || from !== hhmm(row.main.start_time) || to !== hhmm(row.main.end_time);
                    const planned = preview?.get(s.id);
                    return (
                      <UnstyledButton
                        key={s.id}
                        className={`${classes.cell} ${spanned ? classes.cellFill : ""} ${live ? classes.cellNow : ""} ${isPast ? classes.past : ""} ${planned?.changed ? classes.proposed : ""}`}
                        onClick={() => onCell(s, col)}
                      >
                        {planned && (planned.changed || planned.unfilled > 0) && (
                          <span className={classes.previewTags}>
                            {planned.changed && <span className={classes.proposedTag}>{he.schedule.proposed}</span>}
                            {planned.unfilled > 0 && (
                              <span className={classes.missingTag}>{he.schedule.missing(planned.unfilled)}</span>
                            )}
                          </span>
                        )}
                        {live && (
                          <span className={classes.nowTag}>
                            {he.shifts.now} · {he.shifts.remaining}{" "}
                            <span className="tabular">{remaining(s.ends_at, now)}</span>
                          </span>
                        )}
                        {ownHours && (
                          <span className={`${classes.cellHours} tabular`}>
                            {from}–{to}
                          </span>
                        )}
                        <ShiftCell shift={s} />
                      </UnstyledButton>
                    );
                  })}
                </td>
              );
            })}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function ShiftCell({ shift }: { shift: BoardShift }) {
  return (
    <>
      {shift.operators.length === 0 && (
        <span className={classes.assignHint}>
          <IconPlus size={15} />
          {he.shifts.assign}
        </span>
      )}
      {/* one block per operator, filled with that operator's color */}
      {shift.operators.map((o) => {
        const conflict = shift.constraint_conflicts.find((c) => c.person_id === o.id);
        return (
          <span key={o.id} className={classes.opBlock} style={{ "--op": o.color ?? undefined } as React.CSSProperties}>
            <OperatorAvatar person={o} size={26} />
            <span className={classes.opName}>{o.full_name}</span>
            {conflict && (
              <Tooltip label={`${he.shifts.constraintWarning}${conflict.reason ? `: ${conflict.reason}` : ""}`}>
                <IconAlertTriangle size={16} className={classes.warn} style={{ marginInlineStart: "auto" }} />
              </Tooltip>
            )}
          </span>
        );
      })}
    </>
  );
}

function ConstraintsPanel({
  board,
  onAdd,
  onEdit,
}: {
  board: Board;
  onAdd?: () => void; // absent: read only
  onEdit: (c: Constraint) => void;
}) {
  return (
    <Paper withBorder p="md">
      <Group justify="space-between" mb="sm">
        <Title order={5}>{he.constraints.title}</Title>
        {onAdd && (
          <Button size="xs" variant="light" leftSection={<IconPlus size={14} />} onClick={onAdd}>
            {he.constraints.add}
          </Button>
        )}
      </Group>
      {board.constraints.length === 0 ? (
        <Text c="dimmed" size="sm">
          {he.constraints.none}
        </Text>
      ) : (
        <Table highlightOnHover verticalSpacing={6} fz="sm">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>{he.constraints.person}</Table.Th>
              <Table.Th>{he.fields.starts_at}</Table.Th>
              <Table.Th>{he.fields.ends_at}</Table.Th>
              <Table.Th>{he.constraints.reason}</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {board.constraints.map((c) => (
              <Table.Tr
                key={c.id}
                style={{ cursor: "pointer" }}
                onClick={() => onEdit(c)}
              >
                <Table.Td>{c.person_name}</Table.Td>
                <Table.Td className="tabular">
                  {fmtDateTime(c.starts_at)}
                </Table.Td>
                <Table.Td className="tabular">
                  {fmtDateTime(c.ends_at)}
                </Table.Td>
                <Table.Td>{c.reason ?? "—"}</Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}
    </Paper>
  );
}

function LoadPanel({ board }: { board: Board }) {
  const rows = useMemo(() => {
    const m = new Map<
      string,
      { name: string; photo: string | null; color: string | null; shifts: number; hours: number }
    >();
    for (const s of board.shifts) {
      const hours = (new Date(s.ends_at).getTime() - new Date(s.starts_at).getTime()) / HOUR;
      for (const o of s.operators) {
        const r = m.get(o.id) ?? { name: o.full_name, photo: o.photo_url, color: o.color, shifts: 0, hours: 0 };
        r.shifts += 1;
        r.hours += hours;
        m.set(o.id, r);
      }
    }
    return [...m.values()].sort((a, b) => b.hours - a.hours || a.name.localeCompare(b.name));
  }, [board.shifts]);

  if (!rows.length) return null;
  return (
    <div className={classes.load}>
      <span className={classes.loadTitle}>{he.shifts.load}</span>
      {rows.map((r) => (
        <span key={r.name} className={classes.loadPill}>
          <OperatorAvatar person={{ full_name: r.name, photo_url: r.photo, color: r.color }} size={24} />
          {r.name}
          <span className={classes.loadMeta}>
            {he.shifts.perShifts(r.shifts)}, {he.shifts.perHours(Math.round(r.hours))}
          </span>
        </span>
      ))}
    </div>
  );
}
