"""Reports (דוחות): trends over a date range, computed live from the data (nothing stored).

All days are Israel calendar days; the range is [date_from 00:00, date_to + 1 day 00:00) in Israel time.
Each figure that has a meaningful "before" also comes for the previous range of the same length (`previous`).
"""
import statistics
import uuid
from collections import defaultdict
from datetime import date, datetime, time, timedelta
from typing import Literal

from fastapi import APIRouter, Query, status
from pydantic import BaseModel
from sqlalchemy import select, text
from sqlalchemy.orm import Session

from app.config import TZ
from app.deps import CurrentUser, DbSession
from app.errors import api_error
from app.models import Equipment, Incident, Person, Shift, ShiftAssignment, Work, WorkOutage
from app.scheduling import is_night

router = APIRouter(prefix="/reports", tags=["reports"])

MAX_DAYS = 366
OUTAGE_STATUSES = ("approved", "in_progress", "done")  # outages that happened (or are planned to)


# ------------------------------------------------------------------ models
class Bucket(BaseModel):
    start: date          # first day of the bucket
    opened: int
    closed: int


class SiteRow(BaseModel):
    site_id: uuid.UUID | None   # None: incidents on equipment only
    site_name: str | None
    opened: int
    still_open: int             # of those, not closed by the end of the range
    median_hours: float | None  # time to close, of those closed


class OutageTypeRow(BaseModel):
    outage_type_id: uuid.UUID
    name: str
    outages: int
    hours: float                # inside the range


class EquipmentRow(BaseModel):
    equipment_id: uuid.UUID
    label: str
    unit_name: str
    down_hours: float
    downs: int                  # times it went down (or was down at the start)
    availability: float         # 0..1 of the observed time


class OperatorRow(BaseModel):
    person_id: uuid.UUID
    name: str
    color: str | None
    shifts: int
    hours: float
    nights: int


class Kpis(BaseModel):
    incidents_opened: int
    incidents_closed: int
    median_close_hours: float | None
    open_at_end: int
    works: int                  # works active in the range (not cancelled)
    works_done: int
    outage_hours: float
    availability: float | None  # all active equipment together


class ReportOut(BaseModel):
    date_from: date
    date_to: date
    granularity: Literal["day", "week", "month"]
    kpis: Kpis
    previous: Kpis              # the same length, just before
    incidents_series: list[Bucket]
    incidents_by_site: list[SiteRow]
    works_by_status: dict[str, int]
    outages_by_type: list[OutageTypeRow]
    equipment: list[EquipmentRow]   # lowest availability first
    operators: list[OperatorRow]    # most hours first


# ------------------------------------------------------------------ helpers
def _bounds(a: date, b: date) -> tuple[datetime, datetime]:
    return datetime.combine(a, time(0), TZ), datetime.combine(b + timedelta(days=1), time(0), TZ)


def _hours(td: timedelta) -> float:
    return td.total_seconds() / 3600


def _day(t: datetime) -> date:
    return t.astimezone(TZ).date()


def _granularity(days: int) -> str:
    return "day" if days <= 31 else "week" if days <= 120 else "month"


def _bucket_start(d: date, g: str) -> date:
    if g == "week":
        return d - timedelta(days=(d.weekday() + 1) % 7)  # weeks start on Sunday
    if g == "month":
        return d.replace(day=1)
    return d


def _bucket_starts(a: date, b: date, g: str) -> list[date]:
    out, d = [], _bucket_start(a, g)
    while d <= b:
        out.append(d)
        d = (d + timedelta(days=1 if g == "day" else 7)) if g != "month" else \
            (d.replace(year=d.year + 1, month=1) if d.month == 12 else d.replace(month=d.month + 1))
    return out


def _median(xs: list[float]) -> float | None:
    return round(statistics.median(xs), 1) if xs else None


def _equipment(session: Session, start: datetime, end: datetime) -> list[EquipmentRow]:
    """Down time per active equipment from its status changes in the audit log.

    Observed time starts at the range start, or at the equipment's creation if later, and ends at the range
    end or now. Equipment with no observed time in the range is left out.
    """
    stop = min(end, datetime.now(TZ))
    if stop <= start:
        return []
    events: dict[str, list[tuple[datetime, str]]] = defaultdict(list)
    for eid, at, st in session.execute(text("""
            SELECT entity_id, created_at,
                   CASE WHEN action = 'insert' THEN changes->>'status' ELSE changes->'status'->>'new' END
            FROM audit_log
            WHERE entity_type = 'equipment' AND created_at < :stop
              AND (action = 'insert' OR (action = 'update' AND changes ? 'status'))
            ORDER BY created_at, id"""), {"stop": stop}):
        if st in ("up", "down"):
            events[eid].append((at, st))

    rows = []
    for e in session.scalars(select(Equipment).where(Equipment.is_active)):
        evs = events.get(str(e.id), [])
        before = [s for at, s in evs if at <= start]
        state = before[-1] if before else None          # None: did not exist yet
        t = start
        down = timedelta()
        observed = timedelta()
        downs = int(state == "down")
        for at, st in evs:
            if at <= start:
                continue
            if state is not None:
                observed += at - t
                if state == "down":
                    down += at - t
            if st == "down" and state != "down":
                downs += 1
            state, t = st, at
        if state is not None:
            observed += stop - t
            if state == "down":
                down += stop - t
        if observed <= timedelta():
            continue
        rows.append(EquipmentRow(equipment_id=e.id, label=f"{e.type.name} {e.serial_number}", unit_name=e.unit.name,
                                 down_hours=round(_hours(down), 1), downs=downs,
                                 availability=round(1 - down / observed, 4)))
    rows.sort(key=lambda r: (r.availability, -r.down_hours, r.label))
    return rows


def _availability(rows: list[EquipmentRow]) -> float | None:
    """Mean availability over the equipment (each piece weighs the same)."""
    return round(sum(r.availability for r in rows) / len(rows), 4) if rows else None


def _outages(session: Session, start: datetime, end: datetime):
    """(outage, work) pairs of happened / planned works overlapping the range."""
    return session.execute(select(WorkOutage, Work).join(Work, Work.id == WorkOutage.work_id)
                           .where(Work.status.in_(OUTAGE_STATUSES), WorkOutage.starts_at < end,
                                  WorkOutage.ends_at > start)).unique().all()


def _kpis(session: Session, a: date, b: date, equipment: list[EquipmentRow] | None = None) -> Kpis:
    start, end = _bounds(a, b)
    opened = session.scalar(text("SELECT count(*) FROM incidents WHERE opened_at >= :s AND opened_at < :e"),
                            {"s": start, "e": end})
    closed_rows = session.execute(text("""SELECT opened_at, closed_at FROM incidents
                                          WHERE closed_at >= :s AND closed_at < :e"""), {"s": start, "e": end}).all()
    open_at_end = session.scalar(text("""SELECT count(*) FROM incidents WHERE opened_at < :e
                                         AND (closed_at IS NULL OR closed_at >= :e)"""), {"e": end})
    works = session.execute(text("""SELECT status::text, count(*) FROM works
                                    WHERE date_from <= :b AND date_to >= :a AND status <> 'cancelled'
                                    GROUP BY 1"""), {"a": a, "b": b}).all()
    outage_hours = sum(_hours(min(o.ends_at, end) - max(o.starts_at, start)) for o, _ in _outages(session, start, end))
    if equipment is None:
        equipment = _equipment(session, start, end)
    return Kpis(
        incidents_opened=opened, incidents_closed=len(closed_rows),
        median_close_hours=_median([_hours(c - o) for o, c in closed_rows]), open_at_end=open_at_end,
        works=sum(n for _, n in works), works_done=sum(n for s, n in works if s == "done"),
        outage_hours=round(outage_hours, 1), availability=_availability(equipment))


# ------------------------------------------------------------------ endpoint
@router.get("", response_model=ReportOut)
def report(_: CurrentUser, session: DbSession, date_from: date = Query(...), date_to: date = Query(...)) -> ReportOut:
    if date_to < date_from:
        raise api_error(status.HTTP_422_UNPROCESSABLE_ENTITY, "range_order", "date_to")
    days = (date_to - date_from).days + 1
    if days > MAX_DAYS:
        raise api_error(status.HTTP_422_UNPROCESSABLE_ENTITY, "range_too_long", "date_to", max=MAX_DAYS)
    start, end = _bounds(date_from, date_to)
    g = _granularity(days)

    # incidents over time
    starts = _bucket_starts(date_from, date_to, g)
    opened: dict[date, int] = defaultdict(int)
    closed: dict[date, int] = defaultdict(int)
    incidents = session.scalars(select(Incident).where(
        ((Incident.opened_at >= start) & (Incident.opened_at < end))
        | ((Incident.closed_at >= start) & (Incident.closed_at < end)))).unique().all()
    for i in incidents:
        if start <= i.opened_at < end:
            opened[_bucket_start(_day(i.opened_at), g)] += 1
        if i.closed_at and start <= i.closed_at < end:
            closed[_bucket_start(_day(i.closed_at), g)] += 1
    series = [Bucket(start=d, opened=opened[d], closed=closed[d]) for d in starts]

    # incidents by site: those opened in the range
    by_site: dict[uuid.UUID | None, list[Incident]] = defaultdict(list)
    for i in incidents:
        if start <= i.opened_at < end:
            by_site[i.site_id].append(i)
    sites = [SiteRow(site_id=sid, site_name=items[0].site.name if sid else None, opened=len(items),
                     still_open=sum(1 for i in items if i.closed_at is None or i.closed_at >= end),
                     median_hours=_median([_hours(i.closed_at - i.opened_at) for i in items
                                           if i.closed_at and i.closed_at < end]))
             for sid, items in by_site.items()]
    sites.sort(key=lambda r: (-r.opened, r.site_id is None, r.site_name or ""))

    # works and outages
    works_by_status = dict(session.execute(text("""SELECT status::text, count(*) FROM works
                                                  WHERE date_from <= :b AND date_to >= :a GROUP BY 1"""),
                                           {"a": date_from, "b": date_to}).all())
    per_type: dict[uuid.UUID, OutageTypeRow] = {}
    for o, _ in _outages(session, start, end):
        row = per_type.setdefault(o.outage_type_id, OutageTypeRow(outage_type_id=o.outage_type_id,
                                                                   name=o.outage_type.name, outages=0, hours=0))
        row.outages += 1
        row.hours += _hours(min(o.ends_at, end) - max(o.starts_at, start))
    outages = sorted(per_type.values(), key=lambda r: (-r.hours, r.name))
    for r in outages:
        r.hours = round(r.hours, 1)

    # operators: shifts that start in the range
    load: dict[uuid.UUID, OperatorRow] = {}
    for s, p in session.execute(select(Shift, Person).join(ShiftAssignment, ShiftAssignment.shift_id == Shift.id)
                                .join(Person, Person.id == ShiftAssignment.person_id)
                                .where(Shift.starts_at >= start, Shift.starts_at < end)).unique().all():
        row = load.setdefault(p.id, OperatorRow(person_id=p.id, name=p.full_name, color=p.color, shifts=0, hours=0,
                                                nights=0))
        row.shifts += 1
        row.hours += _hours(s.ends_at - s.starts_at)
        row.nights += int(is_night(s))
    operators = sorted(load.values(), key=lambda r: (-r.hours, r.name))
    for r in operators:
        r.hours = round(r.hours, 1)

    equipment = _equipment(session, start, end)
    prev_to = date_from - timedelta(days=1)
    return ReportOut(
        date_from=date_from, date_to=date_to, granularity=g,
        kpis=_kpis(session, date_from, date_to, equipment),
        previous=_kpis(session, prev_to - timedelta(days=days - 1), prev_to),
        incidents_series=series, incidents_by_site=sites, works_by_status=works_by_status,
        outages_by_type=outages, equipment=equipment, operators=operators)
