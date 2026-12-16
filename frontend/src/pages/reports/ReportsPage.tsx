import { useState, type ReactNode } from "react";
import { Center, Loader, SegmentedControl, Stack, Table, Title } from "@mantine/core";
import { DatePickerInput, type DatesRangeValue } from "@mantine/dates";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { IconArrowDownRight, IconArrowUpRight } from "@tabler/icons-react";
import { api, type Report, type ReportKpis, type WorkStatus } from "../../api";
import { RankBars } from "../../components/charts/RankBars";
import { SegmentBar, type Segment } from "../../components/charts/SegmentBar";
import { TrendChart } from "../../components/charts/TrendChart";
import { ExportButton } from "../../components/ExportButton";
import { describeError } from "../../errors";
import type { XCol } from "../../export";
import { addDays, fmtDay, fmtDayShort, isoDay, localParts } from "../../format";
import { he } from "../../he";
import list from "../works/Works.module.css";
import classes from "./Reports.module.css";

const T = he.reports;
type Preset = "7" | "30" | "90" | "month" | "custom";

function presetRange(p: Exclude<Preset, "custom">): [string, string] {
  const today = localParts(new Date()).date;
  if (p === "month") return [`${today.slice(0, 8)}01`, today];
  return [addDays(today, 1 - Number(p)), today];
}

// part-to-whole order: what happened first, then what is still on its way, then cancelled
const WORK_ORDER: WorkStatus[] = ["done", "in_progress", "approved", "pending_approval", "draft", "cancelled"];
// cancelled is "other", in neutral gray, not a hue that could read as good or bad
const WORK_COLORS = ["var(--s1)", "var(--s2)", "var(--s3)", "var(--s4)", "var(--s5)", "var(--neutral)"];

const periodLabel = (g: Report["granularity"], start: string) =>
  g === "month" ? `${start.slice(5, 7)}/${start.slice(0, 4)}` : fmtDayShort(start);
const periodTitle = (g: Report["granularity"], start: string) =>
  g === "month" ? `${start.slice(5, 7)}/${start.slice(0, 4)}` : g === "week" ? T.trend.weekOf(fmtDay(start)) : fmtDay(start);

export function ReportsPage() {
  const [preset, setPreset] = useState<Preset>("30");
  const [custom, setCustom] = useState<DatesRangeValue>([null, null]);
  const [from, to] =
    preset === "custom"
      ? custom[0] && custom[1]
        ? [isoDay(custom[0]), isoDay(custom[1])]
        : [null, null]
      : presetRange(preset);

  const { data, isLoading, isFetching, error } = useQuery({
    queryKey: ["reports", from, to],
    queryFn: () => api<Report>(`/reports?date_from=${from}&date_to=${to}`),
    enabled: Boolean(from && to),
    placeholderData: keepPreviousData, // keep the frame while a new range loads
  });

  return (
    <Stack gap="md">
      <div className={list.head}>
        <Title order={2} fz={24}>
          {T.title}
        </Title>
        {data && <span className={list.count}>{T.rangeLabel(fmtDay(data.date_from), fmtDay(data.date_to))}</span>}
      </div>

      <div className={classes.filters}>
        <SegmentedControl
          value={preset}
          onChange={(v) => setPreset(v as Preset)}
          data={(["7", "30", "90", "month", "custom"] as const).map((k) => ({ value: k, label: T.presets[k] }))}
        />
        {preset === "custom" && (
          <DatePickerInput
            type="range"
            aria-label={T.range}
            placeholder={T.range}
            value={custom}
            onChange={setCustom}
            valueFormat="DD/MM/YYYY"
            locale="he"
            firstDayOfWeek={0}
            maxDate={new Date()}
            w={250}
          />
        )}
        {data && !hasPrevious(data.previous) && <span className={classes.loading}>{T.noPrevious}</span>}
        {isFetching && data && <span className={classes.loading}>{T.loading}</span>}
      </div>

      {error ? (
        <div className={list.empty}>{describeError(error).message}</div>
      ) : isLoading || !data ? (
        <Center p="xl">{from ? <Loader /> : null}</Center>
      ) : (
        <div className={classes.body} data-stale={isFetching || undefined}>
          <Kpis cur={data.kpis} prev={data.previous} />
          <div className={classes.grid}>
            <TrendCard r={data} />
            <SitesCard r={data} />
            <EquipmentCard r={data} />
            <WorksCard r={data} />
            <OutagesCard r={data} />
            <OperatorsCard r={data} />
          </div>
        </div>
      )}
    </Stack>
  );
}

// ------------------------------------------------------------------ KPI tiles
const hasPrevious = (prev: ReportKpis) =>
  prev.incidents_opened + prev.incidents_closed + prev.works > 0 || prev.open_at_end > 0;

function Kpis({ cur, prev }: { cur: ReportKpis; prev: ReportKpis }) {
  const hasPrev = hasPrevious(prev);
  const hours = (h: number | null) => (h === null ? "—" : T.hours(h));
  const tiles: { label: string; value: string; diff: number | null; diffText: (d: number) => string; good: "up" | "down" }[] = [
    { label: T.kpi.incidentsOpened, value: String(cur.incidents_opened), diff: cur.incidents_opened - prev.incidents_opened, diffText: (d) => String(Math.abs(d)), good: "down" },
    {
      label: T.kpi.medianClose,
      value: hours(cur.median_close_hours),
      diff: cur.median_close_hours !== null && prev.median_close_hours !== null ? cur.median_close_hours - prev.median_close_hours : null,
      diffText: (d) => T.hours(Math.abs(d)),
      good: "down",
    },
    { label: T.kpi.openAtEnd, value: String(cur.open_at_end), diff: cur.open_at_end - prev.open_at_end, diffText: (d) => String(Math.abs(d)), good: "down" },
    { label: T.kpi.worksDone, value: String(cur.works_done), diff: cur.works_done - prev.works_done, diffText: (d) => String(Math.abs(d)), good: "up" },
    { label: T.kpi.outageHours, value: T.hoursPlain(cur.outage_hours), diff: cur.outage_hours - prev.outage_hours, diffText: (d) => T.hoursPlain(Math.abs(d)), good: "down" },
    {
      label: T.kpi.availability,
      value: cur.availability === null ? "—" : T.percent(cur.availability),
      diff: cur.availability !== null && prev.availability !== null ? cur.availability - prev.availability : null,
      diffText: (d) => `${(Math.abs(d) * 100).toFixed(1)} נק'`,
      good: "up",
    },
  ];
  return (
    <div className={classes.kpis} data-no-prev={!hasPrev || undefined}>
      {tiles.map((t) => {
        const d = hasPrev ? t.diff : null;
        const tone = !d ? "flat" : (d > 0) === (t.good === "up") ? "good" : "bad";
        const Arrow = d && d > 0 ? IconArrowUpRight : IconArrowDownRight;
        return (
          <div key={t.label} className={classes.kpi}>
            <span className={classes.kpiLabel}>{t.label}</span>
            <span className={classes.kpiValue}>{t.value}</span>
            <span className={classes.kpiDelta} data-tone={tone}>
              {d === null ? (
                "—"
              ) : d === 0 || Math.abs(d) < 1e-9 ? (
                `${T.same} ${T.vsPrevious}`
              ) : (
                <>
                  <Arrow size={14} stroke={2.2} />
                  <span className="tabular">{t.diffText(d)}</span> {T.vsPrevious}
                </>
              )}
            </span>
          </div>
        );
      })}
    </div>
  );
}

// ------------------------------------------------------------------ cards
/** A report card: title, what it counts, a chart / table switch and an Excel export of its rows. */
function Card<R>({
  title,
  sub,
  wide,
  rows,
  cols,
  chart,
}: {
  title: string;
  sub: string;
  wide?: boolean;
  rows: R[];
  cols: XCol<R>[];
  chart: ReactNode;
}) {
  const [view, setView] = useState<"chart" | "table">("chart");
  return (
    <section className={classes.card} data-wide={wide || undefined} aria-label={title}>
      <header className={classes.cardHead}>
        <div className={classes.cardTitles}>
          <h3 className={classes.cardTitle}>{title}</h3>
          <span className={classes.cardSub}>{sub}</span>
        </div>
        <SegmentedControl
          size="xs"
          value={view}
          onChange={(v) => setView(v as "chart" | "table")}
          data={[
            { value: "chart", label: T.chart },
            { value: "table", label: T.table },
          ]}
        />
        <ExportButton name={title} cols={cols} rows={rows} />
      </header>
      <div className={classes.cardBody}>
        {!rows.length ? (
          <div className={classes.empty}>{T.empty}</div>
        ) : view === "chart" ? (
          chart
        ) : (
          <DataTable rows={rows} cols={cols} />
        )}
      </div>
    </section>
  );
}

function DataTable<R>({ rows, cols }: { rows: R[]; cols: XCol<R>[] }) {
  return (
    <Table.ScrollContainer minWidth={300} mah={340}>
      <Table striped verticalSpacing={4} fz="sm" stickyHeader>
        <Table.Thead>
          <Table.Tr>
            {cols.map((c) => (
              <Table.Th key={c.header}>{c.header}</Table.Th>
            ))}
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {rows.map((r, i) => (
            <Table.Tr key={i}>
              {cols.map((c) => (
                <Table.Td key={c.header} className={typeof c.value(r) === "number" ? "tabular" : undefined}>
                  {c.value(r) ?? "—"}
                </Table.Td>
              ))}
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
    </Table.ScrollContainer>
  );
}

const anyIncidents = (r: Report) => r.incidents_series.some((b) => b.opened || b.closed);

function TrendCard({ r }: { r: Report }) {
  const rows = anyIncidents(r) ? r.incidents_series : [];
  const cols: XCol<Report["incidents_series"][number]>[] = [
    { header: T.trend.period, value: (b) => periodTitle(r.granularity, b.start) },
    { header: T.trend.opened, value: (b) => b.opened },
    { header: T.trend.closed, value: (b) => b.closed },
  ];
  return (
    <Card
      title={T.trend.title}
      sub={T.trend.sub[r.granularity]}
      wide
      rows={rows}
      cols={cols}
      chart={
        <TrendChart
          ariaLabel={`${T.trend.title}, ${T.trend.sub[r.granularity]}`}
          labels={r.incidents_series.map((b) => periodLabel(r.granularity, b.start))}
          titles={r.incidents_series.map((b) => periodTitle(r.granularity, b.start))}
          series={[
            { name: T.trend.opened, color: "var(--s1)", values: r.incidents_series.map((b) => b.opened) },
            { name: T.trend.closed, color: "var(--s2)", values: r.incidents_series.map((b) => b.closed) },
          ]}
        />
      }
    />
  );
}

function SitesCard({ r }: { r: Report }) {
  type Row = Report["incidents_by_site"][number];
  const name = (s: Row) => s.site_name ?? T.sites.noSite;
  const median = (s: Row) => (s.median_hours === null ? "—" : T.hours(s.median_hours));
  const cols: XCol<Row>[] = [
    { header: T.sites.site, value: name },
    { header: T.sites.opened, value: (s) => s.opened },
    { header: T.sites.stillOpen, value: (s) => s.still_open },
    { header: T.sites.median, value: median },
  ];
  return (
    <Card
      title={T.sites.title}
      sub={T.sites.sub}
      rows={r.incidents_by_site}
      cols={cols}
      chart={
        <RankBars
          rows={r.incidents_by_site.map((s) => ({
            id: s.site_id ?? "none",
            label: name(s),
            value: s.opened,
            valueText: String(s.opened),
            tip: [`${T.sites.stillOpen}: ${s.still_open}`, `${T.sites.median}: ${median(s)}`],
          }))}
        />
      }
    />
  );
}

function WorksCard({ r }: { r: Report }) {
  const total = Object.values(r.works_by_status).reduce((a, b) => a + b, 0);
  const rows = WORK_ORDER.filter((s) => r.works_by_status[s]).map((s) => ({ status: s, n: r.works_by_status[s] }));
  const parts: Segment[] = WORK_ORDER.map((s, i) => ({
    key: s,
    name: he.works.status[s],
    value: r.works_by_status[s] ?? 0,
    color: WORK_COLORS[i],
    darkText: i === 3,
  }));
  const share = (n: number) => `${Math.round((n / total) * 100)}%`;
  return (
    <Card
      title={T.works.title}
      sub={T.works.sub}
      rows={rows}
      cols={[
        { header: T.works.status, value: (x) => he.works.status[x.status] },
        { header: T.works.count, value: (x) => x.n },
        { header: T.works.share, value: (x) => share(x.n) },
      ]}
      chart={<SegmentBar parts={parts} tipText={(p) => `${p.name}: ${p.value} (${share(p.value)})`} />}
    />
  );
}

function OutagesCard({ r }: { r: Report }) {
  type Row = Report["outages_by_type"][number];
  return (
    <Card
      title={T.outages.title}
      sub={T.outages.sub}
      rows={r.outages_by_type}
      cols={[
        { header: T.outages.type, value: (o: Row) => o.name },
        { header: T.outages.count, value: (o: Row) => o.outages },
        { header: T.outages.hours, value: (o: Row) => o.hours },
      ]}
      chart={
        <RankBars
          rows={r.outages_by_type.map((o) => ({
            id: o.outage_type_id,
            label: o.name,
            value: o.hours,
            valueText: T.hoursPlain(o.hours),
            tip: [`${T.outages.count}: ${o.outages}`],
          }))}
        />
      }
    />
  );
}

function EquipmentCard({ r }: { r: Report }) {
  type Row = Report["equipment"][number];
  const down = r.equipment.filter((e) => e.down_hours > 0).sort((a, b) => b.down_hours - a.down_hours);
  return (
    <Card
      title={T.equipment.title}
      sub={T.equipment.sub}
      rows={r.equipment}
      cols={[
        { header: T.equipment.item, value: (e: Row) => e.label },
        { header: T.equipment.unit, value: (e: Row) => e.unit_name },
        { header: T.equipment.availability, value: (e: Row) => T.percent(e.availability) },
        { header: T.equipment.downHours, value: (e: Row) => e.down_hours },
        { header: T.equipment.downs, value: (e: Row) => e.downs },
      ]}
      chart={
        down.length ? (
          <RankBars
            rows={down.map((e) => ({
              id: e.equipment_id,
              label: e.label,
              sub: e.unit_name,
              value: e.down_hours,
              valueText: T.hours(e.down_hours),
              tip: [`${T.equipment.availability}: ${T.percent(e.availability)}`, `${T.equipment.downs}: ${e.downs}`],
              href: `/descriptors/equipment?open=${e.equipment_id}`,
            }))}
          />
        ) : (
          <div className={classes.empty}>{T.equipment.allUp}</div>
        )
      }
    />
  );
}

function OperatorsCard({ r }: { r: Report }) {
  type Row = Report["operators"][number];
  return (
    <Card
      wide
      title={T.operators.title}
      sub={T.operators.sub}
      rows={r.operators}
      cols={[
        { header: T.operators.name, value: (o: Row) => o.name },
        { header: T.operators.shifts, value: (o: Row) => o.shifts },
        { header: T.operators.hours, value: (o: Row) => o.hours },
        { header: T.operators.nights, value: (o: Row) => o.nights },
      ]}
      chart={
        <RankBars
          limit={10}
          rows={r.operators.map((o) => ({
            id: o.person_id,
            label: o.name,
            value: o.hours,
            valueText: T.hoursPlain(o.hours),
            tip: [`${T.operators.shifts}: ${o.shifts}`, `${T.operators.nights}: ${o.nights}`],
          }))}
        />
      }
    />
  );
}
