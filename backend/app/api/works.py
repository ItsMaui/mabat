"""Works & activities (עבודות ופעילויות): form, derived approvers, approval statuses, status flow."""
import uuid
from datetime import date, datetime, time, timedelta
from decimal import Decimal

from fastapi import APIRouter, Query, status
from pydantic import BaseModel, Field
from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from app.config import TZ
from app.crud import get_or_404
from app.deps import AuditedSession, CurrentUser, DbSession
from app.errors import api_error
from app.models import OutageType, Person, Site, Work, WorkApproval, WorkOutage, WorkSite
from app.schemas import PersonBrief, person_brief
from app.validation import ShortText, ensure_active
from app.permissions import require_role
from app.works import EDITABLE, TRANSITIONS, Required, derive_status, required_approvers, sync_approvals, work_required

router = APIRouter(prefix="/works", tags=["works"])


# ---------------------------------------------------------------- input

class WorkSiteIn(BaseModel):
    site_id: uuid.UUID
    has_climbing: bool = False
    climb_height_m: Decimal | None = Field(default=None, max_digits=6, decimal_places=1)


class WorkOutageIn(BaseModel):
    outage_type_id: uuid.UUID
    starts_at: datetime  # without an offset = Israel wall-clock time (what the UI sends)
    ends_at: datetime


class WorkIn(BaseModel):
    purpose: ShortText
    date_from: date
    date_to: date
    time_from: time
    time_to: time  # <= time_from: the daily window crosses midnight
    executor_id: uuid.UUID
    sites: list[WorkSiteIn]
    outages: list[WorkOutageIn] = []


class PreviewIn(BaseModel):
    sites: list[WorkSiteIn] = []
    outage_type_ids: list[uuid.UUID] = []


class ApprovalIn(BaseModel):
    status: str = Field(pattern="^(pending|approved|rejected)$")
    note: str | None = Field(default=None, max_length=500)


class StatusIn(BaseModel):
    status: str


# ---------------------------------------------------------------- output

class ReasonOut(BaseModel):
    trigger: str
    name: str | None


class ApproverRef(BaseModel):
    approver_id: uuid.UUID
    unit_name: str
    contact_name: str
    contact_rank: str
    contact_phone: str
    reasons: list[ReasonOut]


class WorkApprovalOut(ApproverRef):
    status: str
    note: str | None
    updated_by_name: str | None
    updated_at: datetime | None


class WorkSiteOut(BaseModel):
    site_id: uuid.UUID
    site_name: str
    has_climbing: bool
    climb_height_m: float | None


class WorkOutageOut(BaseModel):
    id: uuid.UUID
    outage_type_id: uuid.UUID
    outage_type_name: str
    starts_at: datetime
    ends_at: datetime


class WorkOut(BaseModel):
    id: uuid.UUID
    purpose: str
    date_from: date
    date_to: date
    time_from: time
    time_to: time
    executor: PersonBrief
    status: str
    has_rejection: bool
    approvals_done: int
    approvals_total: int
    sites: list[WorkSiteOut]
    outages: list[WorkOutageOut]
    approvals: list[WorkApprovalOut]
    created_at: datetime
    updated_at: datetime


def _ref(r: Required) -> dict:
    a = r.approver
    return dict(approver_id=a.id, unit_name=a.unit.name, contact_name=a.contact.full_name,
                contact_rank=a.contact.rank, contact_phone=a.contact.phone,
                reasons=[ReasonOut(trigger=x.trigger, name=x.name) for x in r.reasons])


def work_out(session: Session, w: Work) -> WorkOut:
    reasons = {r.approver.id: r for r in work_required(session, w)}
    approvals = []
    for a in w.approvals:
        req = reasons.get(a.approver_id) or Required(a.approver)
        approvals.append(WorkApprovalOut(
            **_ref(req), status=a.status, note=a.note,
            updated_by_name=a.updater.person.full_name if a.updater else None, updated_at=a.updated_at))
    approvals.sort(key=lambda x: (x.unit_name, x.contact_name))
    return WorkOut(
        id=w.id, purpose=w.purpose, date_from=w.date_from, date_to=w.date_to, time_from=w.time_from,
        time_to=w.time_to, executor=person_brief(w.executor), status=w.status,
        has_rejection=any(a.status == "rejected" for a in w.approvals),
        approvals_done=sum(a.status == "approved" for a in w.approvals), approvals_total=len(w.approvals),
        sites=sorted((WorkSiteOut(site_id=s.site_id, site_name=s.site.name, has_climbing=s.has_climbing,
                                  climb_height_m=float(s.climb_height_m) if s.climb_height_m is not None else None)
                      for s in w.sites), key=lambda s: s.site_name),
        outages=[WorkOutageOut(id=o.id, outage_type_id=o.outage_type_id, outage_type_name=o.outage_type.name,
                               starts_at=o.starts_at, ends_at=o.ends_at) for o in w.outages],
        approvals=approvals, created_at=w.created_at, updated_at=w.updated_at)


# ---------------------------------------------------------------- validation

def _aware(t: datetime) -> datetime:
    return t if t.tzinfo else t.replace(tzinfo=TZ)


def _validate(session: Session, body: WorkIn) -> None:
    bad = lambda code, field, **p: api_error(status.HTTP_422_UNPROCESSABLE_ENTITY, code, field, **p)  # noqa: E731
    if body.date_to < body.date_from:
        raise bad("date_order", "date_to")
    if body.time_to == body.time_from:
        raise bad("time_same", "time_to")
    if not body.sites:
        raise bad("sites_required", "sites")
    seen: set[uuid.UUID] = set()
    for s in body.sites:
        site = ensure_active(session, Site, s.site_id, "sites")
        if s.site_id in seen:
            raise bad("duplicate_site", "sites", name=site.name)
        seen.add(s.site_id)
        if s.has_climbing and (s.climb_height_m is None or s.climb_height_m <= 0):
            raise bad("climb_height_required", "sites", name=site.name)
        if not s.has_climbing:
            s.climb_height_m = None
    ensure_active(session, Person, body.executor_id, "executor_id")
    # outages sit inside the work's dates (the last daily window may run past midnight)
    lo = datetime.combine(body.date_from, time(0), TZ)
    hi = datetime.combine(body.date_to + timedelta(days=1),
                          body.time_to if body.time_to < body.time_from else time(0), TZ)
    for o in body.outages:
        ot = ensure_active(session, OutageType, o.outage_type_id, "outages")
        o.starts_at, o.ends_at = _aware(o.starts_at), _aware(o.ends_at)
        if o.ends_at <= o.starts_at:
            raise bad("outage_order", "outages", name=ot.name)
        if o.starts_at < lo or o.ends_at > hi:
            raise bad("outage_outside_dates", "outages", name=ot.name)


def _apply(work: Work, body: WorkIn) -> None:
    for k in ("purpose", "date_from", "date_to", "time_from", "time_to", "executor_id"):
        setattr(work, k, getattr(body, k))
    # sites: update in place (keeps the composite rows stable for the audit log)
    wanted = {s.site_id: s for s in body.sites}
    for ws in list(work.sites):
        if ws.site_id not in wanted:
            work.sites.remove(ws)
    have = {ws.site_id: ws for ws in work.sites}
    for site_id, s in wanted.items():
        ws = have.get(site_id)
        if ws is None:
            work.sites.append(WorkSite(site_id=site_id, has_climbing=s.has_climbing, climb_height_m=s.climb_height_m))
        else:
            ws.has_climbing, ws.climb_height_m = s.has_climbing, s.climb_height_m
    work.outages.clear()
    for o in body.outages:
        work.outages.append(WorkOutage(outage_type_id=o.outage_type_id, starts_at=o.starts_at, ends_at=o.ends_at))


# ---------------------------------------------------------------- endpoints

@router.get("", response_model=list[WorkOut])
def list_works(session: DbSession, _: CurrentUser,
               date_from: date | None = None, date_to: date | None = None,
               site_id: uuid.UUID | None = None, executor_id: uuid.UUID | None = None,
               status_: list[str] | None = Query(default=None, alias="status")) -> list[WorkOut]:
    q = select(Work)
    if date_from:
        q = q.where(Work.date_to >= date_from)
    if date_to:
        q = q.where(Work.date_from <= date_to)
    if site_id:
        q = q.where(Work.sites.any(WorkSite.site_id == site_id))
    if executor_id:
        q = q.where(Work.executor_id == executor_id)
    if status_:
        q = q.where(or_(*(Work.status == s for s in status_)))
    works = session.scalars(q.order_by(Work.date_from, Work.time_from, Work.created_at)).unique().all()
    return [work_out(session, w) for w in works]


@router.post("/approvers-preview", response_model=list[ApproverRef])
def preview(body: PreviewIn, session: DbSession, _: CurrentUser) -> list[ApproverRef]:
    """Approvers an unsaved form would require (read-only list in the form)."""
    req = required_approvers(session, [(s.site_id, s.has_climbing) for s in body.sites], body.outage_type_ids)
    return [ApproverRef(**_ref(r)) for r in req]


@router.get("/{work_id}", response_model=WorkOut)
def get_work(work_id: uuid.UUID, session: DbSession, _: CurrentUser) -> WorkOut:
    return work_out(session, get_or_404(session, Work, work_id))


@router.post("", response_model=WorkOut, status_code=201)
def create_work(body: WorkIn, session: AuditedSession, user: CurrentUser) -> WorkOut:
    _validate(session, body)
    work = Work(status="draft", created_by=user.id)
    session.add(work)
    _apply(work, body)
    sync_approvals(session, work)
    session.commit()
    session.refresh(work)
    return work_out(session, work)


@router.put("/{work_id}", response_model=WorkOut)
def update_work(work_id: uuid.UUID, body: WorkIn, session: AuditedSession, _: CurrentUser) -> WorkOut:
    work = get_or_404(session, Work, work_id)
    if work.status not in EDITABLE:
        raise api_error(status.HTTP_409_CONFLICT, "work_locked", None)
    _validate(session, body)
    _apply(work, body)
    sync_approvals(session, work)  # approvers that remain keep their status
    session.commit()
    session.refresh(work)
    return work_out(session, work)


@router.post("/{work_id}/status", response_model=WorkOut)
def set_status(work_id: uuid.UUID, body: StatusIn, session: AuditedSession, _: CurrentUser) -> WorkOut:
    work = get_or_404(session, Work, work_id)
    if body.status not in TRANSITIONS.get(work.status, set()):
        raise api_error(status.HTTP_409_CONFLICT, "bad_transition", "status")
    work.status = body.status
    derive_status(work)  # submitting with every approval in (or none required) lands on "approved"
    session.commit()
    session.refresh(work)
    return work_out(session, work)


@router.patch("/{work_id}/approvals/{approver_id}", response_model=WorkOut, dependencies=[require_role("approver")])
def set_approval(work_id: uuid.UUID, approver_id: uuid.UUID, body: ApprovalIn, session: AuditedSession,
                 user: CurrentUser) -> WorkOut:
    work = get_or_404(session, Work, work_id)
    if work.status not in ("pending_approval", "approved"):
        raise api_error(status.HTTP_409_CONFLICT, "approvals_closed", None)
    approval = session.get(WorkApproval, (work_id, approver_id))
    if approval is None:
        raise api_error(status.HTTP_404_NOT_FOUND, "not_found")
    approval.status = body.status
    approval.note = (body.note or "").strip() or None
    approval.updated_by = user.id
    approval.updated_at = datetime.now(TZ)
    derive_status(work)
    session.commit()
    session.refresh(work)
    return work_out(session, work)

