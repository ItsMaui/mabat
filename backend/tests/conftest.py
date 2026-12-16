"""Tests run against DATABASE_URL (migrated + seeded). Every test runs inside one
outer transaction that is rolled back, so the DB is left untouched; API sessions
join it with savepoints."""
import pytest
from fastapi import Depends
from fastapi.testclient import TestClient
from sqlalchemy import text
from sqlalchemy.orm import Session

from app.config import settings
from app.db import engine, get_session
from app.deps import audited_session, current_user
from app.main import app
from app.models import User
from app.shifts import audit_shift_for


@pytest.fixture
def conn():
    try:
        c = engine.connect()
    except Exception as e:  # pragma: no cover
        pytest.skip(f"database not reachable: {e}")
    trans = c.begin()
    if not c.execute(text("SELECT EXISTS (SELECT 1 FROM people)")).scalar():
        trans.rollback()
        c.close()
        pytest.skip("database not seeded (python -m app.seed)")
    # a pending handover in the dev DB would lock writes (423); tests start unlocked (rolled back after)
    c.execute(text("UPDATE handovers SET status = 'completed' WHERE status = 'pending'"))
    yield c
    trans.rollback()
    c.close()


def _session(c) -> Session:
    return Session(bind=c, join_transaction_mode="create_savepoint", expire_on_commit=False, autoflush=False)


@pytest.fixture
def db(conn):
    s = _session(conn)
    yield s
    s.close()


@pytest.fixture
def client(conn, tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "data_dir", str(tmp_path))
    monkeypatch.setattr(settings, "scheduler_enabled", False)

    def session_override():
        # Read-only session (e.g. loading the current user). It opens its savepoint
        # *before* the request's write session; closing it with a rollback would
        # discard that write too, so release the savepoint instead.
        s = _session(conn)
        try:
            yield s
        finally:
            if s.in_transaction():
                s.commit()
            s.close()

    def audited_override(user: User = Depends(current_user)):
        s = _session(conn)
        s.info["user_id"] = user.id
        s.info["shift_id"] = audit_shift_for(s, user.person_id)
        try:
            yield s
        finally:
            s.close()

    app.dependency_overrides[get_session] = session_override
    app.dependency_overrides[audited_session] = audited_override
    with TestClient(app) as c:
        yield c
    app.dependency_overrides.clear()


def login(client: TestClient, username: str = "admin", password: str = "mabat123") -> TestClient:
    r = client.post("/api/auth/login", json={"username": username, "password": password})
    assert r.status_code == 200, r.text
    return client
