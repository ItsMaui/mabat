import { Badge } from "@mantine/core";
import { IconDeviceDesktopAnalytics, IconMapPin } from "@tabler/icons-react";
import type { Equipment, Incident, IncidentStatus } from "../../api";
import { fmtDayShort, fmtTime, localParts } from "../../format";
import { he } from "../../he";
import classes from "./Incidents.module.css";

export const OPEN_STATUSES: IncidentStatus[] = ["open", "in_progress", "waiting_external"];
export const ALL_STATUSES: IncidentStatus[] = [...OPEN_STATUSES, "closed"];

const STATUS_COLOR: Record<IncidentStatus, { color: string; variant: "light" | "filled" | "outline" }> = {
  open: { color: "red", variant: "filled" },
  in_progress: { color: "night", variant: "light" },
  waiting_external: { color: "sun", variant: "light" },
  closed: { color: "gray", variant: "outline" },
};

export function IncidentBadge({ status, size = "md" }: { status: IncidentStatus; size?: "sm" | "md" | "lg" }) {
  const c = STATUS_COLOR[status];
  return (
    <Badge color={c.color} variant={c.variant} size={size} radius="sm" fw={600}>
      {he.incidents.status[status]}
    </Badge>
  );
}

/** Elapsed time, compact: "45 דק'", "3:20 ש'", "2 ימים ו־4 ש'". */
export function elapsed(fromIso: string, toIso?: string | null, now = Date.now()): string {
  const ms = Math.max(0, (toIso ? new Date(toIso).getTime() : now) - new Date(fromIso).getTime());
  const mins = Math.floor(ms / 60_000);
  if (mins < 60) return he.incidents.ageMinutes(mins);
  const hours = Math.floor(mins / 60);
  if (hours < 24) return he.incidents.ageHours(hours, mins % 60);
  return he.incidents.ageDays(Math.floor(hours / 24), hours % 24);
}

/** Escalation level of an open incident's age: fresh < 4h, aging < 24h, stale beyond. */
export function ageLevel(fromIso: string, now = Date.now()): "fresh" | "aging" | "stale" {
  const h = (now - new Date(fromIso).getTime()) / 3_600_000;
  return h < 4 ? "fresh" : h < 24 ? "aging" : "stale";
}

/** "14:20" today, "14/12 14:20" otherwise. */
export function shortWhen(iso: string): string {
  const day = localParts(iso).date;
  return day === localParts(new Date()).date ? fmtTime(iso) : `${fmtDayShort(day)} ${fmtTime(iso)}`;
}

export const equipmentLabel = (e: Equipment) => `${e.type_name} ${e.serial_number}`;

export function Subject({ incident: i }: { incident: Incident }) {
  return (
    <div className={classes.subject}>
      {i.site && (
        <span className={classes.subjectItem}>
          <IconMapPin size={15} />
          {i.site.name}
        </span>
      )}
      {i.equipment && (
        <span className={classes.subjectItem}>
          <IconDeviceDesktopAnalytics size={15} />
          <span>{i.equipment.name}</span>
          {i.equipment.status === "down" && <span className={classes.downDot}>{he.enums.status.down}</span>}
        </span>
      )}
    </div>
  );
}

