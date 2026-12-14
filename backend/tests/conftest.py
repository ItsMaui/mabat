"""Tests run against DATABASE_URL (migrated + seeded). Every test runs in a
transaction that is rolled back, so the DB is left untouched."""
import pytest
from sqlalchemy import text
from sqlalchemy.orm import Session

from app.db import engine


@pytest.fixture
def db():
    try:
        conn = engine.connect()
    except Exception as e:  # pragma: no cover
        pytest.skip(f"database not reachable: {e}")
    trans = conn.begin()
    session = Session(bind=conn, join_transaction_mode="create_savepoint")
    try:
        if not session.execute(text("SELECT EXISTS (SELECT 1 FROM people)")).scalar():
            pytest.skip("database not seeded (python -m app.seed)")
        yield session
    finally:
        session.close()
        trans.rollback()
        conn.close()
