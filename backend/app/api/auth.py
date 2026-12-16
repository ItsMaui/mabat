from fastapi import APIRouter, HTTPException, Response, status
from pydantic import BaseModel
from sqlalchemy import select

from app.config import settings
from app.deps import CurrentUser, DbSession
from app.models import User
from app.schemas import UserOut, user_out
from app.security import create_token, verify_password

router = APIRouter(prefix="/auth", tags=["auth"])


class LoginIn(BaseModel):
    username: str
    password: str


@router.post("/login", response_model=UserOut)
def login(body: LoginIn, response: Response, session: DbSession) -> UserOut:
    user = session.scalar(select(User).where(User.username == body.username.strip().lower()))
    if user is None or not user.is_active or not user.person.is_active or not verify_password(body.password, user.password_hash):
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "invalid credentials")
    _set_token(response, user)
    return user_out(user)


def _set_token(response: Response, user: User) -> None:
    response.set_cookie(
        settings.cookie_name,
        create_token(user.id),
        max_age=settings.jwt_ttl_hours * 3600,
        httponly=True,
        samesite="lax",
        secure=settings.cookie_secure,
        path="/",
    )


@router.post("/refresh", response_model=UserOut)
def refresh(user: CurrentUser, response: Response) -> UserOut:
    """A fresh token for the logged-in user: the wall display (מסך קיר) stays logged in while it runs."""
    _set_token(response, user)
    return user_out(user)


@router.post("/logout", status_code=status.HTTP_204_NO_CONTENT)
def logout(response: Response) -> None:
    response.delete_cookie(settings.cookie_name, path="/")


@router.get("/me", response_model=UserOut)
def me(user: CurrentUser) -> UserOut:
    return user_out(user)
