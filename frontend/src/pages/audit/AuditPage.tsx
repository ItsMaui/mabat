import { Fragment, useState } from "react";
import { Link } from "react-router-dom";
import { ActionIcon, Button, Center, Chip, Group, Loader, MultiSelect, Select, Stack, Text, Title, Tooltip } from "@mantine/core";
import { DatePickerInput, type DatesRangeValue } from "@mantine/dates";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { IconChevronDown, IconExternalLink } from "@tabler/icons-react";
import { api, type LogEntry, type LogFilters, type LogPage } from "../../api";
import { COLORS, ChangeRows, HIDDEN, ICONS, changesText } from "../../components/entity/HistoryTab";
import { ExportButton } from "../../components/ExportButton";
import type { XCol } from "../../export";
import { fmtDateTime, fmtDay, fmtDayWeekday, fmtTime, isoDay, localParts } from "../../format";
import { he } from "../../he";
import list from "../works/Works.module.css";
import classes from "./Audit.module.css";

const ACTIONS = ["insert", "update", "delete", "system"] as const;
const SYSTEM = "system";

/** Where a record of each type is shown; `open` = the page opens it from ?open=<id>. */
const LINKS: Record<string, { path: string; open?: boolean }> = {
  works: { path: "/works", open: true },
  incidents: { path: "/incidents", open: true },
  shifts: { path: "/shifts" },
  shift_constraints: { path: "/shifts" },
  handovers: { path: "/handover" },
  people: { path: "/descriptors/people", open: true },
  sites: { path: "/descriptors/sites", open: true },
  equipment: { path: "/descriptors/equipment", open: true },
  approvers: { path: "/descriptors/approvers", open: true },
  units: { path: "/descriptors/units", open: true },
  equipment_types: { path: "/descriptors/equipment-types", open: true },
  outage_types: { path: "/descriptors/outage-types", open: true },
  platforms: { path: "/descriptors/platforms", open: true },
  supernova_packages: { path: "/descriptors/supernova", open: true },
  luxury_items: { path: "/descriptors/luxury", open: true },
  log_entries: { path: "/log" },
  map_settings: { path: "/map" },
  approval_rules: { path: "/settings/approval-rules", open: true },
  users: { path: "/settings/users", open: true },
  shift_schemes: { path: "/settings/shift-types" },
  shift_types: { path: "/settings/shift-types" },
  schedule_rules: { path: "/shifts" },
};

const NAME_FIELDS = ["name", "full_name", "purpose", "description", "title", "username"];

/** The record's name: live label from the server, else what the entry itself carries (deleted rows). */
function recordName(e: LogEntry): string | null {
  if (e.record_label) return e.record_label;
  if (e.record_type === "schedule_rules") return he.schedule.rules; // a single row, no name
  if (e.record_type === "map_settings") return he.map.settings;
  if (e.entity_type !== e.record_type) return null;
  for (const f of NAME_FIELDS) {
    const v = e.changes?.[f];
    if (typeof v === "string" && v) return v;
    if (v && typeof v === "object" && "new" in v) return String((v as { new: unknown }).new ?? "");
  }
  return null;
}

function changedCount(e: LogEntry) {
  const c = e.changes ?? {};
  return Object.keys(c).reduce((n, k) => {
    if (HIDDEN.has(k)) return n;
    const v = c[k] as { old?: unknown; new?: unknown } | null;
    // an order's content counts the keys it changed
    if (k === "content" && v && typeof v === "object") {
      const o = (v.old ?? {}) as Record<string, unknown>;
      const nw = (v.new ?? (("new" in v) ? {} : v)) as Record<string, unknown>;
      const keys = new Set([...Object.keys(o), ...Object.keys(nw)]);
      return n + [...keys].filter((x) => JSON.stringify(o[x]) !== JSON.stringify(nw[x])).length;
    }
    return n + 1;
  }, 0);
}

const auditCols = (refs: Record<string, string>): XCol<LogEntry>[] => [
  { header: he.audit.when, value: (e) => fmtDateTime(e.created_at), width: 17 },
  { header: he.audit.user, value: (e) => e.user_name ?? he.history.system_user },
  { header: he.audit.shift, value: (e) => e.shift_label },
  { header: he.audit.group, value: (e) => he.audit.groups[e.record_type] ?? e.record_type },
  { header: he.audit.record, value: (e) => recordName(e) },
  {
    header: he.audit.action,
    value: (e) => he.history[e.action] + (e.entity_type !== e.record_type ? ` · ${he.history.entities[e.entity_type] ?? ""}` : ""),
  },
  {
    header: he.audit.details,
    value: (e) => [e.message && (he.history.messages[e.message] ?? e.message), changesText(e, refs)].filter(Boolean).join("\n"),
    width: 60,
  },
];

export function AuditPage() {
  const [range, setRange] = useState<DatesRangeValue>([null, null]);
  const [groups, setGroups] = useState<string[]>([]);
  const [user, setUser] = useState<string | null>(null);
  const [shiftId, setShiftId] = useState<string | null>(null);
  const [actions, setActions] = useState<string[]>([]);
  const [expanded, setExpanded] = useState<Set<number>>(new Set());

  const dates = new URLSearchParams();
  if (range[0]) dates.set("date_from", isoDay(range[0]));
  if (range[1]) dates.set("date_to", isoDay(range[1]));
  const params = new URLSearchParams(dates);
  groups.forEach((g) => params.append("group", g));
  actions.forEach((a) => params.append("action", a));
  if (user) params.set("user", user);
  if (shiftId) params.set("shift_id", shiftId);
  const qs = params.toString();

  const { data: filters } = useQuery({
    queryKey: ["audit", "filters", dates.toString()],
    queryFn: () => api<LogFilters>(`/audit/filters?${dates}`),
  });
  const { data, isLoading, fetchNextPage, hasNextPage, isFetchingNextPage } = useInfiniteQuery({
    queryKey: ["audit", "log", qs],
    queryFn: ({ pageParam }) => api<LogPage>(`/audit?${qs}${pageParam ? `&before=${pageParam}` : ""}`),
    initialPageParam: null as number | null,
    getNextPageParam: (last) => last.next_before,
  });

  const entries = data?.pages.flatMap((p) => p.entries) ?? [];
  const refs = Object.assign({}, ...(data?.pages.map((p) => p.refs) ?? [])) as Record<string, string>;
  const filtered = Boolean(range[0] || groups.length || user || shiftId || actions.length);

  // consecutive entries grouped by Israel calendar day
  const days: { day: string; items: LogEntry[] }[] = [];
  for (const e of entries) {
    const day = localParts(e.created_at).date;
    if (days.at(-1)?.day !== day) days.push({ day, items: [] });
    days.at(-1)!.items.push(e);
  }

  const toggle = (id: number) =>
    setExpanded((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  return (
    <Stack gap="md">
      <div className={list.head}>
        <Title order={2} fz={24}>
          {he.audit.title}
        </Title>
        {data && <span className={list.count}>{he.audit.shown(entries.length)}</span>}
        <Group gap="sm" className={list.newBtn}>
          <ExportButton name={he.audit.title} cols={auditCols(refs)} rows={entries} />
        </Group>
      </div>

      <div className={list.filters}>
        <DatePickerInput
          type="range"
          label={he.audit.dates}
          value={range}
          onChange={setRange}
          valueFormat="DD/MM/YYYY"
          locale="he"
          firstDayOfWeek={0}
          clearable
          allowSingleDateInRange
          w={240}
        />
        <MultiSelect
          label={he.audit.group}
          placeholder={groups.length ? undefined : he.audit.anyGroup}
          data={Object.entries(he.audit.groups).map(([value, label]) => ({ value, label }))}
          value={groups}
          onChange={setGroups}
          searchable
          clearable
          w={260}
        />
        <Select
          label={he.audit.user}
          placeholder={he.audit.anyUser}
          data={[
            { value: SYSTEM, label: he.audit.systemUser },
            ...(filters?.users ?? []).map((u) => ({ value: u.id, label: u.name })),
          ]}
          value={user}
          onChange={setUser}
          searchable
          clearable
          w={200}
        />
        <Select
          label={he.audit.shift}
          placeholder={he.audit.anyShift}
          data={(filters?.shifts ?? []).map((s) => ({ value: s.id, label: s.label }))}
          value={shiftId}
          onChange={setShiftId}
          searchable
          clearable
          w={230}
        />
        <Stack gap={4}>
          <Text size="sm" fw={500}>
            {he.audit.action}
          </Text>
          <Chip.Group multiple value={actions} onChange={setActions}>
            <Group gap={6}>
              {ACTIONS.map((a) => (
                <Chip key={a} value={a} size="sm" variant="light" color={COLORS[a]}>
                  {he.history[a]}
                </Chip>
              ))}
            </Group>
          </Chip.Group>
        </Stack>
        {filtered && (
          <Button
            variant="subtle"
            onClick={() => {
              setRange([null, null]);
              setGroups([]);
              setUser(null);
              setShiftId(null);
              setActions([]);
            }}
          >
            {he.audit.clear}
          </Button>
        )}
      </div>

      <div className={list.frame}>
        {isLoading ? (
          <Center p="xl">
            <Loader />
          </Center>
        ) : !entries.length ? (
          <div className={list.empty}>{he.audit.empty}</div>
        ) : (
          <div className={classes.feed}>
            {days.map(({ day, items }) => (
              <Fragment key={day}>
                <div className={classes.day}>
                  <span className={classes.dayName}>{fmtDayWeekday(day)}</span>
                  <span className={`${classes.dayDate} tabular`}>{fmtDay(day)}</span>
                  <span className={classes.dayCount}>{he.common.rows(items.length)}</span>
                </div>
                {items.map((e) => (
                  <EntryRow key={e.id} e={e} refs={refs} open={expanded.has(e.id)} onToggle={() => toggle(e.id)} />
                ))}
              </Fragment>
            ))}
            {hasNextPage && (
              <Center p="md">
                <Button variant="light" color="gray" loading={isFetchingNextPage} onClick={() => fetchNextPage()}>
                  {he.audit.loadMore}
                </Button>
              </Center>
            )}
          </div>
        )}
      </div>
    </Stack>
  );
}

function EntryRow({
  e,
  refs,
  open,
  onToggle,
}: {
  e: LogEntry;
  refs: Record<string, string>;
  open: boolean;
  onToggle: () => void;
}) {
  const Icon = ICONS[e.action];
  const n = changedCount(e);
  const name = recordName(e);
  const child = e.entity_type !== e.record_type ? he.history.entities[e.entity_type] : null;
  const link = LINKS[e.record_type];
  const gone = e.action === "delete" && !child;
  const href = link && e.record_id && !gone ? (link.open ? `${link.path}?open=${e.record_id}` : link.path) : null;
  const expandable = n > 0;

  return (
    <div className={classes.entry} data-action={e.action} data-open={open || undefined}>
      <div className={`${classes.time} tabular`}>{fmtTime(e.created_at)}</div>
      <div className={classes.mark} style={{ ["--c" as string]: `var(--mantine-color-${COLORS[e.action]}-6)` }}>
        <Icon size={15} stroke={2} />
      </div>
      <div className={classes.main}>
        <div className={classes.what}>
          <span className={classes.type}>{he.audit.groups[e.record_type] ?? e.record_type}</span>
          <span className={classes.name}>{name ?? (gone ? he.audit.deleted : "—")}</span>
          {href && (
            <Tooltip label={he.audit.open} withArrow>
              <ActionIcon component={Link} to={href} variant="subtle" color="gray" size="sm" aria-label={he.audit.open}>
                <IconExternalLink size={15} />
              </ActionIcon>
            </Tooltip>
          )}
        </div>
        <div className={classes.how}>
          <span className={classes.verb} style={{ color: `var(--mantine-color-${COLORS[e.action]}-7)` }}>
            {he.history[e.action]}
            {child && ` · ${child}`}
          </span>
          {e.message && <span>{he.history.messages[e.message] ?? e.message}</span>}
          {expandable && (
            <button type="button" className={classes.toggle} onClick={onToggle} aria-expanded={open}>
              {he.audit.changed(n)}
              <IconChevronDown size={14} className={classes.chev} />
            </button>
          )}
        </div>
        {open && (
          <div className={classes.changes}>
            <ChangeRows entry={e} refs={refs} />
          </div>
        )}
      </div>
      <div className={classes.who}>
        <span className={classes.user}>{e.user_name ?? he.history.system_user}</span>
        {e.shift_label && <span className={classes.shift}>{e.shift_label}</span>}
      </div>
    </div>
  );
}
