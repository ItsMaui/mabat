"""Database engine and sessions.

Every transaction gets `app.user_id` / `app.shift_id` set (transaction-local),
so the DB audit trigger can record who did what and in which shift.
"""
from collections.abc import Iterator

from sqlalchemy import create_engine, event, text
from sqlalchemy.orm import Session, sessionmaker

from app.config import settings

engine = create_engine(settings.database_url, pool_pre_ping=True)
SessionLocal = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)


@event.listens_for(Session, "after_begin")
def _set_audit_context(session: Session, transaction, connection) -> None:
    user_id = session.info.get("user_id")
    shift_id = session.info.get("shift_id")
    connection.execute(
        text("SELECT set_config('app.user_id', :u, true), set_config('app.shift_id', :s, true)"),
        {"u": str(user_id) if user_id else "", "s": str(shift_id) if shift_id else ""},
    )


def get_session() -> Iterator[Session]:
    with SessionLocal() as session:
        yield session
