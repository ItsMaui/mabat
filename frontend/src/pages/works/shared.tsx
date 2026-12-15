import { Badge, Tooltip } from "@mantine/core";
import type { ApprovalReason, Work, WorkStatus } from "../../api";
import { addDays, fmtDayShort, localParts } from "../../format";
import { he } from "../../he";
import classes from "./Works.module.css";

export const ACTIVE_STATUSES: WorkStatus[] = ["draft", "pending_approval", "approved", "in_progress"];
export const ALL_STATUSES: WorkStatus[] = [...ACTIVE_STATUSES, "done", "cancelled"];

const STATUS_COLOR: Record<WorkStatus, { color: string; variant: "light" | "filled" | "outline" }> = {
  draft: { color: "gray", variant: "light" },
  pending_approval: { color: "sun", variant: "light" },
  approved: { color: "teal", variant: "light" },
  in_progress: { color: "night", variant: "filled" },
  done: { color: "gray", variant: "outline" },
  cancelled: { color: "red", variant: "outline" },
};

export function StatusBadge({ status, size = "md" }: { status: WorkStatus; size?: "sm" | "md" | "lg" }) {
  const c = STATUS_COLOR[status];
  return (
    <Badge color={c.color} variant={c.variant} size={size} radius="sm" fw={600}>
      {he.works.status[status]}
    </Badge>
  );
}

/** "n/m approvals" with a segmented bar; red when someone rejected. */
export function ApprovalProgress({ work }: { work: Work }) {
  if (work.status === "draft" || !work.approvals_total) {
    return <span className={classes.muted}>{work.approvals_total ? he.works.approvalsProgress(0, work.approvals_total) : "—"}</span>;
  }
  return (
    <Tooltip
      label={work.approvals.map((a) => `${a.unit_name}: ${he.works.approval[a.status]}`).join(" | ")}
      multiline
      maw={320}
    >
      <span className={classes.progress}>
        <span className={classes.segments}>
          {work.approvals.map((a) => (
            <i key={a.approver_id} data-status={a.status} />
          ))}
        </span>
        <span className={work.has_rejection ? classes.rejected : classes.muted}>
          {work.has_rejection ? he.works.rejected : he.works.approvalsProgress(work.approvals_done, work.approvals_total)}
        </span>
      </span>
    </Tooltip>
  );
}

export function reasonText(r: ApprovalReason): string {
  if (r.trigger === "site") return he.works.reasonSite(r.name ?? "");
  if (r.trigger === "climbing") return he.works.reasonClimbing;
  return he.works.reasonOutage(r.name ?? "");
}

export const hhmm = (t: string) => t.slice(0, 5);

export const crossesMidnight = (w: Pick<Work, "time_from" | "time_to">) => hhmm(w.time_to) <= hhmm(w.time_from);

/** "16/12" or "16/12 – 18/12" */
export function dateRange(w: Pick<Work, "date_from" | "date_to">): string {
  return w.date_from === w.date_to ? fmtDayShort(w.date_from) : `${fmtDayShort(w.date_from)} – ${fmtDayShort(w.date_to)}`;
}

/** "היום" / "מחר" when the work runs today / tomorrow (Israel time). */
export function whenTag(w: Pick<Work, "date_from" | "date_to" | "status">): "today" | "tomorrow" | null {
  if (w.status === "done" || w.status === "cancelled") return null;
  const today = localParts(new Date()).date;
  const tomorrow = addDays(today, 1);
  if (w.date_from <= today && today <= w.date_to) return "today";
  if (w.date_from <= tomorrow && tomorrow <= w.date_to) return "tomorrow";
  return null;
}
