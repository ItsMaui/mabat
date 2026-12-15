import { useMemo, useState } from "react";
import {
  Alert,
  Badge,
  Button,
  Center,
  Group,
  Loader,
  Paper,
  ScrollArea,
  Select,
  SimpleGrid,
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
} from "@tabler/icons-react";
import {
  api,
  post,
  type Board,
  type BoardColumn,
  type BoardShift,
  type Constraint,
  type ShiftScheme,
} from "../../api";
import { tint } from "../../colors";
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
import { toOptions, useList } from "../../hooks";
import { AssignModal } from "./AssignModal";
import { ConstraintModal } from "./ConstraintModal";
import { DaySchemeMenu } from "./DaySchemeMenu";
import classes from "./ShiftsPage.module.css";

const hhmm = (t: string) => t.slice(0, 5);

export function ShiftsPage() {
  const [weekStart, setWeekStart] = useState<string | null>(null); // null = current week
  const { data: board, isLoading } = useQuery({
    queryKey: ["shifts", "week", weekStart],
    queryFn: () =>
      api<Board>(`/shifts/week${weekStart ? `?start=${weekStart}` : ""}`),
    refetchInterval: 60_000,
  });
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
      <Group justify="space-between">
        <Group gap="sm">
          <Title order={3}>{he.shifts.title}</Title>
          <Text c="dimmed">
            {he.shifts.week(fmtDay(board.days[0]), fmtDay(board.days[6]))}
          </Text>
        </Group>
        <Group gap="xs">
          <Button
            variant="default"
            leftSection={<IconChevronRight size={16} />}
            onClick={() => go(-7)}
          >
            {he.shifts.prevWeek}
          </Button>
          <Button
            variant="default"
            onClick={() => setWeekStart(null)}
            disabled={board.days.includes(today)}
          >
            {he.shifts.thisWeek}
          </Button>
          <Button
            variant="default"
            rightSection={<IconChevronLeft size={16} />}
            onClick={() => go(7)}
          >
            {he.shifts.nextWeek}
          </Button>
        </Group>
      </Group>

      {board.missing_days.length > 0 && <GeneratePanel board={board} />}

      {/* always shown: even an empty week has the per-day scheme menus in its header */}
      <Paper withBorder>
        <ScrollArea>
          <BoardTable
            board={board}
            today={today}
            onCell={(shift, column) => setAssigning({ shift, column })}
          />
        </ScrollArea>
      </Paper>

      <SimpleGrid cols={{ base: 1, md: 2 }} spacing="md">
        <ConstraintsPanel
          board={board}
          onAdd={() => setConstraintModal({ open: true, editing: null })}
          onEdit={(c) => setConstraintModal({ open: true, editing: c })}
        />
        <LoadPanel board={board} />
      </SimpleGrid>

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
      color="cyan"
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

function BoardTable({
  board,
  today,
  onCell,
}: {
  board: Board;
  today: string;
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
    <Table withColumnBorders verticalSpacing="xs" className={classes.board} miw={1100}>
      <Table.Thead>
        <Table.Tr>
          <Table.Th w={130}>{he.shifts.shift}</Table.Th>
          {board.days.map((day) => (
            <Table.Th key={day} className={day === today ? classes.todayHead : undefined}>
              <Text fw={700} size="sm">
                {fmtDayWeekday(day)}
              </Text>
              <Text size="xs" c="dimmed" className="tabular">
                {fmtDay(day)}
              </Text>
              <DaySchemeMenu board={board} day={day} />
            </Table.Th>
          ))}
        </Table.Tr>
      </Table.Thead>
      <Table.Tbody>
        {rows.map((row, ri) => {
          const rowShifts = board.shifts.filter((s) => row.typeIds.has(s.shift_type_id));
          return (
            <Table.Tr key={row.name}>
              <Table.Td className={classes.typeCell}>
                {rowShifts.some(isNowShift) && (
                  <Badge size="xs" color="cyan" variant="filled" mb={4}>
                    {he.shifts.now}
                  </Badge>
                )}
                <Text fw={700} size="sm">
                  {row.name}
                </Text>
                <Text size="xs" c="dimmed" className="tabular">
                  {hhmm(row.main.start_time)}–{hhmm(row.main.end_time)}
                </Text>
              </Table.Td>
              {board.days.map((day) => {
                const cell = layout.get(day)![ri];
                if (cell.kind === "skip") return null;
                if (cell.kind === "empty") return <Table.Td key={day} className={classes.empty} />;
                if (cell.kind === "add")
                  return (
                    <Table.Td key={day} p={0} className={classes.empty}>
                      <UnstyledButton
                        className={`${classes.cell} ${classes.addCell}`}
                        disabled={addShift.isPending}
                        onClick={() => addShift.mutate({ day, shift_type_id: row.main.shift_type_id })}
                      >
                        <Group gap={4} c="dimmed" justify="center">
                          <IconPlus size={14} />
                          <Text size="xs">{he.shifts.addShift}</Text>
                        </Group>
                      </UnstyledButton>
                    </Table.Td>
                  );
                const spanned = cell.span > 1;
                return (
                  <Table.Td
                    key={day}
                    p={0}
                    rowSpan={cell.span}
                    className={spanned ? classes.spanCell : undefined}
                    style={spanned ? { height: cell.span * 70 } : undefined}
                  >
                    {cell.shifts.map((s) => {
                      const col = columnOf.get(s.shift_type_id)!;
                      const isPast = new Date(s.ends_at).getTime() <= now;
                      // actual hours, when they differ from the row header (other scheme, or fitted to the next day)
                      const from = fmtTime(s.starts_at);
                      const to = fmtTime(s.ends_at);
                      const ownHours =
                        spanned || from !== hhmm(row.main.start_time) || to !== hhmm(row.main.end_time);
                      return (
                        <UnstyledButton
                          key={s.id}
                          className={`${classes.cell} ${spanned ? classes.cellFill : ""} ${isNowShift(s) ? classes.cellNow : ""} ${isPast ? classes.past : ""}`}
                          onClick={() => onCell(s, col)}
                        >
                          {/* hours differ from the row's (another scheme that day) -> show them */}
                          {ownHours && (
                            <Text size="xs" c="dimmed" fw={600} className={classes.cellHours}>
                              <span className="tabular">
                                {from}–{to}
                              </span>
                            </Text>
                          )}
                          <ShiftCell shift={s} />
                        </UnstyledButton>
                      );
                    })}
                  </Table.Td>
                );
              })}
            </Table.Tr>
          );
        })}
      </Table.Tbody>
    </Table>
  );
}

function ShiftCell({ shift }: { shift: BoardShift }) {
  const conflictIds = new Set(
    shift.constraint_conflicts.map((c) => c.person_id),
  );
  return (
    <>
      {shift.operators.length === 0 && (
        <Group gap={4} c="dimmed" className={classes.opBlock}>
          <IconPlus size={14} />
          <Text size="xs">{he.shifts.assign}</Text>
        </Group>
      )}
      {/* one block per operator, filled with that operator's color */}
      {shift.operators.map((o) => {
        const conflict = shift.constraint_conflicts.find(
          (c) => c.person_id === o.id,
        );
        return (
          <Group
            key={o.id}
            gap={6}
            wrap="nowrap"
            className={classes.opBlock}
            style={
              o.color
                ? {
                    background: tint(o.color, 0.2),
                    borderInlineStartColor: o.color,
                  }
                : undefined
            }
          >
            <OperatorAvatar person={o} size={22} />
            <Text size="sm" fw={500} truncate>
              {o.full_name}
            </Text>
            {conflictIds.has(o.id) && (
              <Tooltip
                label={`${he.shifts.constraintWarning}${conflict?.reason ? `: ${conflict.reason}` : ""}`}
              >
                <IconAlertTriangle
                  size={16}
                  color="var(--mantine-color-orange-7)"
                />
              </Tooltip>
            )}
          </Group>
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
  onAdd: () => void;
  onEdit: (c: Constraint) => void;
}) {
  return (
    <Paper withBorder p="md">
      <Group justify="space-between" mb="sm">
        <Title order={5}>{he.constraints.title}</Title>
        <Button
          size="xs"
          variant="light"
          leftSection={<IconPlus size={14} />}
          onClick={onAdd}
        >
          {he.constraints.add}
        </Button>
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
      {
        name: string;
        photo: string | null;
        color: string | null;
        shifts: number;
        hours: number;
      }
    >();
    for (const s of board.shifts) {
      const hours =
        (new Date(s.ends_at).getTime() - new Date(s.starts_at).getTime()) /
        3_600_000;
      for (const o of s.operators) {
        const r = m.get(o.id) ?? {
          name: o.full_name,
          photo: o.photo_url,
          color: o.color,
          shifts: 0,
          hours: 0,
        };
        r.shifts += 1;
        r.hours += hours;
        m.set(o.id, r);
      }
    }
    return [...m.values()].sort(
      (a, b) => b.hours - a.hours || a.name.localeCompare(b.name),
    );
  }, [board.shifts]);

  return (
    <Paper withBorder p="md">
      <Title order={5} mb="sm">
        {he.shifts.load}
      </Title>
      <Table verticalSpacing={4} fz="sm">
        <Table.Thead>
          <Table.Tr>
            <Table.Th>{he.constraints.person}</Table.Th>
            <Table.Th>{he.shifts.shiftsCount}</Table.Th>
            <Table.Th>{he.shifts.hoursCount}</Table.Th>
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {rows.map((r) => (
            <Table.Tr key={r.name}>
              <Table.Td>
                <Group gap={6}>
                  <OperatorAvatar
                    person={{
                      full_name: r.name,
                      photo_url: r.photo,
                      color: r.color,
                    }}
                    size={20}
                  />
                  {r.name}
                </Group>
              </Table.Td>
              <Table.Td className="tabular">{r.shifts}</Table.Td>
              <Table.Td className="tabular">{Math.round(r.hours)}</Table.Td>
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
    </Paper>
  );
}
