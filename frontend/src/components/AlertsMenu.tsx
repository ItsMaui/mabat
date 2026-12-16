import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ActionIcon, Indicator, Popover, ScrollArea, Tooltip, UnstyledButton } from "@mantine/core";
import { useQuery } from "@tanstack/react-query";
import {
  IconAlertTriangle,
  IconBell,
  IconCircleArrowDown,
  IconCircleX,
  IconClockExclamation,
  IconHourglassHigh,
  IconPlugConnectedX,
} from "@tabler/icons-react";
import { api, type Alert, type AlertKind, type AlertsResponse } from "../api";
import { useMe } from "../auth";
import { fmtTime } from "../format";
import { he } from "../he";
import { elapsed, shortWhen } from "../pages/incidents/shared";
import classes from "./AlertsMenu.module.css";

export const ALERT_ICONS: Record<AlertKind, typeof IconBell> = {
  incident_stale: IconAlertTriangle,
  chazlash_passed: IconHourglassHigh,
  chazlash_soon: IconHourglassHigh,
  outage_soon: IconPlugConnectedX,
  work_unapproved: IconClockExclamation,
  work_rejected: IconCircleX,
  equipment_down: IconCircleArrowDown,
};

/** Where each alert's record opens (?open=<id>). */
export const ALERT_PATHS: Record<AlertKind, string> = {
  incident_stale: "/incidents",
  chazlash_passed: "/descriptors/supernova",
  chazlash_soon: "/descriptors/supernova",
  outage_soon: "/works",
  work_unapproved: "/works",
  work_rejected: "/works",
  equipment_down: "/descriptors/equipment",
};

/** The alert's moment in words, relative to now. */
export function alertWhen(a: Alert, now: number): string {
  const nowIso = new Date(now).toISOString();
  const future = new Date(a.at).getTime() > now;
  const span = future ? elapsed(nowIso, a.at) : elapsed(a.at, nowIso);
  switch (a.kind) {
    case "incident_stale":
      return he.alerts.openFor(span);
    case "chazlash_passed":
      return `${he.alerts.passedAgo(span)} · ${shortWhen(a.at)}`;
    case "chazlash_soon":
      return `${he.alerts.in(span)} · ${shortWhen(a.at)}`;
    case "outage_soon":
      return `${he.alerts.startsIn(span)} · ${fmtTime(a.at)}`;
    case "equipment_down":
      return he.alerts.downFor(span);
    default:
      return future ? `${he.alerts.startsIn(span)} · ${shortWhen(a.at)}` : he.alerts.shouldHaveStarted(span);
  }
}

const storageKey = (user: string) => `mabat-alerts-seen:${user}`;

function readSeen(user: string): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(storageKey(user)) ?? "[]") as string[]);
  } catch {
    return new Set();
  }
}

/** Bell in the top bar: live alerts (polled every minute), a count of the ones this user has not seen yet. */
export function AlertsMenu() {
  const { data: me } = useMe();
  const navigate = useNavigate();
  const [opened, setOpened] = useState(false);
  const [seen, setSeen] = useState<Set<string>>(new Set());
  const user = me?.username ?? "";
  useEffect(() => setSeen(readSeen(user)), [user]);

  const { data } = useQuery({
    queryKey: ["alerts"],
    queryFn: () => api<AlertsResponse>("/alerts"),
    refetchInterval: 60_000,
    enabled: Boolean(me),
  });
  const alerts = data?.alerts ?? [];
  const fresh = alerts.filter((a) => !seen.has(a.id));
  const urgent = fresh.some((a) => a.severity === "danger");

  // seen = what was on the list when it closed (alerts that went away are forgotten)
  const markSeen = () => {
    const ids = alerts.map((a) => a.id);
    localStorage.setItem(storageKey(user), JSON.stringify(ids));
    setSeen(new Set(ids));
  };
  const toggle = (o: boolean) => {
    if (!o && opened) markSeen();
    setOpened(o);
  };
  const now = Date.now();

  return (
    <Popover opened={opened} onChange={toggle} position="bottom-end" width={400} shadow="md" withArrow>
      <Popover.Target>
        <Tooltip label={he.alerts.bell(fresh.length)} disabled={opened}>
          <Indicator
            label={fresh.length}
            size={17}
            offset={6}
            color={urgent ? "red" : "orange"}
            disabled={!fresh.length}
            className={classes.indicator}
          >
            <ActionIcon
              variant="subtle"
              size="lg"
              className={`${classes.tool} ${fresh.length ? classes.ringing : ""}`}
              aria-label={he.alerts.bell(fresh.length)}
              onClick={() => toggle(!opened)}
            >
              <IconBell size={20} stroke={1.7} />
            </ActionIcon>
          </Indicator>
        </Tooltip>
      </Popover.Target>
      <Popover.Dropdown p={0}>
        <div className={classes.head}>
          <span className={classes.title}>{he.alerts.title}</span>
          {fresh.length > 0 && <span className={classes.count}>{he.alerts.newCount(fresh.length)}</span>}
          {fresh.length > 0 && (
            <UnstyledButton className={classes.markRead} onClick={markSeen}>
              {he.alerts.markRead}
            </UnstyledButton>
          )}
        </div>
        {!alerts.length ? (
          <div className={classes.empty}>{he.alerts.empty}</div>
        ) : (
          <ScrollArea.Autosize mah={460} type="auto">
            <div className={classes.list}>
              {alerts.map((a) => {
                const Icon = ALERT_ICONS[a.kind];
                return (
                  <UnstyledButton
                    key={a.id}
                    className={classes.item}
                    data-severity={a.severity}
                    data-new={!seen.has(a.id) || undefined}
                    onClick={() => {
                      toggle(false);
                      navigate(`${ALERT_PATHS[a.kind]}?open=${a.entity_id}`);
                    }}
                  >
                    <span className={classes.icon}>
                      <Icon size={17} stroke={1.8} />
                    </span>
                    <span className={classes.body}>
                      <span className={classes.kind}>{he.alerts.kinds[a.kind]}</span>
                      <span className={classes.what}>{a.title}</span>
                      {a.detail && <span className={classes.detail}>{a.detail}</span>}
                      <span className={`${classes.when} tabular`}>{alertWhen(a, now)}</span>
                    </span>
                  </UnstyledButton>
                );
              })}
            </div>
          </ScrollArea.Autosize>
        )}
      </Popover.Dropdown>
    </Popover>
  );
}
