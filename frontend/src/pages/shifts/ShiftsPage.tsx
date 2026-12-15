import { useMemo, useState } from "react";
import {
  Alert,
  Badge,
  Button,
  Center,
  Group,
  Loader,
  Menu,
  Modal,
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
  IconCheck,
  IconChevronDown,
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
  localParts,
} from "../../format";
import { he } from "../../he";
import { toOptions, useList } from "../../hooks";
import { AssignModal } from "./AssignModal";
import { ConstraintModal } from "./ConstraintModal";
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

function BoardTable({
  board,
  today,
  onCell,
}: {
  board: Board;
  today: string;
  onCell: (s: BoardShift, c: BoardColumn) => void;
}) {
  const multiScheme = new Set(board.columns.map((c) => c.scheme_name)).size > 1;
  const byKey = useMemo(() => {
    const m = new Map<string, BoardShift>();
    for (const s of board.shifts) m.set(`${s.day}|${s.shift_type_id}`, s);
    return m;
  }, [board.shifts]);
  const now = Date.now();

  // Days run across the top (one column per day); each shift type is a row.
  return (
    <Table
      withColumnBorders
      verticalSpacing="xs"
      className={classes.board}
      miw={1100}
    >
      <Table.Thead>
        <Table.Tr>
          <Table.Th w={130}>{he.shifts.shift}</Table.Th>
          {board.days.map((day) => (
            <Table.Th
              key={day}
              className={day === today ? classes.todayHead : undefined}
            >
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
        {board.columns.map((c) => {
          const rowNow = board.shifts.some(
            (s) =>
              s.shift_type_id === c.shift_type_id &&
              new Date(s.starts_at).getTime() <= now &&
              now < new Date(s.ends_at).getTime(),
          );
          return (
            <Table.Tr key={c.shift_type_id}>
              <Table.Td className={classes.typeCell}>
                {rowNow && (
                  <Badge size="xs" color="cyan" variant="filled" mb={4}>
                    {he.shifts.now}
                  </Badge>
                )}
                <Text fw={700} size="sm">
                  {c.name}
                  {multiScheme && (
                    <Text span c="dimmed" size="xs">
                      {" "}
                      ({c.scheme_name})
                    </Text>
                  )}
                </Text>
                <Text size="xs" c="dimmed" className="tabular">
                  {hhmm(c.start_time)}–{hhmm(c.end_time)}
                </Text>
              </Table.Td>
              {board.days.map((day) => {
                const s = byKey.get(`${day}|${c.shift_type_id}`);
                if (!s) return <Table.Td key={day} className={classes.empty} />;
                const isNow =
                  new Date(s.starts_at).getTime() <= now &&
                  now < new Date(s.ends_at).getTime();
                const isPast = new Date(s.ends_at).getTime() <= now;
                return (
                  <Table.Td
                    key={day}
                    p={0}
                    className={isPast ? classes.past : undefined}
                  >
                    <UnstyledButton
                      className={`${classes.cell} ${isNow ? classes.cellNow : ""}`}
                      onClick={() => onCell(s, c)}
                    >
                      <ShiftCell shift={s} />
                    </UnstyledButton>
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

/** Per-day shift scheme: each day can use its own scheme (e.g. Monday 8-8-8, Tuesday 12-12). */
function DaySchemeMenu({ board, day }: { board: Board; day: string }) {
  const qc = useQueryClient();
  const { data: schemes } = useList<ShiftScheme>("/shift-schemes");
  const [pending, setPending] = useState<ShiftScheme | null>(null);

  const dayShifts = board.shifts.filter((s) => s.day === day);
  const schemeOf = new Map(
    board.columns.map((c) => [c.shift_type_id, c.scheme_name]),
  );
  const current = [
    ...new Set(dayShifts.map((s) => schemeOf.get(s.shift_type_id))),
  ].join(" + ");
  const assigned = dayShifts.reduce((n, s) => n + s.operators.length, 0);
  const started =
    dayShifts.some((s) => new Date(s.starts_at).getTime() <= Date.now()) ||
    (!dayShifts.length && day < localParts(new Date()).date);

  const change = useMutation({
    mutationFn: (scheme: ShiftScheme) =>
      api<{ created: number; removed_neighbors: number }>(
        "/shifts/day-scheme",
        {
          method: "PUT",
          body: JSON.stringify({ day, scheme_id: scheme.id }),
        },
      ),
    onSuccess: (r) => {
      setPending(null);
      qc.invalidateQueries({ queryKey: ["shifts"] });
      notifications.show({
        color: "teal",
        message: he.shifts.schemeChanged(r.created),
      });
      if (r.removed_neighbors)
        notifications.show({
          color: "blue",
          message: he.shifts.neighborsRemoved(r.removed_neighbors),
        });
    },
    onError: (e) => {
      setPending(null);
      notifications.show({
        color: "red",
        autoClose: 8000,
        message: describeError(e).message,
      });
    },
  });
  const choose = (s: ShiftScheme) =>
    assigned ? setPending(s) : change.mutate(s);

  return (
    <>
      <Menu position="bottom" withinPortal disabled={started}>
        <Menu.Target>
          <Tooltip
            label={started ? he.shifts.dayStarted : he.shifts.changeScheme}
            openDelay={400}
          >
            <UnstyledButton
              className={classes.schemeBtn}
              data-disabled={started || undefined}
              aria-label={he.shifts.dayScheme}
            >
              <Text size="xs" c={current ? "dark.4" : "dimmed"} span>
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
                onClick={() => choose(s)}
                rightSection={
                  current === s.name ? <IconCheck size={14} /> : null
                }
              >
                {s.name}
              </Menu.Item>
            ))}
        </Menu.Dropdown>
      </Menu>
      <Modal
        opened={!!pending}
        onClose={() => setPending(null)}
        title={he.shifts.setSchemeTitle(fmtDayWeekday(day))}
        centered
      >
        <Stack>
          <Alert color="orange" icon={<IconAlertTriangle size={18} />}>
            {he.shifts.setSchemeWarn(assigned)}
          </Alert>
          <Group justify="flex-end">
            <Button variant="default" onClick={() => setPending(null)}>
              {he.common.cancel}
            </Button>
            <Button
              color="orange"
              loading={change.isPending}
              onClick={() => pending && change.mutate(pending)}
            >
              {he.shifts.setSchemeConfirm} ← {pending?.name}
            </Button>
          </Group>
        </Stack>
      </Modal>
    </>
  );
}
