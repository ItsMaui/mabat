from collections.abc import Iterator
from typing import Annotated

from fastapi import Depends, HTTPException, Request, status
from sqlalchemy.orm import Session

from app.config import settings
from app.db import SessionLocal, get_session
from app.errors import api_error
from app.models import User
from app.security import decode_token
from app.shifts import audit_shift_for


def current_user(request: Request, session: Annotated[Session, Depends(get_session)]) -> User:
    token = request.cookies.get(settings.cookie_name)
    user_id = decode_token(token) if token else None
    user = session.get(User, user_id) if user_id else None
    if user is None or not user.is_active or not user.person.is_active:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "not authenticated")
    return user


CurrentUser = Annotated[User, Depends(current_user)]


def require_admin(user: CurrentUser) -> User:
    if not user.is_admin:
        raise api_error(status.HTTP_403_FORBIDDEN, "forbidden_admin")
    return user


def audited_session(user: CurrentUser) -> Iterator[Session]:
    """Session for writes: every transaction carries user + shift for the audit trigger."""
    with SessionLocal() as session:
        session.info["user_id"] = user.id
        session.info["shift_id"] = audit_shift_for(session, user.person_id)
        session.rollback()  # end the lookup transaction so the next one carries the context
        yield session


DbSession = Annotated[Session, Depends(get_session)]
AuditedSession = Annotated[Session, Depends(audited_session)]
