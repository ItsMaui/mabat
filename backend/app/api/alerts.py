"""Alerts (התראות): what needs attention now, computed live from the data (nothing stored).

Each alert has a stable `id` (kind + severity + record), so the UI can remember which ones the user has seen.
The Hebrew text is built by the UI from `kind` and the data fields.
"""
import uuid
from datetime import datetime, timedelta
from typing import Literal

from fastapi import APIRouter
from pydantic import BaseModel
from sqlalchemy import select

from app.api.dashboard import equipment_down_since
from app.config import TZ
from app.deps import CurrentUser, DbSession
from app.models import Equipment, Incident, SupernovaPackage, Work, WorkOutage

router = APIRouter(prefix="/alerts", tags=["alerts"])

INCIDENT_STALE = timedelta(hours=24)       # an open incident older than this
INCIDENT_CRITICAL = timedelta(hours=72)    # ... and older than this is critical
CHAZLASH_SOON = timedelta(days=7)          # same window the supernova list marks orange
OUTAGE_SOON = timedelta(hours=2)           # an approved outage starting within this
WORK_SOON = timedelta(hours=24)            # a work starting within this that is not approved yet
EQUIPMENT_DOWN = timedelta(hours=24)       # equipment down longer than this

Kind = Literal["incident_stale", "chazlash_passed", "chazlash_soon", "outage_soon", "work_unapproved",
               "work_rejected", "equipment_down"]
Severity = Literal["danger", "warning"]


class AlertOut(BaseModel):
    id: str
    kind: Kind
    severity: Severity
    entity_id: uuid.UUID  # the record to open (an outage → its work)
    title: str            # data text: the record's name / description
    detail: str | None    # data text: sites, unit, ...
    at: datetime          # the moment the alert is about (opened, deadline, start, down since)


class AlertsOut(BaseModel):
    now: datetime
    alerts: list[AlertOut]


def _alert(kind: str, severity: str, entity_id: uuid.UUID, title: str, detail: str | None, at: datetime,
           key: uuid.UUID | None = None) -> AlertOut:
    return AlertOut(id=f"{kind}:{severity}:{key or entity_id}", kind=kind, severity=severity, entity_id=entity_id,
                    title=title, detail=detail, at=at)


def _work_start(w: Work) -> datetime:
    return datetime.combine(w.date_from, w.time_from, TZ)


def _sites(w: Work) -> str:
    return ", ".join(sorted(s.site.name for s in w.sites))


def compute_alerts(session, now: datetime) -> list[AlertOut]:
    out: list[AlertOut] = []

    for i in session.scalars(select(Incident).where(Incident.status != "closed",
                                                    Incident.opened_at <= now - INCIDENT_STALE)).unique():
        where = " · ".join(x for x in [i.site.name if i.site else None,
                                       f"{i.equipment.type.name} {i.equipment.serial_number}" if i.equipment else None]
                           if x)
        out.append(_alert("incident_stale", "danger" if i.opened_at <= now - INCIDENT_CRITICAL else "warning",
                          i.id, i.description, where or None, i.opened_at))

    for p in session.scalars(select(SupernovaPackage).where(SupernovaPackage.is_active,
                                                            SupernovaPackage.chazlash_at.is_not(None),
                                                            SupernovaPackage.chazlash_at <= now + CHAZLASH_SOON)):
        passed = p.chazlash_at <= now
        unit = p.unit.name + (f" · {p.sub_unit}" if p.sub_unit else "")
        out.append(_alert("chazlash_passed" if passed else "chazlash_soon", "danger" if passed else "warning",
                          p.id, p.package_code, unit, p.chazlash_at))

    for o, w in session.execute(select(WorkOutage, Work).join(Work, Work.id == WorkOutage.work_id)
                                .where(Work.status.in_(("approved", "in_progress")), WorkOutage.starts_at > now,
                                       WorkOutage.starts_at <= now + OUTAGE_SOON)).unique():
        # links to the work; one alert per outage
        out.append(_alert("outage_soon", "warning", w.id, o.outage_type.name, f"{w.purpose} · {_sites(w)}",
                          o.starts_at, key=o.id))

    # works that should start soon (or already should have) and are not approved; ended ones are not news
    today = now.date()
    for w in session.scalars(select(Work).where(Work.status.in_(("draft", "pending_approval")),
                                                Work.date_to >= today,
                                                Work.date_from <= (now + WORK_SOON).date())).unique():
        start = _work_start(w)
        if start > now + WORK_SOON:
            continue
        rejected = any(a.status == "rejected" for a in w.approvals)
        out.append(_alert("work_rejected" if rejected else "work_unapproved",
                          "danger" if rejected or start <= now else "warning", w.id, w.purpose, _sites(w), start))

    since = equipment_down_since()
    for e, at in session.execute(select(Equipment, since).where(Equipment.status == "down", Equipment.is_active)):
        if at is not None and at <= now - EQUIPMENT_DOWN:
            out.append(_alert("equipment_down", "warning", e.id, f"{e.type.name} {e.serial_number}", e.unit.name, at))

    # critical first, then the most urgent moment first
    out.sort(key=lambda a: (a.severity != "danger", a.at))
    return out


@router.get("", response_model=AlertsOut)
def alerts(_: CurrentUser, session: DbSession) -> AlertsOut:
    now = datetime.now(TZ)
    return AlertsOut(now=now, alerts=compute_alerts(session, now))
