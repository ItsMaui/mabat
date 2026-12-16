"""Dashboard (לוח בקרה): one read-only snapshot of everything the ops center watches."""
import uuid
from datetime import datetime, timedelta

from fastapi import APIRouter
from pydantic import BaseModel
from sqlalchemy import func, select, text

from app.api.incidents import IncidentOut, incident_out
from app.api.works import WorkOut, work_out
from app.config import TZ
from app.deps import CurrentUser, DbSession
from app.handovers import GRACE
from app.models import Equipment, Handover, Incident, Shift, Work, WorkOutage
from app.schemas import ShiftOut, shift_out
from app.shifts import active_shifts, next_shifts

router = APIRouter(prefix="/dashboard", tags=["dashboard"])

UPCOMING = timedelta(hours=24)  # outages starting within this window are listed as upcoming


class OutageOut(BaseModel):
    id: uuid.UUID
    work_id: uuid.UUID
    purpose: str
    outage_type_name: str
    site_names: list[str]
    starts_at: datetime
    ends_at: datetime


class EquipmentDownOut(BaseModel):
    id: uuid.UUID
    type_name: str
    serial_number: str
    unit_name: str
    down_since: datetime | None


class HandoverBrief(BaseModel):
    id: uuid.UUID
    status: str
    outgoing: ShiftOut
    incoming: ShiftOut
    completed_at: datetime | None
    completed_by_name: str | None
    items_open: int
    items_acknowledged: int
    locked: bool
    lock_ends_at: datetime


class DashboardOut(BaseModel):
    now: datetime
    current_shifts: list[ShiftOut]
    next_shifts: list[ShiftOut]
    incidents_open: list[IncidentOut]
    works_today: list[WorkOut]
    works_tomorrow: list[WorkOut]
    works_pending: list[WorkOut]
    outages_active: list[OutageOut]
    outages_upcoming: list[OutageOut]
    equipment_down: list[EquipmentDownOut]
    handover_pending: HandoverBrief | None
    handover_last: HandoverBrief | None


def _handover(h: Handover, now: datetime) -> HandoverBrief:
    lock_ends = h.outgoing.ends_at + GRACE
    open_items = [i for i in h.items if i.is_open]
    return HandoverBrief(
        id=h.id, status=h.status, outgoing=shift_out(h.outgoing), incoming=shift_out(h.incoming),
        completed_at=h.completed_at, completed_by_name=h.completer.person.full_name if h.completer else None,
        items_open=len(open_items), items_acknowledged=sum(i.acknowledged for i in open_items),
        locked=h.status == "pending" and h.outgoing.ends_at <= now < lock_ends, lock_ends_at=lock_ends)


def _outage(o: WorkOutage, w: Work) -> OutageOut:
    return OutageOut(id=o.id, work_id=w.id, purpose=w.purpose, outage_type_name=o.outage_type.name,
                     site_names=sorted(s.site.name for s in w.sites), starts_at=o.starts_at, ends_at=o.ends_at)


def equipment_down_since():
    """When each equipment went down: its last status change (or creation) in the audit log."""
    return (select(func.max(text("a.created_at")))
            .select_from(text("audit_log a"))
            .where(text("a.entity_type = 'equipment' AND a.entity_id = equipment.id::text "
                        "AND (a.action = 'insert' OR a.changes ? 'status')"))
            .scalar_subquery())


@router.get("", response_model=DashboardOut)
def dashboard(_: CurrentUser, session: DbSession) -> DashboardOut:
    now = datetime.now(TZ)
    today = now.date()
    tomorrow = today + timedelta(days=1)

    incidents = session.scalars(select(Incident).where(Incident.status != "closed")
                                .order_by(Incident.opened_at)).unique().all()

    live = ("draft", "pending_approval", "approved", "in_progress")
    soon = session.scalars(select(Work).where(Work.status.in_(live), Work.date_from <= tomorrow,
                                              Work.date_to >= today)
                           .order_by(Work.date_from, Work.time_from, Work.created_at)).unique().all()
    pending = session.scalars(select(Work).where(Work.status == "pending_approval", Work.date_to >= today)
                              .order_by(Work.date_from, Work.time_from, Work.created_at)).unique().all()
    outs = {w.id: work_out(session, w) for w in [*soon, *pending]}

    running = ("approved", "in_progress")
    rows = session.execute(select(WorkOutage, Work).join(Work, Work.id == WorkOutage.work_id)
                           .where(Work.status.in_(running), WorkOutage.ends_at > now,
                                  WorkOutage.starts_at < now + UPCOMING)
                           .order_by(WorkOutage.starts_at)).unique().all()

    down_since = equipment_down_since()
    down = session.execute(select(Equipment, down_since).where(Equipment.status == "down", Equipment.is_active)
                           .order_by(down_since.asc().nulls_last())).all()

    def by_end(q):
        return q.join(Shift, Shift.id == Handover.outgoing_shift_id).order_by(Shift.ends_at.desc()).limit(1)

    h_pending = session.scalar(by_end(select(Handover).where(Handover.status == "pending")))
    h_last = session.scalar(by_end(select(Handover).where(Handover.status != "pending")))

    return DashboardOut(
        now=now,
        current_shifts=[shift_out(s) for s in active_shifts(session, now)],
        next_shifts=[shift_out(s) for s in next_shifts(session, now)],
        incidents_open=[incident_out(i) for i in incidents],
        works_today=[outs[w.id] for w in soon if w.date_from <= today],
        works_tomorrow=[outs[w.id] for w in soon if w.date_from > today],
        works_pending=[outs[w.id] for w in pending],
        outages_active=[_outage(o, w) for o, w in rows if o.starts_at <= now],
        outages_upcoming=[_outage(o, w) for o, w in rows if o.starts_at > now],
        equipment_down=[EquipmentDownOut(id=e.id, type_name=e.type.name, serial_number=e.serial_number,
                                         unit_name=e.unit.name, down_since=since) for e, since in down],
        handover_pending=_handover(h_pending, now) if h_pending else None,
        handover_last=_handover(h_last, now) if h_last else None,
    )
