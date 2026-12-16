"""Roles (spec 4.9). Each role can do everything the previous one can:

- viewer   (צפייה): reads everything, writes nothing (except their own password / signing in and out)
- editor   (עריכה): works, incidents, shifts, constraints, handovers, orders, descriptors
- approver (אישור): + sets the approval status of works' approvers
- admin    (מנהל):  + settings (approval rules, shift types, order templates, schedule rules, users)

Enforced in the API: `enforce_role` on every /api route (viewers cannot write), `require_role("approver")`
on the approval endpoint, `require_admin` on settings. The UI only hides what a role cannot do.
"""
from typing import Literal

from fastapi import Depends, Request, status

from app.config import settings
from app.deps import CurrentUser, DbSession
from app.errors import api_error
from app.models import User
from app.security import decode_token

Role = Literal["viewer", "editor", "approver", "admin"]
ROLES: tuple[Role, ...] = ("viewer", "editor", "approver", "admin")

READ_METHODS = {"GET", "HEAD", "OPTIONS"}
ANYONE_WRITES = ("/api/auth/",)  # login, logout, own password


def can(user: User, role: Role) -> bool:
    return ROLES.index(user.role) >= ROLES.index(role)


def require_role(role: Role):
    def dep(user: CurrentUser) -> User:
        if not can(user, role):
            raise api_error(status.HTTP_403_FORBIDDEN, f"forbidden_{role}")
        return user
    return Depends(dep)


def enforce_role(request: Request, session: DbSession) -> None:
    """Router dependency: a viewer's writes are refused (403 forbidden_editor). Reads are untouched; a request
    without a valid user is left to the endpoint (401)."""
    if request.method in READ_METHODS or request.url.path.startswith(ANYONE_WRITES):
        return
    token = request.cookies.get(settings.cookie_name)
    user_id = decode_token(token) if token else None
    user = session.get(User, user_id) if user_id else None
    if user is not None and not can(user, "editor"):
        raise api_error(status.HTTP_403_FORBIDDEN, "forbidden_editor")
