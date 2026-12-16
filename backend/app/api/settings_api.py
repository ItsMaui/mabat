"""Admin settings: approval rules, shift schemes/types, users."""
import uuid
from datetime import datetime, time
from typing import Literal

from fastapi import APIRouter, Depends, status
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.crud import get_or_404, register_crud
from app.deps import AuditedSession, CurrentUser, DbSession, require_admin
from app.errors import api_error
from app.models import ApprovalRule, Approver, OutageType, Person, ShiftScheme, ShiftType, Site, User
from app.permissions import Role
from app.security import hash_password, verify_password
from app.validation import Name, Password, Username, ensure_active, partial

router = APIRouter(tags=["settings"])


# --- approval rules (spec 3.7) ----------------------------------------------
class RuleIn(BaseModel):
    trigger: Literal["site", "climbing", "outage_type"]
    site_id: uuid.UUID | None = None
    outage_type_id: uuid.UUID | None = None
    approver_id: uuid.UUID


class RuleOut(RuleIn):
    id: uuid.UUID
    site_name: str | None
    outage_type_name: str | None
    approver_label: str
    is_active: bool


def approver_label(a: Approver) -> str:
    return f"{a.unit.name} — {a.contact.rank} {a.contact.full_name}"


def rule_out(r: ApprovalRule) -> RuleOut:
    return RuleOut(id=r.id, trigger=r.trigger, site_id=r.site_id, outage_type_id=r.outage_type_id,
                   approver_id=r.approver_id, site_name=r.site.name if r.site else None,
                   outage_type_name=r.outage_type.name if r.outage_type else None,
                   approver_label=approver_label(r.approver), is_active=r.is_active)


def _validate_rule(session: Session, rule: ApprovalRule, data: dict) -> None:
    # Keep only the target that matches the trigger (mirrors chk_rule_target)
    if rule.trigger != "site":
        rule.site_id = None
    if rule.trigger != "outage_type":
        rule.outage_type_id = None
    if rule.trigger == "site" and rule.site_id is None:
        raise api_error(status.HTTP_422_UNPROCESSABLE_ENTITY, "required", "site_id")
    if rule.trigger == "outage_type" and rule.outage_type_id is None:
        raise api_error(status.HTTP_422_UNPROCESSABLE_ENTITY, "required", "outage_type_id")
    for field, model in (("site_id", Site), ("outage_type_id", OutageType), ("approver_id", Approver)):
        if field in data:
            ensure_active(session, model, getattr(rule, field), field)
    if rule.is_active is not False:
        dup = session.scalar(select(ApprovalRule.id).where(
            ApprovalRule.trigger == rule.trigger, ApprovalRule.approver_id == rule.approver_id,
            ApprovalRule.site_id.is_not_distinct_from(rule.site_id),
            ApprovalRule.outage_type_id.is_not_distinct_from(rule.outage_type_id),
            ApprovalRule.is_active, ApprovalRule.id.is_distinct_from(rule.id)))
        if dup:
            raise api_error(status.HTTP_409_CONFLICT, "duplicate_rule", "approver_id")


register_crud(router, path="/approval-rules", model=ApprovalRule, create=RuleIn,
              update=partial(RuleIn, "RulePatch"), out=rule_out, out_model=RuleOut,
              order_by=(ApprovalRule.trigger, ApprovalRule.id), admin_write=True, validate=_validate_rule)


# --- shift schemes + types (spec 4.4) ---------------------------------------
class SchemeIn(BaseModel):
    name: Name


class SchemeOut(BaseModel):
    id: uuid.UUID
    name: str
    is_active: bool


register_crud(router, path="/shift-schemes", model=ShiftScheme, create=SchemeIn,
              update=partial(SchemeIn, "SchemePatch"),
              out=lambda s: SchemeOut(id=s.id, name=s.name, is_active=s.is_active), out_model=SchemeOut,
              order_by=ShiftScheme.name, admin_write=True)


class ShiftTypeIn(BaseModel):
    scheme_id: uuid.UUID
    name: Name
    start_time: time
    end_time: time
    sort_order: int = Field(0, ge=0, le=99)


class ShiftTypeOut(ShiftTypeIn):
    id: uuid.UUID
    scheme_name: str
    is_active: bool


def _validate_shift_type(session: Session, st: ShiftType, data: dict) -> None:
    if "scheme_id" in data:
        ensure_active(session, ShiftScheme, st.scheme_id, "scheme_id")
    if st.start_time == st.end_time:
        raise api_error(status.HTTP_422_UNPROCESSABLE_ENTITY, "same_times", "end_time")
    for f in ("start_time", "end_time"):
        v = getattr(st, f)
        if v.second or v.microsecond:
            setattr(st, f, v.replace(second=0, microsecond=0))


register_crud(router, path="/shift-types", model=ShiftType, create=ShiftTypeIn,
              update=partial(ShiftTypeIn, "ShiftTypePatch"),
              out=lambda t: ShiftTypeOut(id=t.id, scheme_id=t.scheme_id, scheme_name=t.scheme.name, name=t.name,
                                         start_time=t.start_time, end_time=t.end_time, sort_order=t.sort_order,
                                         is_active=t.is_active),
              out_model=ShiftTypeOut, order_by=(ShiftType.scheme_id, ShiftType.sort_order), admin_write=True,
              validate=_validate_shift_type)


# --- users -------------------------------------------------------------------
class UserCreate(BaseModel):
    person_id: uuid.UUID
    username: Username
    password: Password
    role: Role = "editor"


class UserPatch(BaseModel):
    username: Username | None = None
    password: Password | None = None  # admin password reset
    role: Role | None = None
    is_active: bool | None = None


class UserAdminOut(BaseModel):
    id: uuid.UUID
    person_id: uuid.UUID
    person_name: str
    person_rank: str
    person_category: str
    username: str
    role: str
    is_active: bool
    created_at: datetime


def user_admin_out(u: User) -> UserAdminOut:
    return UserAdminOut(id=u.id, person_id=u.person_id, person_name=u.person.full_name, person_rank=u.person.rank,
                        person_category=u.person.category, username=u.username, role=u.role,
                        is_active=u.is_active, created_at=u.created_at)


admin_only = [Depends(require_admin)]


@router.get("/users", response_model=list[UserAdminOut], dependencies=admin_only)
def list_users(session: DbSession):
    return [user_admin_out(u) for u in session.scalars(select(User).order_by(User.username)).unique()]


@router.post("/users", response_model=UserAdminOut, status_code=201, dependencies=admin_only)
def create_user(body: UserCreate, session: AuditedSession):
    ensure_active(session, Person, body.person_id, "person_id")
    user = User(person_id=body.person_id, username=body.username, password_hash=hash_password(body.password),
                role=body.role)
    session.add(user)
    session.commit()
    session.refresh(user)
    return user_admin_out(user)


@router.patch("/users/{user_id}", response_model=UserAdminOut)
def update_user(user_id: uuid.UUID, body: UserPatch, session: AuditedSession, me: CurrentUser):
    if not me.is_admin:
        raise api_error(status.HTTP_403_FORBIDDEN, "forbidden_admin")
    user = get_or_404(session, User, user_id)
    data = body.model_dump(exclude_unset=True, exclude_none=True)
    if user.id == me.id and (data.get("role", "admin") != "admin" or data.get("is_active") is False):
        raise api_error(status.HTTP_409_CONFLICT, "self_lockout", "role" if "role" in data else "is_active")
    if "password" in data:
        user.password_hash = hash_password(data.pop("password"))
    for k, v in data.items():
        setattr(user, k, v)
    session.commit()
    session.refresh(user)
    return user_admin_out(user)


# --- own password (any user) -------------------------------------------------
class PasswordChange(BaseModel):
    current_password: str
    new_password: Password


@router.post("/auth/password", status_code=204, tags=["auth"])
def change_own_password(body: PasswordChange, session: AuditedSession, me: CurrentUser):
    user = get_or_404(session, User, me.id)
    if not verify_password(body.current_password, user.password_hash):
        raise api_error(status.HTTP_409_CONFLICT, "wrong_password", "current_password")
    user.password_hash = hash_password(body.new_password)
    session.commit()
