import { useEffect, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { Center, Loader, Tooltip } from "@mantine/core";
import { useQuery } from "@tanstack/react-query";
import {
  IconAlertTriangle,
  IconArrowsExchange,
  IconBolt,
  IconChevronLeft,
  IconDeviceDesktopAnalytics,
  IconHourglass,
  IconTool,
} from "@tabler/icons-react";
import { api, type Dashboard, type DashboardHandover, type DashboardOutage, type Shift, type Work } from "../../api";
import { OperatorAvatar } from "../../components/OperatorAvatar";
import { fmtTime, fmtTimeSec } from "../../format";
import { he } from "../../he";
import { IncidentBadge, Subject, ageLevel, elapsed, shortWhen } from "../incidents/shared";
import inc from "../incidents/Incidents.module.css";
import { ApprovalProgress, StatusBadge, dateRange, hhmm } from "../works/shared";
import classes from "./Dashboard.module.css";

function useNow(intervalMs = 30_000) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(t);
  }, [intervalMs]);
  return now;
}

/** "3:05" hours:minutes left until `iso`. */
function left(iso: string, now: number) {
  const mins = Math.max(0, Math.ceil((new Date(iso).getTime() - now) / 60_000));
  return `${Math.floor(mins / 60)}:${String(mins % 60).padStart(2, "0")}`;
}

/** Share of [from, to] already behind us, 0..1. */
function progress(from: string, to: string, now: number) {
  const a = new Date(from).getTime();
  const b = new Date(to).getTime();
  return b > a ? Math.min(1, Math.max(0, (now - a) / (b - a))) : 0;
}

const Hours = ({ from, to }: { from: string; to: string }) => (
  <span dir="ltr" className="tabular">
    {fmtTime(from)}–{fmtTime(to)}
  </span>
);

export function DashboardPage() {
  const now = useNow();
  const { data, isLoading, dataUpdatedAt } = useQuery({
    queryKey: ["dashboard"],
    queryFn: () => api<Dashboard>("/dashboard"),
    refetchInterval: 30_000,
  });

  if (isLoading || !data)
    return (
      <Center p="xl">
        <Loader />
      </Center>
    );

  return (
    <div className={classes.page}>
      <WatchBand data={data} now={now} />

      <div className={classes.grid}>
        <Panel
          area="incidents"
          icon={IconAlertTriangle}
          title={he.dashboard.incidents}
          count={data.incidents_open.length}
          to="/incidents"
          tone={data.incidents_open.some((i) => ageLevel(i.opened_at, now) === "stale") ? "alert" : undefined}
        >
          {data.incidents_open.length ? (
            <ul className={classes.list}>
              {data.incidents_open.map((i) => (
                <li key={i.id}>
                  <Link to={`/incidents?open=${i.id}`} className={classes.item}>
                    <div className={classes.itemTop}>
                      <span className={inc.age} data-level={ageLevel(i.opened_at, now)}>
                        {elapsed(i.opened_at, null, now)}
                      </span>
                      <IncidentBadge status={i.status} size="sm" />
                    </div>
                    <div className={classes.itemTitle}>{i.description}</div>
                    <Subject incident={i} />
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <Empty>{he.dashboard.incidentsNone}</Empty>
          )}
        </Panel>

        <Panel area="works" icon={IconTool} title={he.dashboard.works} count={data.works_today.length + data.works_tomorrow.length} to="/works">
          <DayGroup label={he.dashboard.today} works={data.works_today} empty={he.dashboard.worksNone} today />
          <DayGroup label={he.dashboard.tomorrow} works={data.works_tomorrow} empty={he.dashboard.worksNoneTomorrow} />
        </Panel>

        <Panel area="outages" icon={IconBolt} title={he.dashboard.outages} count={data.outages_active.length} to="/works">
          {data.outages_active.length ? (
            <ul className={classes.list}>
              {data.outages_active.map((o) => (
                <OutageItem key={o.id} o={o} now={now} active />
              ))}
            </ul>
          ) : (
            <Empty>{he.dashboard.outagesNone}</Empty>
          )}
          {data.outages_upcoming.length > 0 && (
            <>
              <div className={classes.sub}>{he.dashboard.upcoming}</div>
              <ul className={classes.list}>
                {data.outages_upcoming.map((o) => (
                  <OutageItem key={o.id} o={o} now={now} />
                ))}
              </ul>
            </>
          )}
        </Panel>

        <Panel area="pending" icon={IconHourglass} title={he.dashboard.pending} count={data.works_pending.length} to="/works">
          {data.works_pending.length ? (
            <ul className={classes.list}>
              {data.works_pending.map((w) => (
                <li key={w.id}>
                  <Link to={`/works?open=${w.id}`} className={classes.item}>
                    <div className={classes.itemTop}>
                      <span className={`${classes.when} tabular`}>{dateRange(w)}</span>
                      <ApprovalProgress work={w} />
                    </div>
                    <div className={classes.itemTitle}>{w.purpose}</div>
                    <div className={classes.meta}>{w.sites.map((s) => s.site_name).join(", ")}</div>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <Empty>{he.dashboard.pendingNone}</Empty>
          )}
        </Panel>

        <Panel
          area="equipment"
          icon={IconDeviceDesktopAnalytics}
          title={he.dashboard.equipment}
          count={data.equipment_down.length}
          to="/descriptors/equipment"
          tone={data.equipment_down.length ? "alert" : undefined}
        >
          {data.equipment_down.length ? (
            <ul className={classes.list}>
              {data.equipment_down.map((e) => (
                <li key={e.id}>
                  <Link to={`/descriptors/equipment?open=${e.id}`} className={`${classes.item} ${classes.row}`}>
                    <span className={classes.downDot} aria-hidden />
                    <span className={classes.rowMain}>
                      <span className={classes.itemTitle}>
                        {e.type_name} <span className="tabular">{e.serial_number}</span>
                      </span>
                      <span className={classes.meta}>{e.unit_name}</span>
                    </span>
                    {e.down_since && (
                      <Tooltip label={shortWhen(e.down_since)}>
                        <span className={classes.since}>{he.dashboard.downFor(elapsed(e.down_since, null, now))}</span>
                      </Tooltip>
                    )}
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <Empty>{he.dashboard.equipmentNone}</Empty>
          )}
        </Panel>
      </div>

      <div className={classes.footer}>{he.dashboard.updated(fmtTimeSec(new Date(dataUpdatedAt)))}</div>
    </div>
  );
}

// ---------------------------------------------------------------- the watch band

function WatchBand({ data, now }: { data: Dashboard; now: number }) {
  return (
    <section className={classes.band}>
      <div className={classes.bandNow}>
        <div className={classes.bandLabel}>{he.dashboard.now}</div>
        {data.current_shifts.length ? (
          data.current_shifts.map((s) => <NowShift key={s.id} s={s} now={now} />)
        ) : (
          <div className={classes.bandEmpty}>{he.dashboard.noShift}</div>
        )}
      </div>

      <div className={classes.bandSide}>
        {data.next_shifts.length > 0 && (
          <div className={classes.bandBlock}>
            <div className={classes.bandLabel}>{he.dashboard.next}</div>
            {data.next_shifts.map((s) => (
              <div key={s.id} className={classes.nextShift}>
                <div className={classes.nextName}>
                  {s.type_name} <Hours from={s.starts_at} to={s.ends_at} />
                </div>
                <div className={classes.nextOps}>
                  {s.operators.length ? (
                    s.operators.map((o) => (
                      <span key={o.id} className={classes.nextOp}>
                        <OperatorAvatar person={o} size={28} ring="var(--mb-bar)" />
                        {o.full_name}
                      </span>
                    ))
                  ) : (
                    <span className={classes.bandMuted}>{he.dashboard.noOperators}</span>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
        <HandoverBlock pending={data.handover_pending} last={data.handover_last} />
      </div>
    </section>
  );
}

function NowShift({ s, now }: { s: Shift; now: number }) {
  const p = progress(s.starts_at, s.ends_at, now);
  return (
    <div className={classes.nowShift}>
      <div className={classes.nowHead}>
        <span className={classes.nowName}>{s.type_name}</span>
        <span className={classes.nowHours}>
          <Hours from={s.starts_at} to={s.ends_at} />
        </span>
        <span className={classes.nowLeft}>{he.dashboard.left(left(s.ends_at, now))}</span>
      </div>
      <div className={classes.track} role="progressbar" aria-valuenow={Math.round(p * 100)} aria-valuemin={0} aria-valuemax={100}>
        <span style={{ inlineSize: `${p * 100}%` }} />
      </div>
      <div className={classes.ops}>
        {s.operators.length ? (
          s.operators.map((o) => (
            <div key={o.id} className={classes.op}>
              <OperatorAvatar person={o} size={52} ring="var(--mb-bar)" />
              <div>
                <div className={classes.opName}>{o.full_name}</div>
                <div className={classes.opRank}>{o.rank}</div>
              </div>
            </div>
          ))
        ) : (
          <span className={classes.bandMuted}>{he.dashboard.noOperators}</span>
        )}
      </div>
    </div>
  );
}

function HandoverBlock({ pending, last }: { pending: DashboardHandover | null; last: DashboardHandover | null }) {
  let state: "draft" | "locked" | "completed" | "skipped" | "none" = "none";
  let text: ReactNode = he.dashboard.handoverNone;
  let extra: ReactNode = null;
  if (pending) {
    state = pending.locked ? "locked" : "draft";
    text = pending.locked
      ? he.dashboard.handoverLocked(fmtTime(pending.lock_ends_at))
      : he.dashboard.handoverDraft(fmtTime(pending.outgoing.ends_at));
    if (pending.items_open) extra = he.dashboard.handoverItems(pending.items_acknowledged, pending.items_open);
  } else if (last) {
    state = last.status === "skipped" ? "skipped" : "completed";
    text =
      last.status === "skipped"
        ? he.dashboard.handoverSkipped(`${last.outgoing.type_name} ${shortWhen(last.outgoing.starts_at)}`)
        : he.dashboard.handoverDone(last.completed_by_name ?? he.history.system_user, shortWhen(last.completed_at!));
  }
  return (
    <Link to="/handover" className={classes.handover} data-state={state}>
      <div className={classes.bandLabel}>
        <IconArrowsExchange size={15} />
        {he.dashboard.handover}
        {state !== "none" && <span className={classes.hoPhase}>{he.handover.phase[state]}</span>}
      </div>
      <div className={classes.hoText}>{text}</div>
      {extra && <div className={classes.bandMuted}>{extra}</div>}
    </Link>
  );
}

// ---------------------------------------------------------------- panels

function Panel({
  area,
  icon: Icon,
  title,
  count,
  to,
  tone,
  children,
}: {
  area: string;
  icon: typeof IconTool;
  title: string;
  count: number;
  to: string;
  tone?: "alert";
  children: ReactNode;
}) {
  return (
    <section className={classes.panel} style={{ gridArea: area }} data-tone={tone} data-empty={count === 0 || undefined}>
      <header className={classes.panelHead}>
        <Icon size={18} stroke={1.8} className={classes.panelIcon} />
        <h2 className={classes.panelTitle}>{title}</h2>
        <span className={`${classes.count} tabular`}>{count}</span>
        <Link to={to} className={classes.more} aria-label={`${he.dashboard.all}: ${title}`}>
          <IconChevronLeft size={18} />
        </Link>
      </header>
      <div className={classes.panelBody}>{children}</div>
    </section>
  );
}

const Empty = ({ children }: { children: ReactNode }) => <div className={classes.empty}>{children}</div>;

function DayGroup({ label, works, empty, today }: { label: string; works: Work[]; empty: string; today?: boolean }) {
  return (
    <>
      <div className={classes.sub} data-today={today || undefined}>
        {label}
      </div>
      {works.length ? (
        <ul className={classes.list}>
          {works.map((w) => (
            <li key={w.id}>
              <Link to={`/works?open=${w.id}`} className={`${classes.item} ${classes.row}`}>
                <span className={`${classes.when} tabular`} dir="ltr">
                  {hhmm(w.time_from)}–{hhmm(w.time_to)}
                </span>
                <span className={classes.rowMain}>
                  <span className={classes.itemTitle}>{w.purpose}</span>
                  <span className={classes.meta}>
                    {w.sites.map((s) => s.site_name).join(", ")} · {w.executor.full_name}
                  </span>
                </span>
                <StatusBadge status={w.status} size="sm" />
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <Empty>{empty}</Empty>
      )}
    </>
  );
}

function OutageItem({ o, now, active }: { o: DashboardOutage; now: number; active?: boolean }) {
  return (
    <li>
      <Link to={`/works?open=${o.work_id}`} className={classes.item}>
        <div className={classes.itemTop}>
          <span className={classes.itemTitle}>{o.outage_type_name}</span>
          <span className={`${classes.when} tabular`}>
            {active ? he.dashboard.until(fmtTime(o.ends_at)) : he.dashboard.from(shortWhen(o.starts_at))}
          </span>
        </div>
        <div className={classes.meta}>
          {o.site_names.join(", ")} · {o.purpose}
        </div>
        {active && (
          <div className={classes.outageTrack}>
            <span style={{ inlineSize: `${progress(o.starts_at, o.ends_at, now) * 100}%` }} />
          </div>
        )}
      </Link>
    </li>
  );
}
