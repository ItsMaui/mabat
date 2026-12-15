"""Works approval engine (spec §4.1).

Required approvers are derived, never typed: the union of every active approval rule matching the work's
sites (`site`), any site with climbing (`climbing`) or its outage types (`outage_type`), de-duplicated.
`work_approvals` is synced to the `work_required_approvers` view on every save; approvers that remain keep
their status. The work's status follows its approvals while it waits for them.
"""
import uuid
from dataclasses import dataclass, field

from sqlalchemy import select, text
from sqlalchemy.orm import Session

from app.models import ApprovalRule, Approver, Work, WorkApproval

# statuses in which the work (sites, outages, dates...) can still be edited and approvals change
EDITABLE = {"draft", "pending_approval", "approved"}
AWAITING = {"pending_approval", "approved"}  # status derived from the approvals
TRANSITIONS = {
    "draft": {"pending_approval", "cancelled"},
    "pending_approval": {"draft", "cancelled"},
    "approved": {"in_progress", "cancelled"},
    "in_progress": {"done", "cancelled"},
    "done": set(),
    "cancelled": set(),
}


@dataclass
class Reason:
    trigger: str  # site | climbing | outage_type
    name: str | None = None  # site / outage type name


@dataclass
class Required:
    approver: Approver
    reasons: list[Reason] = field(default_factory=list)


def required_approvers(session: Session, sites: list[tuple[uuid.UUID, bool]],
                       outage_type_ids: list[uuid.UUID]) -> list[Required]:
    """Approvers a work with these sites / outages needs, with the rules that brought each one in.
    Same logic as the work_required_approvers view, for unsaved forms and for showing reasons."""
    site_ids = {s for s, _ in sites}
    climbing = any(c for _, c in sites)
    rules = session.scalars(select(ApprovalRule).join(Approver).where(ApprovalRule.is_active)).all()
    out: dict[uuid.UUID, Required] = {}

    def add(rule: ApprovalRule, reason: Reason) -> None:
        req = out.setdefault(rule.approver_id, Required(rule.approver))
        req.reasons.append(reason)

    for r in rules:
        if r.trigger == "site" and r.site_id in site_ids:
            add(r, Reason("site", r.site.name if r.site else None))
        elif r.trigger == "climbing" and climbing:
            add(r, Reason("climbing"))
        elif r.trigger == "outage_type" and r.outage_type_id in set(outage_type_ids):
            add(r, Reason("outage_type", r.outage_type.name if r.outage_type else None))
    return sorted(out.values(), key=lambda q: (q.approver.unit.name, q.approver.contact.full_name))


def work_required(session: Session, work: Work) -> list[Required]:
    return required_approvers(session, [(s.site_id, s.has_climbing) for s in work.sites],
                              [o.outage_type_id for o in work.outages])


def sync_approvals(session: Session, work: Work) -> None:
    """Make work_approvals match the work_required_approvers view: add new approvers as pending, drop the
    ones no rule requires any more, keep the status of the rest. Then re-derive the work status."""
    session.flush()
    required = set(session.scalars(
        text("SELECT approver_id FROM work_required_approvers WHERE work_id = :w"), {"w": work.id}))
    current = {a.approver_id: a for a in work.approvals}
    for approver_id, a in current.items():
        if approver_id not in required:
            work.approvals.remove(a)
    for approver_id in required - current.keys():
        work.approvals.append(WorkApproval(approver_id=approver_id, status="pending"))
    derive_status(work)


def derive_status(work: Work) -> None:
    """While waiting for approvals: approved iff every approver approved (none required = approved).
    A rejection keeps it pending_approval (the list flags it)."""
    if work.status not in AWAITING:
        return
    all_ok = all(a.status == "approved" for a in work.approvals)
    work.status = "approved" if all_ok else "pending_approval"

