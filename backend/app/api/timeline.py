"""Record timeline (ציר זמן, spec 4.18): everything that happened at one site or to one piece of equipment
over a period, in one list, with its figures: incidents, works and their outages, status changes, operations
log entries. Computed live from the data, nothing stored. The field-by-field edit history stays in the
audit tab."""
import statistics
import uuid
from datetime import datetime, timedelta
from typing import Literal

from fastapi import APIRouter, Query, status
from pydantic import BaseModel
from sqlalchemy import or_, select, text

from app.api.incidents import equipment_label
from app.config import TZ
from app.deps import CurrentUser, DbSession
from app.errors import api_error
from app.models import Equipment, Incident, LogEntry, Site, Work, WorkOutage, WorkSite

router = APIRouter(prefix="/timeline", tags=["timeline"])

OUTAGE_STATUSES = ("approved", "in_progress", "done")  # outages that happened (or are planned to)

EventType = Literal["created", "incident_opened", "incident_closed", "work", "outage", "status_up", "status_down",
                    "log"]


class Event(BaseModel):
    at: datetime
    end: datetime | None = None
    type: EventType
    title: str                       # data text: description, purpose, outage type, log entry
    detail: str | None = None        # data text
    status: str | None = None        # an enum value of the linked record
    ref_kind: Literal["incidents", "works", "log"] | None = None
    ref_id: uuid.UUID | None = None
    by: str | None = None            # who did it (full name), when known
    important: bool = False


class Segment(BaseModel):
    start: datetime
    end: datetime
    status: Literal["up", "down"]


class Stats(BaseModel):
    incidents: int                   # opened in the period
    open_incidents: int              # open now (whenever opened)
    median_close_hours: float | None  # of the incidents closed in the period
    works: int                       # overlapping the period (planned ones included), cancelled excluded
    outage_hours: float              # of approved / in-progress / done works, inside the period up to now
    log_entries: int
    availability: float | None = None  # equipment: 1 - down time / observed time
    down_hours: float | None = None
    downs: int | None = None


class TimelineOut(BaseModel):
    kind: str
    id: uuid.UUID
    label: str
    since: datetime
    until: datetime
    stats: Stats
    status: str | None               # equipment: up / down now
    status_since: datetime | None
    segments: list[Segment]          # equipment: status over the period (oldest first)
    events: list[Event]              # newest first (planned ones on top)


def _hours(td: timedelta) -> float:
    return td.total_seconds() / 3600


def _work_window(w: Work) -> tuple[datetime, datetime]:
    start = datetime.combine(w.date_from, w.time_from, TZ)
    end_day = w.date_to + timedelta(days=1) if w.time_to <= w.time_from else w.date_to
    return start, datetime.combine(end_day, w.time_to, TZ)


def _status_changes(session, equipment_id: uuid.UUID) -> list[tuple[datetime, str, str | None]]:
    """(when, status, who) for each status the equipment took, oldest first (creation included)."""
    rows = session.execute(text("""
        SELECT a.created_at,
               CASE WHEN a.action = 'insert' THEN a.changes->>'status' ELSE a.changes->'status'->>'new' END,
               p.full_name
        FROM audit_log a LEFT JOIN users u ON u.id = a.user_id LEFT JOIN people p ON p.id = u.person_id
        WHERE a.entity_type = 'equipment' AND a.entity_id = :id
          AND (a.action = 'insert' OR (a.action = 'update' AND a.changes ? 'status'))
        ORDER BY a.created_at, a.id"""), {"id": str(equipment_id)}).all()
    return [(at, st, who) for at, st, who in rows if st in ("up", "down")]


def _segments(changes, current: str, created_at: datetime, since: datetime, now: datetime):
    """Status segments over [since, now], and the time the current status began."""
    events = list(changes) or [(created_at, current, None)]
    before = [st for at, st, _ in events if at <= since]
    state = before[-1] if before else None
    t = since
    out: list[Segment] = []
    for at, st, _ in events:
        if at <= since:
            continue
        if state is not None and at > t:
            out.append(Segment(start=t, end=at, status=state))
        state, t = st, at
    if state is not None and now > t:
        out.append(Segment(start=t, end=now, status=state))
    merged: list[Segment] = []
    for s in out:
        if merged and merged[-1].status == s.status:
            merged[-1].end = s.end
        else:
            merged.append(s)
    since_current = None
    for at, st, _ in reversed(events):
        if st != current:
            break
        since_current = at
    return merged, since_current


def _incident_events(incidents: list[Incident], since: datetime) -> list[Event]:
    out = []
    for i in incidents:
        where = " · ".join(x for x in (i.site.name if i.site else None,
                                       equipment_label(i.equipment) if i.equipment else None) if x)
        if i.opened_at >= since or i.status != "closed":
            out.append(Event(at=i.opened_at, type="incident_opened", title=i.description, detail=where or None,
                             status=i.status, ref_kind="incidents", ref_id=i.id,
                             by=i.opener.person.full_name if i.opener else None))
        if i.closed_at and i.closed_at >= since:
            out.append(Event(at=i.closed_at, end=None, type="incident_closed", title=i.description,
                             detail=f"{_hours(i.closed_at - i.opened_at):.1f}", status=i.status,
                             ref_kind="incidents", ref_id=i.id))
    return out


def _log_events(entries: list[LogEntry]) -> list[Event]:
    return [Event(at=e.occurred_at, type="log", title=e.body, detail=e.kind, ref_kind="log", ref_id=e.id,
                  by=e.author.person.full_name if e.author else None, important=e.is_important) for e in entries]


@router.get("/{kind}/{record_id}", response_model=TimelineOut)
def timeline(kind: Literal["sites", "equipment"], record_id: uuid.UUID, _: CurrentUser, session: DbSession,
             days: int = Query(90, ge=1, le=3650)) -> TimelineOut:
    model = Site if kind == "sites" else Equipment
    record = session.get(model, record_id)
    if record is None:
        raise api_error(status.HTTP_404_NOT_FOUND, "not_found")
    now = datetime.now(TZ)
    since = now - timedelta(days=days)
    events: list[Event] = []
    created = session.execute(text("""
        SELECT a.created_at, p.full_name FROM audit_log a
        LEFT JOIN users u ON u.id = a.user_id LEFT JOIN people p ON p.id = u.person_id
        WHERE a.entity_type = :t AND a.entity_id = :id AND a.action = 'insert'
        ORDER BY a.created_at LIMIT 1"""), {"t": kind, "id": str(record_id)}).first()
    created_at, created_by = (created[0], created[1]) if created else (record.created_at, None)
    if created_at >= since:
        events.append(Event(at=created_at, type="created", title="", by=created_by))

    col = Incident.site_id if kind == "sites" else Incident.equipment_id
    incidents = list(session.scalars(select(Incident).where(
        col == record_id, or_(Incident.opened_at >= since, Incident.closed_at >= since,
                              Incident.status != "closed"))).unique())
    events += _incident_events(incidents, since)

    log_col = LogEntry.site_id if kind == "sites" else LogEntry.equipment_id
    log = list(session.scalars(select(LogEntry).where(log_col == record_id, LogEntry.occurred_at >= since)).unique())
    events += _log_events(log)

    works_n, outage_h = 0, 0.0
    if kind == "sites":
        works = list(session.scalars(select(Work).join(WorkSite, WorkSite.work_id == Work.id)
                                     .where(WorkSite.site_id == record_id, Work.date_to >= since.date())).unique())
        for w in works:
            start, end = _work_window(w)
            ws = next((s for s in w.sites if s.site_id == record_id), None)
            climb = f"{float(ws.climb_height_m):g}" if ws and ws.has_climbing and ws.climb_height_m else None
            events.append(Event(at=start, end=end, type="work", title=w.purpose,
                                detail=climb, status=w.status, ref_kind="works", ref_id=w.id,
                                by=w.executor.full_name))
            if w.status != "cancelled":
                works_n += 1
            for o in w.outages:
                if o.ends_at < since or w.status in ("cancelled", "draft"):
                    continue
                events.append(Event(at=o.starts_at, end=o.ends_at, type="outage", title=o.outage_type.name,
                                    detail=w.purpose, status=w.status, ref_kind="works", ref_id=w.id))
                if w.status in OUTAGE_STATUSES:
                    lo, hi = max(o.starts_at, since), min(o.ends_at, now)
                    if hi > lo:
                        outage_h += _hours(hi - lo)

    closed = [_hours(i.closed_at - i.opened_at) for i in incidents if i.closed_at and i.closed_at >= since]
    stats = Stats(
        incidents=sum(1 for i in incidents if i.opened_at >= since),
        open_incidents=sum(1 for i in incidents if i.status != "closed"),
        median_close_hours=round(statistics.median(closed), 1) if closed else None,
        works=works_n, outage_hours=round(outage_h, 1), log_entries=len(log))

    segments: list[Segment] = []
    current = status_since = None
    if kind == "equipment":
        label = equipment_label(record)
        current = record.status
        changes = _status_changes(session, record_id)
        segments, status_since = _segments(changes, current, created_at, since, now)
        prev = None
        for at, st, who in changes:
            if prev is not None and st != prev and at >= since:
                events.append(Event(at=at, type="status_up" if st == "up" else "status_down", title="", by=who))
            prev = st
        observed = sum((s.end - s.start for s in segments), timedelta())
        down = sum((s.end - s.start for s in segments if s.status == "down"), timedelta())
        stats.availability = round(1 - down / observed, 4) if observed > timedelta() else None
        stats.down_hours = round(_hours(down), 1)
        stats.downs = sum(1 for e in events if e.type == "status_down")
    else:
        label = record.name

    events.sort(key=lambda e: e.at, reverse=True)
    return TimelineOut(kind=kind, id=record_id, label=label, since=since, until=now, stats=stats, status=current,
                       status_since=status_since, segments=segments, events=events)
