import { Fragment, useMemo, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { Center, Chip, Group, Loader, SegmentedControl, Text, Tooltip } from "@mantine/core";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import {
  IconAlertTriangle,
  IconArrowDown,
  IconArrowUp,
  IconBolt,
  IconCircleCheck,
  IconNotebook,
  IconPlus,
  IconTool,
} from "@tabler/icons-react";
import { api, type IncidentStatus, type Timeline, type TimelineEvent, type TimelineEventType, type WorkStatus } from "../../api";
import { fmtDate, fmtDateTime, fmtMonth, fmtTime, localParts } from "../../format";
import { he } from "../../he";
import { IncidentBadge, elapsed } from "../../pages/incidents/shared";
import { StatusBadge } from "../../pages/works/shared";
import classes from "./Timeline.module.css";

const T = he.timeline;
const PERIODS = ["30", "90", "365"] as const;
type Group_ = "incidents" | "works" | "status" | "log";

const GROUP_OF: Record<TimelineEventType, Group_ | null> = {
  created: null,
  incident_opened: "incidents",
  incident_closed: "incidents",
  work: "works",
  outage: "works",
  status_up: "status",
  status_down: "status",
  log: "log",
};
const ICON: Record<TimelineEventType, typeof IconTool> = {
  created: IconPlus,
  incident_opened: IconAlertTriangle,
  incident_closed: IconCircleCheck,
  work: IconTool,
  outage: IconBolt,
  status_up: IconArrowUp,
  status_down: IconArrowDown,
  log: IconNotebook,
};

function href(e: TimelineEvent): string | null {
  if (!e.ref_id) return null;
  if (e.ref_kind === "incidents") return `/incidents?open=${e.ref_id}`;
  if (e.ref_kind === "works") return `/works?open=${e.ref_id}`;
  if (e.ref_kind === "log") return "/log";
  return null;
}

const pct = (x: number) => `${(Math.floor(x * 1000) / 10).toLocaleString("he-IL", { maximumFractionDigits: 1 })}%`;

/** Equipment status over the period: green up, red down, proportional to time. */
function StatusStrip({ data }: { data: Timeline }) {
  const t0 = new Date(data.since).getTime();
  const span = new Date(data.until).getTime() - t0;
  if (!data.segments.length || span <= 0) return null;
  return (
    <div className={classes.stripWrap}>
      <div className={classes.strip} role="img" aria-label={T.stripLabel}>
        {data.segments.map((s) => {
          const a = new Date(s.start).getTime();
          const b = new Date(s.end).getTime();
          return (
            <Tooltip
              key={s.start}
              label={`${he.enums.status[s.status]} · ${fmtDateTime(s.start)} – ${fmtDateTime(s.end)} (${elapsed(s.start, s.end)})`}
            >
              <span
                className={classes.seg}
                data-status={s.status}
                style={{ insetInlineStart: `${((a - t0) / span) * 100}%`, width: `max(2px, ${((b - a) / span) * 100}%)` }}
              />
            </Tooltip>
          );
        })}
      </div>
      <div className={classes.stripAxis}>
        <span>{fmtDate(data.since)}</span>
        <span>{T.now}</span>
      </div>
    </div>
  );
}

function Stat({ label, value, tone }: { label: string; value: string; tone?: "bad" | "good" }) {
  return (
    <div className={classes.stat}>
      <span className={classes.statValue} data-tone={tone}>
        {value}
      </span>
      <span className={classes.statLabel}>{label}</span>
    </div>
  );
}

function Stats({ data }: { data: Timeline }) {
  const s = data.stats;
  const eq = data.kind === "equipment";
  return (
    <div className={classes.stats}>
      {eq && (
        <Stat
          label={T.stats.availability}
          value={s.availability == null ? "—" : pct(s.availability)}
          tone={s.availability != null && s.availability < 0.95 ? "bad" : undefined}
        />
      )}
      {eq && <Stat label={T.stats.downs} value={String(s.downs ?? 0)} />}
      {eq && <Stat label={T.stats.downHours} value={(s.down_hours ?? 0).toLocaleString("he-IL")} />}
      <Stat label={T.stats.incidents} value={String(s.incidents)} />
      <Stat label={T.stats.open} value={String(s.open_incidents)} tone={s.open_incidents ? "bad" : undefined} />
      <Stat
        label={T.stats.medianClose}
        value={s.median_close_hours == null ? "—" : s.median_close_hours.toLocaleString("he-IL")}
      />
      {!eq && <Stat label={T.stats.works} value={String(s.works)} />}
      {!eq && <Stat label={T.stats.outageHours} value={s.outage_hours.toLocaleString("he-IL")} />}
      <Stat label={T.stats.log} value={String(s.log_entries)} />
    </div>
  );
}

/** Parts of a details line, separated by " · "; a date range stays left to right inside the Hebrew line. */
function Parts({ parts }: { parts: (ReactNode | null)[] }) {
  const shown = parts.filter((p) => p !== null && p !== "");
  return (
    <>
      {shown.map((p, i) => (
        <Fragment key={i}>
          {i > 0 && " · "}
          {p}
        </Fragment>
      ))}
    </>
  );
}

const range = (a: string, b: string) => <bdi dir="ltr">{`${a} – ${b}`}</bdi>;

function Detail({ e }: { e: TimelineEvent }) {
  switch (e.type) {
    case "incident_closed":
      return <>{T.closedAfter(Number(e.detail).toLocaleString("he-IL", { maximumFractionDigits: 1 }))}</>;
    case "work":
      return (
        <Parts
          parts={[
            e.end ? range(fmtDateTime(e.at), fmtDateTime(e.end)) : null,
            e.by ? T.executor(e.by) : null,
            e.detail ? T.climb(e.detail) : null,
          ]}
        />
      );
    case "outage":
      return <Parts parts={[e.end ? range(fmtTime(e.at), fmtDateTime(e.end)) : null, e.detail]} />;
    case "log":
      return <Parts parts={[he.log.kinds[e.detail ?? ""] ?? null, e.by]} />;
    default:
      return e.by ? <>{e.by}</> : null;
  }
}

function Title_({ e, label }: { e: TimelineEvent; label: string }) {
  if (e.type === "created") return <>{T.created(label)}</>;
  if (e.type === "status_up") return <>{T.statusUp}</>;
  if (e.type === "status_down") return <>{T.statusDown}</>;
  return <>{e.title}</>;
}

function EventRow({ e, label, now }: { e: TimelineEvent; label: string; now: number }) {
  const Icon = ICON[e.type];
  const to = href(e);
  const planned = new Date(e.at).getTime() > now;
  const body = (
    <>
      <span className={classes.icon} data-type={e.type} data-important={e.important || undefined}>
        <Icon size={15} stroke={2} />
      </span>
      <div className={classes.body}>
        <div className={classes.line}>
          <span className={classes.kind}>{T.types[e.type]}</span>
          {planned && <span className={classes.planned}>{T.planned}</span>}
          {e.important && <span className={classes.planned}>{he.log.markImportant}</span>}
          <span className={classes.when}>
            <span dir="ltr">{fmtDateTime(e.at)}</span>
          </span>
        </div>
        <div className={classes.title}>
          <Title_ e={e} label={label} />
        </div>
        <div className={classes.detail}>
          <Detail e={e} />
        </div>
      </div>
      <div className={classes.badge}>
        {(e.type === "incident_opened" || e.type === "incident_closed") && e.status && (
          <IncidentBadge status={e.status as IncidentStatus} size="sm" />
        )}
        {(e.type === "work" || e.type === "outage") && e.status && <StatusBadge status={e.status as WorkStatus} size="sm" />}
      </div>
    </>
  );
  return to ? (
    <Link to={to} className={classes.event}>
      {body}
    </Link>
  ) : (
    <div className={classes.event}>{body}</div>
  );
}

/** Everything that happened at a site / to a piece of equipment (spec 4.18), for the descriptor drawer. */
export function TimelineTab({ kind, id }: { kind: "sites" | "equipment"; id: string }) {
  const [days, setDays] = useState<(typeof PERIODS)[number]>("90");
  const [groups, setGroups] = useState<string[]>([]);
  const { data, isFetching } = useQuery({
    queryKey: ["timeline", kind, id, days],
    queryFn: () => api<Timeline>(`/timeline/${kind}/${id}?days=${days}`),
    placeholderData: keepPreviousData,
  });
  const now = data ? new Date(data.until).getTime() : Date.now();
  const available = useMemo(
    () =>
      (["incidents", "works", "status", "log"] as const).filter((g) =>
        data?.events.some((e) => GROUP_OF[e.type] === g),
      ),
    [data],
  );
  const events = (data?.events ?? []).filter((e) => !groups.length || groups.includes(GROUP_OF[e.type] ?? ""));

  // month headings: the list is long over a year
  let lastMonth = "";

  return (
    <div className={classes.wrap} data-stale={isFetching || undefined}>
      <Group justify="space-between" wrap="nowrap">
        <SegmentedControl
          size="xs"
          value={days}
          onChange={(v) => setDays(v as typeof days)}
          data={PERIODS.map((p) => ({ value: p, label: T.periods[p] }))}
        />
        {data?.kind === "equipment" && data.status && (
          <Text size="sm" c="dimmed">
            <span className={classes.now} data-status={data.status}>
              {he.enums.status[data.status]}
            </span>
            {data.status_since && ` ${T.since(fmtDateTime(data.status_since), elapsed(data.status_since))}`}
          </Text>
        )}
      </Group>

      {!data ? (
        <Center p="xl">
          <Loader size="sm" />
        </Center>
      ) : (
        <>
          {data.kind === "equipment" && <StatusStrip data={data} />}
          <Stats data={data} />
          {available.length > 1 && (
            <Chip.Group multiple value={groups} onChange={setGroups}>
              <Group gap={6}>
                {available.map((g) => (
                  <Chip key={g} value={g} size="xs" variant="outline">
                    {T.groups[g]}
                  </Chip>
                ))}
              </Group>
            </Chip.Group>
          )}
          {events.length === 0 ? (
            <div className={classes.empty}>{T.empty}</div>
          ) : (
            <ol className={classes.events}>
              {events.map((e, i) => {
                const p = localParts(e.at);
                const month = p.date.slice(0, 7);
                const head = month !== lastMonth ? month : null;
                lastMonth = month;
                return (
                  <li key={`${e.type}-${e.ref_id ?? ""}-${e.at}-${i}`}>
                    {head && <div className={classes.month}>{fmtMonth(head)}</div>}
                    <EventRow e={e} label={data.label} now={now} />
                  </li>
                );
              })}
            </ol>
          )}
        </>
      )}
    </div>
  );
}
