"""System lock: while a handover is overdue (view `system_lock`), the API is read-only except for
signing in/out and the handover screen. Applied to every /api route (router dependency), so the
UI cannot bypass it."""
from fastapi import Request, status

from app.deps import DbSession
from app.errors import api_error
from app.handovers import locked

READ_METHODS = {"GET", "HEAD", "OPTIONS"}
ALWAYS_WRITABLE = ("/api/auth/", "/api/handovers")


def enforce_lock(request: Request, session: DbSession) -> None:
    if request.method in READ_METHODS or request.url.path.startswith(ALWAYS_WRITABLE):
        return
    if locked(session):
        raise api_error(status.HTTP_423_LOCKED, "system_locked")
