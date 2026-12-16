"""Handover engine (דו"ח חפיפה), see CLAUDE.md 4.5.

Timeline of an outgoing shift S (all driven by `tick`, run every ~30s by the scheduler):
  S.ends_at - 30 min : draft generated (status 'pending'); its items are re-synced on every tick
  S.ends_at          : items freeze; the system is locked (view `system_lock`) until the incoming shift signs
  signed             : status 'completed', lock released
  S.ends_at + 60 min : still pending -> status 'skipped', lock released, system entry in audit_log
"""
import json
import uuid
from dataclasses import dataclass
from datetime import datetime, timedelta

from sqlalchemy import and_, or_, select, text
from sqlalchemy.orm import Session

from app.config import TZ
from app.models import Equipment, Handover, HandoverItem, Incident, LogEntry, Shift, Work, WorkOutage

DRAFT_BEFORE = timedelta(minutes=30)
GRACE = timedelta(minutes=60)
SKIPPED_MESSAGE = "Handover not performed"
_ADVISORY_KEY = 7_407_001  # one tick at a time across API workers

# Display order of entity groups; inside a group open items come first.
ENTITY_ORDER = {"incident": 0, "work": 1, "outage": 2, "equipment": 3, "log_entry": 4}


@dataclass(frozen=True)
class ItemDraft:
    entity_type: str
    entity_id: uuid.UUID
    kind: str
    summary: str
    is_open: bool


def _local(dt: datetime) -> str:
    return dt.astimezone(TZ).strftime("%d/%m %H:%M")


def _incident_subject(i: Incident) -> str:
    parts = [i.site.name if i.site else None,
             f"{i.equipment.type.name} {i.equipment.serial_number}" if i.equipment else None]
    return " / ".join(p for p in parts if p)


def _work_windows(w: Work) -> list[tuple[datetime, datetime]]:
    """The work's daily windows (time_to <= time_from crosses midnight)."""
    out = []
    day = w.date_from
    while day <= w.date_to:
        start = datetime.combine(day, w.time_from, tzinfo=TZ)
        end_day = day + timedelta(days=1) if w.time_to <= w.time_from else day
        out.append((start, datetime.combine(end_day, w.time_to, tzinfo=TZ)))
        day += timedelta(days=1)
    return out


def _overlaps(windows: list[tuple[datetime, datetime]], start: datetime, end: datetime) -> bool:
    return any(a < end and b > start for a, b in windows)


def incoming_for(session: Session, outgoing: Shift) -> Shift | None:
    """The shift starting when `outgoing` ends, or (overlapping schemes) the one already active then."""
    at = outgoing.ends_at
    starting = session.scalar(select(Shift).where(Shift.starts_at == at, Shift.id != outgoing.id)
                              .order_by(Shift.ends_at).limit(1))
    if starting:
        return starting
    return session.scalar(select(Shift).where(Shift.starts_at < at, Shift.ends_at > at, Shift.id != outgoing.id)
                          .order_by(Shift.starts_at.desc()).limit(1))


def collect_items(session: Session, outgoing: Shift, incoming: Shift) -> list[ItemDraft]:
    """What the report should contain right now for this pair of shifts."""
    start, end = outgoing.starts_at, outgoing.ends_at
    items: list[ItemDraft] = []

    # Incidents: still open (opened in this shift or before), closed during the shift.
    for i in session.scalars(select(Incident).where(Incident.opened_at < end, or_(
            Incident.status != "closed", and_(Incident.closed_at >= start, Incident.closed_at < end)))):
        subject = _incident_subject(i)
        summary = f"{subject} — {i.description}" if subject else i.description
        if i.status == "closed":
            items.append(ItemDraft("incident", i.id, "incident_closed", summary, False))
        else:
            kind = "incident_opened" if start <= i.opened_at < end else "incident_open"
            items.append(ItemDraft("incident", i.id, kind, summary, True))

    # Works: in progress, waiting for approvals, scheduled for the incoming shift, done during this shift.
    done_in_shift = select(text("1")).select_from(text("audit_log a")).where(
        text("a.entity_type = 'works' AND a.entity_id = works.id::text AND a.changes->'status'->>'new' = 'done' "
             "AND a.created_at >= :s AND a.created_at < :e")).exists()
    works = session.scalars(select(Work).where(or_(
        Work.status.in_(["in_progress", "pending_approval", "approved"]),
        and_(Work.status == "done", done_in_shift))).params(s=start, e=end))
    for w in works:
        sites = ", ".join(ws.site.name for ws in w.sites)
        summary = f"{w.purpose} — {sites}" if sites else w.purpose
        if w.status == "in_progress":
            items.append(ItemDraft("work", w.id, "work_in_progress", summary, True))
        elif w.status == "pending_approval":
            items.append(ItemDraft("work", w.id, "work_pending", summary, True))
        elif w.status == "approved":
            if _overlaps(_work_windows(w), incoming.starts_at, incoming.ends_at):
                items.append(ItemDraft("work", w.id, "work_next", summary, True))
        else:
            items.append(ItemDraft("work", w.id, "work_done", summary, False))

    # Outages of live works: active when the shift ends, or starting during the incoming shift.
    outages = session.scalars(select(WorkOutage).join(Work).where(
        Work.status.in_(["approved", "in_progress"]),
        WorkOutage.ends_at > end, WorkOutage.starts_at < incoming.ends_at))
    for o in outages:
        work = session.get(Work, o.work_id)
        summary = f"{o.outage_type.name} — {work.purpose} ({_local(o.starts_at)}–{_local(o.ends_at)})"
        kind = "outage_active" if o.starts_at <= end else "outage_next"
        items.append(ItemDraft("outage", o.id, kind, summary, True))

    # Equipment: down now, or came back up during the shift.
    back_up = select(text("1")).select_from(text("audit_log a")).where(
        text("a.entity_type = 'equipment' AND a.entity_id = equipment.id::text "
             "AND a.changes->'status'->>'new' = 'up' AND a.created_at >= :s AND a.created_at < :e")).exists()
    for e in session.scalars(select(Equipment).where(or_(Equipment.status == "down", back_up))
                             .params(s=start, e=end)):
        summary = f"{e.type.name} {e.serial_number}"
        if e.status == "down":
            items.append(ItemDraft("equipment", e.id, "equipment_down", summary, True))
        else:
            items.append(ItemDraft("equipment", e.id, "equipment_up", summary, False))

    # Operations log: what was written during the shift; an important entry must be acknowledged.
    for entry in session.scalars(select(LogEntry).where(LogEntry.occurred_at >= start, LogEntry.occurred_at < end)
                                 .order_by(LogEntry.occurred_at)):
        summary = f"{_local(entry.occurred_at)} — {entry.body}"
        if entry.is_important:
            items.append(ItemDraft("log_entry", entry.id, "log_important", summary, True))
        else:
            items.append(ItemDraft("log_entry", entry.id, "log_entry", summary, False))
    return items


def sync_items(session: Session, h: Handover) -> None:
    """Make the draft's items match `collect_items`, keeping acknowledgements of items that stay."""
    wanted = {(d.entity_type, d.entity_id): d for d in collect_items(session, h.outgoing, h.incoming)}
    for item in list(h.items):
        d = wanted.pop((item.entity_type, item.entity_id), None)
        if d is None:
            h.items.remove(item)
            continue
        if (item.kind, item.summary, item.is_open) != (d.kind, d.summary, d.is_open):
            item.kind, item.summary, item.is_open = d.kind, d.summary, d.is_open
    for d in wanted.values():
        h.items.append(HandoverItem(entity_type=d.entity_type, entity_id=d.entity_id, kind=d.kind,
                                    summary=d.summary, is_open=d.is_open, acknowledged=False))


def generate(session: Session, outgoing: Shift, now: datetime) -> Handover | None:
    incoming = incoming_for(session, outgoing)
    if incoming is None or session.scalar(select(Handover.id).where(Handover.incoming_shift_id == incoming.id)):
        return None
    h = Handover(outgoing_shift_id=outgoing.id, incoming_shift_id=incoming.id, status="pending", generated_at=now)
    h.outgoing, h.incoming, h.items = outgoing, incoming, []
    session.add(h)
    sync_items(session, h)
    session.flush()
    return h


def shift_label(s: Shift) -> str:
    local = s.starts_at.astimezone(TZ)
    return f"{s.shift_type.scheme.name} {s.shift_type.name} {local:%d/%m %H:%M}"


def skip(session: Session, h: Handover) -> None:
    h.status = "skipped"
    session.flush()
    operators = [a.person.full_name for a in h.outgoing.assignments]
    session.execute(text("""
        INSERT INTO audit_log (entity_type, entity_id, action, message, changes, shift_id)
        VALUES ('handovers', :id, 'system', :msg, CAST(:changes AS jsonb), :shift)"""),
        {"id": str(h.id), "msg": SKIPPED_MESSAGE, "shift": h.outgoing_shift_id,
         "changes": _json({"shift": shift_label(h.outgoing), "operators": operators})})


def _json(v) -> str:
    return json.dumps(v, ensure_ascii=False)


def tick(session: Session, now: datetime | None = None) -> None:
    """One scheduler pass. Idempotent; safe to run from several workers (advisory lock)."""
    now = now or datetime.now(TZ)
    if not session.scalar(text("SELECT pg_try_advisory_xact_lock(:k)"), {"k": _ADVISORY_KEY}):
        return
    # 1. drafts: shifts ending within 30 min (or ended, still inside the grace period)
    ending = session.scalars(select(Shift).where(Shift.ends_at - DRAFT_BEFORE <= now, Shift.ends_at + GRACE > now)
                             .order_by(Shift.ends_at))
    for s in ending:
        h = session.scalar(select(Handover).where(Handover.outgoing_shift_id == s.id))
        if h is None:
            generate(session, s, now)
        elif h.status == "pending" and now < s.ends_at:
            sync_items(session, h)
    # 2. grace over: skip
    overdue = session.scalars(select(Handover).join(Shift, Shift.id == Handover.outgoing_shift_id).where(
        Handover.status == "pending", Shift.ends_at + GRACE <= now))
    for h in overdue:
        skip(session, h)
    session.flush()


def locked(session: Session) -> bool:
    return bool(session.scalar(text("SELECT EXISTS (SELECT 1 FROM system_lock)")))


def sort_key(item: HandoverItem) -> tuple:
    return (ENTITY_ORDER.get(item.entity_type, 9), not item.is_open, item.kind, item.summary)


__all__ = ["tick", "generate", "sync_items", "collect_items", "incoming_for", "skip", "locked", "sort_key",
           "DRAFT_BEFORE", "GRACE"]
