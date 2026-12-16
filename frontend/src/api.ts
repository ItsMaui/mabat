export class ApiError extends Error {
  constructor(public status: number, public detail: unknown) {
    super(typeof detail === "string" ? detail : `HTTP ${status}`);
  }
}

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`/api${path}`, {
    credentials: "same-origin",
    ...init,
    headers: { "Content-Type": "application/json", ...(init.headers ?? {}) },
  });
  if (!res.ok) {
    let detail: unknown = res.statusText;
    try {
      detail = (await res.json()).detail;
    } catch {
      /* not json */
    }
    throw new ApiError(res.status, detail);
  }
  return res.status === 204 ? (undefined as T) : res.json();
}

export const post = <T>(path: string, body?: unknown) =>
  api<T>(path, { method: "POST", body: body === undefined ? undefined : JSON.stringify(body) });
export const patch = <T>(path: string, body: unknown) => api<T>(path, { method: "PATCH", body: JSON.stringify(body) });
export const del = <T>(path: string) => api<T>(path, { method: "DELETE" });

export async function upload<T>(path: string, file: File): Promise<T> {
  const fd = new FormData();
  fd.append("file", file);
  const res = await fetch(`/api${path}`, { method: "POST", body: fd, credentials: "same-origin" });
  if (!res.ok) {
    let detail: unknown = res.statusText;
    try {
      detail = (await res.json()).detail;
    } catch {
      /* not json */
    }
    throw new ApiError(res.status, detail);
  }
  return res.json();
}

// ---- types (mirror backend/app/schemas.py) ----
export interface PersonBrief {
  id: string;
  full_name: string;
  rank: string;
  photo_url: string | null;
  color: string | null;
}
export interface Me {
  id: string;
  username: string;
  role: "viewer" | "editor" | "approver" | "admin";
  is_admin: boolean;
  person: PersonBrief;
}
export interface Shift {
  id: string;
  type_name: string;
  scheme_name: string;
  starts_at: string;
  ends_at: string;
  operators: PersonBrief[];
}
export interface CurrentShifts {
  current: Shift[];
  next: Shift[];
}

// ---- descriptors ----
export interface Row {
  id: string;
  is_active: boolean;
}
export interface Unit extends Row {
  name: string;
}
export interface Site extends Row {
  name: string;
  unit_id: string;
  unit_name: string;
  grid_ref: string;
}
export interface EquipmentType extends Row {
  name: string;
}
export interface Equipment extends Row {
  type_id: string;
  type_name: string;
  serial_number: string;
  grid_ref: string;
  status: "up" | "down";
  unit_id: string;
  unit_name: string;
  updated_at: string;
}
export interface Platform extends Row {
  name: string;
}
export interface SupernovaPackage extends Row {
  package_code: string;
  serial_number: string;
  platform_id: string;
  platform_name: string;
  kit_number: string | null;
  unit_id: string;
  unit_name: string;
  sub_unit: string | null;
  origin_unit_id: string | null;
  origin_unit_name: string | null;
  chazlash_at: string | null;
  is_permanent: boolean;
  is_on: boolean;
  grid_ref: string | null;
  updated_at: string;
}
export interface MapSettings {
  tile_url: string | null;
  max_zoom: number;
}
export interface Person extends Row {
  category: "shift_operator" | "other";
  full_name: string;
  rank: string;
  phone: string;
  personal_number: string;
  service: "regular" | "reserve";
  red_phone: string | null;
  color: string | null;
  photo_url: string | null;
  username: string | null;
  unit_id: string | null;
  unit_name: string | null;
  position: string | null;
  updated_at: string;
}
/** Phone book line that is not a person: a call center, duty desk or general line (spec 4.17). */
export interface Contact extends Row {
  name: string;
  unit_id: string | null;
  unit_name: string | null;
  phone: string | null;
  red_phone: string | null;
  notes: string | null;
  updated_at: string;
}
export interface PhonebookEntry {
  kind: "person" | "contact";
  id: string;
  name: string;
  rank: string | null;
  position: string | null;
  category: "shift_operator" | "other" | null;
  service: "regular" | "reserve" | null;
  unit_id: string | null;
  unit_name: string | null;
  phone: string | null;
  red_phone: string | null;
  notes: string | null;
  photo_url: string | null;
  color: string | null;
  approver_units: string[];
  on_shift: string[];
}
export interface Approver extends Row {
  unit_id: string;
  unit_name: string;
  contact_id: string;
  contact_name: string;
  contact_rank: string;
  contact_phone: string;
  contact_red_phone: string | null;
}
export interface OutageType extends Row {
  name: string;
}
export interface ApprovalRule extends Row {
  trigger: "site" | "climbing" | "outage_type";
  site_id: string | null;
  outage_type_id: string | null;
  approver_id: string;
  site_name: string | null;
  outage_type_name: string | null;
  approver_label: string;
}
export interface ShiftScheme extends Row {
  name: string;
}
export interface ShiftType extends Row {
  scheme_id: string;
  scheme_name: string;
  name: string;
  start_time: string; // "HH:MM:SS"
  end_time: string;
  sort_order: number;
}
export interface UserAdmin extends Row {
  person_id: string;
  person_name: string;
  person_rank: string;
  person_category: string;
  username: string;
  role: "viewer" | "editor" | "approver" | "admin";
  created_at: string;
}
export interface AuditEntry {
  id: number;
  entity_type: string;
  action: "insert" | "update" | "delete" | "system";
  changes: Record<string, unknown> | null;
  message: string | null;
  created_at: string;
  user_name: string | null;
  shift_label: string | null;
  shift_starts_at: string | null;
}
export interface AuditHistory {
  entries: AuditEntry[];
  refs: Record<string, string>;
}

// ---- shift board ----
export interface Constraint {
  id: string;
  person_id: string;
  person_name: string;
  starts_at: string;
  ends_at: string;
  reason: string | null;
}
export interface BoardColumn {
  shift_type_id: string;
  name: string;
  scheme_name: string;
  start_time: string;
  end_time: string;
}
export interface BoardShift {
  id: string;
  day: string;
  shift_type_id: string;
  starts_at: string;
  ends_at: string;
  operators: PersonBrief[];
  constraint_conflicts: Constraint[];
  has_handover: boolean;
}
export interface Board {
  week_start: string;
  days: string[];
  columns: BoardColumn[];
  shifts: BoardShift[];
  constraints: Constraint[];
  missing_days: string[];
}

export interface ScheduleRules {
  operators_per_shift: number;
  min_rest_hours: number;
  max_shifts_per_week: number;
  max_nights_per_week: number;
  max_hours_per_week: number;
}
export type PlanMode = "fill" | "replace";
export interface PlannedShift {
  shift_id: string;
  operators: PersonBrief[];
  changed: boolean;
  locked: boolean;
  unfilled: number;
}
export interface PlanLoad {
  person: PersonBrief;
  shifts: number;
  hours: number;
  nights: number;
  weekend: number;
}
export interface Plan {
  status: "optimal" | "feasible" | "infeasible";
  week_start: string;
  rules: ScheduleRules;
  shifts: PlannedShift[];
  load: PlanLoad[];
}

export type Resolution = "keep" | "replace" | "move";
export interface DayConflict {
  shift_id: string;
  type_name: string;
  day: string;
  starts_at: string;
  ends_at: string;
  operators: PersonBrief[];
  new_type_names: string[];
  can_replace: boolean;
}
export interface Adjustment {
  type_name: string;
  day: string;
  old_start: string;
  new_start: string;
}
export interface DaySchemePlan {
  to_create: string[];
  adjusted: Adjustment[];
  skipped_covered: string[];
  removed_shifts: number;
  removed_assignments: number;
  auto_removed: number;
  conflicts: DayConflict[];
}
export interface DaySchemeResult {
  created: number;
  removed_shifts: number;
  removed_assignments: number;
  removed_neighbors: number;
  moved_operators: number;
}

// ---- works (עבודות) ----
export type WorkStatus = "draft" | "pending_approval" | "approved" | "in_progress" | "done" | "cancelled";
export type ApprovalStatus = "pending" | "approved" | "rejected";

export interface ApprovalReason {
  trigger: "site" | "climbing" | "outage_type";
  name: string | null;
}

export interface ApproverRef {
  approver_id: string;
  unit_name: string;
  contact_name: string;
  contact_rank: string;
  contact_phone: string;
  reasons: ApprovalReason[];
}

export interface WorkApproval extends ApproverRef {
  status: ApprovalStatus;
  note: string | null;
  updated_by_name: string | null;
  updated_at: string | null;
}

export interface WorkSite {
  site_id: string;
  site_name: string;
  has_climbing: boolean;
  climb_height_m: number | null;
}

export interface WorkOutage {
  id: string;
  outage_type_id: string;
  outage_type_name: string;
  starts_at: string;
  ends_at: string;
}

export interface Work {
  id: string;
  purpose: string;
  date_from: string;
  date_to: string;
  time_from: string;
  time_to: string;
  executor: PersonBrief;
  status: WorkStatus;
  has_rejection: boolean;
  approvals_done: number;
  approvals_total: number;
  sites: WorkSite[];
  outages: WorkOutage[];
  approvals: WorkApproval[];
  created_at: string;
  updated_at: string;
}

export type IncidentStatus = "open" | "in_progress" | "waiting_external" | "closed";

export interface IncidentUpdate {
  id: string;
  body: string;
  author_name: string | null;
  created_at: string;
}

export interface Incident {
  id: string;
  site: { id: string; name: string } | null;
  equipment: { id: string; name: string; status: "up" | "down" } | null;
  description: string;
  status: IncidentStatus;
  opened_at: string;
  closed_at: string | null;
  opened_by_name: string | null;
  updates_count: number;
  last_update: IncidentUpdate | null;
}

export interface IncidentDetail extends Incident {
  updates: IncidentUpdate[];
  status_events: { old: IncidentStatus | null; new: IncidentStatus; author_name: string | null; at: string }[];
}

export type HandoverStatus = "pending" | "completed" | "skipped";
export interface HandoverItem {
  id: string;
  entity_type: "incident" | "work" | "outage" | "equipment" | "log_entry";
  entity_id: string;
  kind: string;
  summary: string;
  is_open: boolean;
  acknowledged: boolean;
  acknowledged_by_name: string | null;
  acknowledged_at: string | null;
}
export interface Handover {
  id: string;
  status: HandoverStatus;
  outgoing: Shift;
  incoming: Shift;
  outgoing_notes: string | null;
  generated_at: string;
  completed_at: string | null;
  completed_by_name: string | null;
  locks_at: string;
  lock_ends_at: string;
  locked: boolean;
  items: HandoverItem[];
}
export interface LockStatus {
  locked: boolean;
  lock_ends_at: string | null;
  pending: string[];
}

export interface LogEntry extends AuditEntry {
  entity_id: string | null;
  record_type: string;
  record_id: string | null;
  record_label: string | null;
}
export interface LogPage {
  entries: LogEntry[];
  refs: Record<string, string>;
  next_before: number | null;
}
export interface LogFilters {
  users: { id: string; name: string }[];
  shifts: { id: string; label: string; starts_at: string }[];
}

export interface DashboardOutage {
  id: string;
  work_id: string;
  purpose: string;
  outage_type_name: string;
  site_names: string[];
  starts_at: string;
  ends_at: string;
}
export interface DashboardHandover {
  id: string;
  status: "pending" | "completed" | "skipped";
  outgoing: Shift;
  incoming: Shift;
  completed_at: string | null;
  completed_by_name: string | null;
  items_open: number;
  items_acknowledged: number;
  locked: boolean;
  lock_ends_at: string;
}
export interface Dashboard {
  now: string;
  current_shifts: Shift[];
  next_shifts: Shift[];
  incidents_open: Incident[];
  works_today: Work[];
  works_tomorrow: Work[];
  works_pending: Work[];
  outages_active: DashboardOutage[];
  outages_upcoming: DashboardOutage[];
  equipment_down: { id: string; type_name: string; serial_number: string; unit_name: string; down_since: string | null }[];
  handover_pending: DashboardHandover | null;
  handover_last: DashboardHandover | null;
}

export type OrderFieldType = "text" | "date" | "select" | "textarea" | "section";
export interface OrderField {
  key: string;
  label: string;
  type: OrderFieldType;
  required: boolean;
  options: string[];
  banner: boolean;
}
export interface OrderTemplate {
  id: string;
  name: string;
  is_active: boolean;
  fields: OrderField[];
  logos: { right: string | null; left: string | null };
  orders_count: number;
}
export interface Order {
  id: string;
  template_id: string;
  template_name: string;
  title: string;
  content: Record<string, string>;
  created_by_name: string | null;
  created_at: string;
  updated_at: string;
}

export type AlertKind =
  | "incident_stale"
  | "chazlash_passed"
  | "chazlash_soon"
  | "outage_soon"
  | "work_unapproved"
  | "work_rejected"
  | "equipment_down";
export interface Alert {
  id: string;
  kind: AlertKind;
  severity: "danger" | "warning";
  entity_id: string;
  title: string;
  detail: string | null;
  at: string;
}
export interface AlertsResponse {
  now: string;
  alerts: Alert[];
}

export interface LuxuryItem {
  id: string;
  platform_id: string;
  platform_name: string;
  location: string | null;
  unit_id: string;
  unit_name: string;
  sub_unit: string | null;
  supernova_package_id: string | null;
  supernova_package_code: string | null;
  is_active: boolean;
  updated_at: string;
}

export interface ReportKpis {
  incidents_opened: number;
  incidents_closed: number;
  median_close_hours: number | null;
  open_at_end: number;
  works: number;
  works_done: number;
  outage_hours: number;
  availability: number | null;
}
export interface Report {
  date_from: string;
  date_to: string;
  granularity: "day" | "week" | "month";
  kpis: ReportKpis;
  previous: ReportKpis;
  incidents_series: { start: string; opened: number; closed: number }[];
  incidents_by_site: { site_id: string | null; site_name: string | null; opened: number; still_open: number; median_hours: number | null }[];
  works_by_status: Record<string, number>;
  outages_by_type: { outage_type_id: string; name: string; outages: number; hours: number }[];
  equipment: { equipment_id: string; label: string; unit_name: string; down_hours: number; downs: number; availability: number }[];
  operators: { person_id: string; name: string; color: string | null; shifts: number; hours: number; nights: number }[];
}

export type SearchKind =
  | "works" | "incidents" | "orders" | "people" | "contacts" | "sites" | "equipment" | "supernova" | "luxury"
  | "units";
export interface SearchHit {
  id: string;
  title: string;
  subtitle: string | null;
  status: string | null;
  at: string;
}
export interface SearchResponse {
  q: string;
  groups: { kind: SearchKind; hits: SearchHit[]; more: boolean }[];
}

export type LogKind = "event" | "report" | "call" | "instruction" | "note";
export interface OpsLogEntry {
  id: string;
  occurred_at: string;
  kind: LogKind;
  body: string;
  is_important: boolean;
  site: { id: string; name: string } | null;
  equipment: { id: string; name: string } | null;
  incident: { id: string; name: string } | null;
  work: { id: string; name: string } | null;
  shift: { id: string; label: string; name: string; starts_at: string } | null;
  author_name: string | null;
  created_at: string;
  edited: boolean;
}

export interface Backup {
  name: string;
  kind: "auto" | "manual" | "upload" | "before-restore";
  created_at: string;
  size: number;
  revision: string | null;
  rows: number;
  files: number;
}
export interface BackupsResponse {
  backups: Backup[];
  directory: string;
  auto_enabled: boolean;
  auto_at: string;
  keep_auto: number;
  revision: string | null;
}

// --- record timeline (spec 4.18) ---
export type TimelineEventType =
  | "created" | "incident_opened" | "incident_closed" | "work" | "outage" | "status_up" | "status_down" | "log";
export interface TimelineEvent {
  at: string;
  end: string | null;
  type: TimelineEventType;
  title: string;
  detail: string | null;
  status: string | null;
  ref_kind: "incidents" | "works" | "log" | null;
  ref_id: string | null;
  by: string | null;
  important: boolean;
}
export interface Timeline {
  kind: "sites" | "equipment";
  id: string;
  label: string;
  since: string;
  until: string;
  stats: {
    incidents: number;
    open_incidents: number;
    median_close_hours: number | null;
    works: number;
    outage_hours: number;
    log_entries: number;
    availability: number | null;
    down_hours: number | null;
    downs: number | null;
  };
  status: "up" | "down" | null;
  status_since: string | null;
  segments: { start: string; end: string; status: "up" | "down" }[];
  events: TimelineEvent[];
}
