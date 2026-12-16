import { useMemo, useState } from "react";
import { Button, Center, Chip, Group, Loader, ScrollArea, Select, Stack, Text, Title } from "@mantine/core";
import { DatePickerInput, type DatesRangeValue } from "@mantine/dates";
import { useQuery } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import { IconPlus, IconStairsUp } from "@tabler/icons-react";
import { api, type Person, type Site, type Work, type WorkStatus } from "../../api";
import { ExportButton } from "../../components/ExportButton";
import { OperatorAvatar } from "../../components/OperatorAvatar";
import type { XCol } from "../../export";
import { fmtDateTime, fmtDay, isoDay } from "../../format";
import { he } from "../../he";
import { useCan } from "../../auth";
import { toOptions, useList } from "../../hooks";
import { WorkDrawer } from "./WorkDrawer";
import { WorkForm } from "./WorkForm";
import {
  ACTIVE_STATUSES,
  ALL_STATUSES,
  ApprovalProgress,
  StatusBadge,
  crossesMidnight,
  dateRange,
  hhmm,
  whenTag,
} from "./shared";
import classes from "./Works.module.css";

export function WorksPage() {
  const can = useCan();
  const [range, setRange] = useState<DatesRangeValue>([null, null]);
  const [siteId, setSiteId] = useState<string | null>(null);
  const [executorId, setExecutorId] = useState<string | null>(null);
  const [statuses, setStatuses] = useState<string[]>(ACTIVE_STATUSES);
  const [searchParams] = useSearchParams();
  const [openId, setOpenId] = useState<string | null>(() => searchParams.get("open"));
  const [form, setForm] = useState<{ open: boolean; editing: Work | null }>({ open: false, editing: null });

  const params = new URLSearchParams();
  if (range[0]) params.set("date_from", isoDay(range[0]));
  if (range[1]) params.set("date_to", isoDay(range[1]));
  if (siteId) params.set("site_id", siteId);
  if (executorId) params.set("executor_id", executorId);
  statuses.forEach((s) => params.append("status", s));
  const qs = params.toString();

  const { data: works, isLoading } = useQuery({
    queryKey: ["works", "list", qs],
    queryFn: () => api<Work[]>(`/works?${qs}`),
    refetchInterval: 60_000,
    enabled: statuses.length > 0,
  });
  const { data: sites } = useList<Site>("/sites");
  const { data: people } = useList<Person>("/people");
  const filtered = Boolean(range[0] || siteId || executorId) || statuses.length !== ACTIVE_STATUSES.length;
  const list = statuses.length ? works : [];

  const statusChips = useMemo(
    () =>
      ALL_STATUSES.map((s) => (
        <Chip key={s} value={s} size="sm" variant="light">
          {he.works.status[s]}
        </Chip>
      )),
    [],
  );

  return (
    <Stack gap="md">
      <div className={classes.head}>
        <Title order={2} fz={24}>
          {he.works.title}
        </Title>
        {list && <span className={classes.count}>{he.common.rows(list.length)}</span>}
        <Group gap="sm" className={classes.newBtn}>
          <ExportButton name={he.works.title} cols={WORK_COLS} rows={list} />
          {can.edit && (
            <Button leftSection={<IconPlus size={18} />} onClick={() => setForm({ open: true, editing: null })}>
              {he.works.new}
            </Button>
          )}
        </Group>
      </div>

      <div className={classes.filters}>
        <DatePickerInput
          type="range"
          label={he.works.filters.dates}
          value={range}
          onChange={setRange}
          valueFormat="DD/MM/YYYY"
          locale="he"
          firstDayOfWeek={0}
          clearable
          allowSingleDateInRange
          w={250}
        />
        <Select
          label={he.works.filters.site}
          data={toOptions(sites, (s) => s.name)}
          value={siteId}
          onChange={setSiteId}
          searchable
          clearable
          w={180}
        />
        <Select
          label={he.works.filters.executor}
          data={toOptions(people, (p) => p.full_name)}
          value={executorId}
          onChange={setExecutorId}
          searchable
          clearable
          w={180}
        />
        <Stack gap={4}>
          <Text size="sm" fw={500}>
            {he.works.filters.status}
          </Text>
          <Chip.Group multiple value={statuses} onChange={setStatuses}>
            <Group gap={6}>{statusChips}</Group>
          </Chip.Group>
        </Stack>
        {filtered && (
          <Button
            variant="subtle"
            onClick={() => {
              setRange([null, null]);
              setSiteId(null);
              setExecutorId(null);
              setStatuses(ACTIVE_STATUSES);
            }}
          >
            {he.works.filters.clear}
          </Button>
        )}
      </div>

      <div className={classes.frame}>
        {isLoading && statuses.length ? (
          <Center p="xl">
            <Loader />
          </Center>
        ) : !list?.length ? (
          <div className={classes.empty}>{filtered ? he.works.none : he.works.noneAtAll}</div>
        ) : (
          <ScrollArea>
            <table className={classes.table} style={{ minWidth: 1000 }}>
              <thead>
                <tr>
                  <th style={{ width: 170 }}>{he.works.dates}</th>
                  <th>{he.works.purpose}</th>
                  <th>{he.works.sites}</th>
                  <th style={{ width: 190 }}>{he.works.executor}</th>
                  <th style={{ width: 210 }}>{he.works.approvers}</th>
                  <th style={{ width: 140 }}>{he.works.filters.status}</th>
                </tr>
              </thead>
              <tbody>
                {list.map((w) => (
                  <WorkRow key={w.id} work={w} onOpen={() => setOpenId(w.id)} />
                ))}
              </tbody>
            </table>
          </ScrollArea>
        )}
      </div>

      <WorkDrawer
        workId={openId}
        onClose={() => setOpenId(null)}
        onEdit={(w) => setForm({ open: true, editing: w })}
      />
      {form.open && (
        <WorkForm
          editing={form.editing}
          onClose={() => setForm({ open: false, editing: null })}
          onSaved={(w) => setOpenId(w.id)}
        />
      )}
    </Stack>
  );
}

function WorkRow({ work: w, onOpen }: { work: Work; onOpen: () => void }) {
  const tag = whenTag(w);
  const closed = w.status === "done" || w.status === "cancelled";
  const cls = [classes.row, tag === "today" ? classes.rowToday : "", closed ? classes.rowDone : ""].join(" ");
  return (
    <tr
      className={cls}
      onClick={onOpen}
      tabIndex={0}
      onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), onOpen())}
    >
      <td>
        <div className={classes.when}>
          {tag && (
            <span className={`${classes.tag} ${tag === "tomorrow" ? classes.tagTomorrow : ""}`}>
              {tag === "today" ? he.works.today : he.works.tomorrow}
            </span>
          )}
          <span className={`${classes.whenDates} tabular`}>{dateRange(w)}</span>
          <span className={classes.whenHours}>
            <span className="tabular">
              {hhmm(w.time_from)}–{hhmm(w.time_to)}
            </span>
            {crossesMidnight(w) && ` · ${he.works.crossesMidnight}`}
          </span>
        </div>
      </td>
      <td>
        <span className={classes.purpose}>{w.purpose}</span>
        {w.outages.length > 0 && (
          <Text size="xs" c="dimmed" mt={2}>
            {he.works.outages}: {w.outages.map((o) => o.outage_type_name).join(", ")}
          </Text>
        )}
      </td>
      <td>
        <div className={classes.sites}>
          {w.sites.map((s) => (
            <span key={s.site_id} className={classes.siteChip}>
              {s.site_name}
              {s.has_climbing && <IconStairsUp size={13} aria-label={he.works.climbing} />}
            </span>
          ))}
        </div>
      </td>
      <td>
        <Group gap={8} wrap="nowrap">
          <OperatorAvatar person={w.executor} size={26} />
          <Text size="sm" truncate>
            {w.executor.full_name}
          </Text>
        </Group>
      </td>
      <td>
        <ApprovalProgress work={w} />
      </td>
      <td>
        <StatusBadge status={w.status as WorkStatus} />
      </td>
    </tr>
  );
}

const hm = (t: string) => t.slice(0, 5);
const WORK_COLS: XCol<Work>[] = [
  { header: he.works.purpose, value: (w) => w.purpose },
  { header: he.works.dates, value: (w) => (w.date_from === w.date_to ? fmtDay(w.date_from) : `${fmtDay(w.date_from)}–${fmtDay(w.date_to)}`) },
  { header: he.works.hours, value: (w) => `${hm(w.time_from)}–${hm(w.time_to)}` },
  {
    header: he.works.sites,
    value: (w) =>
      w.sites.map((s) => (s.has_climbing ? `${s.site_name} (${he.works.climbing} ${s.climb_height_m ?? ""}מ')` : s.site_name)).join(", "),
  },
  {
    header: he.works.outages,
    value: (w) => w.outages.map((o) => `${o.outage_type_name} ${fmtDateTime(o.starts_at)}–${fmtDateTime(o.ends_at)}`).join("; "),
  },
  { header: he.works.executor, value: (w) => `${w.executor.rank} ${w.executor.full_name}` },
  { header: he.works.filters.status, value: (w) => he.works.status[w.status] },
  {
    header: he.works.approvers,
    value: (w) => w.approvals.map((a) => `${a.unit_name}: ${he.enums.status[a.status] ?? a.status}`).join(", "),
  },
];
