from datetime import datetime, timedelta

import pytest
from sqlalchemy import text
from sqlalchemy.exc import DBAPIError

from app.config import TZ
from app.models import Shift, User
from app.shifts import active_shifts, audit_shift_for


def _one(db, sql, **p):
    return db.execute(text(sql), p).scalar()


def test_audit_records_user_and_shift(db):
    user = db.query(User).filter_by(username="admin").one()
    shift_id = _one(db, "SELECT id FROM shifts ORDER BY starts_at LIMIT 1")
    db.execute(text("SELECT set_config('app.user_id', :u, true), set_config('app.shift_id', :s, true)"),
               {"u": str(user.id), "s": str(shift_id)})
    site_id = _one(db, "SELECT id FROM sites LIMIT 1")
    db.execute(text("UPDATE sites SET grid_ref = 'TEST' WHERE id = :i"), {"i": site_id})
    row = db.execute(text("""SELECT user_id, shift_id, changes FROM audit_log
                             WHERE entity_type='sites' AND entity_id=:i AND action='update'
                             ORDER BY id DESC LIMIT 1"""), {"i": str(site_id)}).one()
    assert row.user_id == user.id and row.shift_id == shift_id
    assert row.changes["grid_ref"]["new"] == "TEST"
    assert "updated_at" not in row.changes


def test_password_hash_never_in_audit(db):
    db.execute(text("UPDATE users SET password_hash = 'x' WHERE username = 'admin'"))
    leaked = _one(db, "SELECT count(*) FROM audit_log WHERE entity_type='users' AND changes::text LIKE '%$2b$%'")
    assert leaked == 0
    last = _one(db, "SELECT changes FROM audit_log WHERE entity_type='users' ORDER BY id DESC LIMIT 1")
    assert last == {"password_hash": {"old": "[REDACTED]", "new": "[REDACTED]"}}


def test_only_operators_can_be_assigned(db):
    with pytest.raises(DBAPIError, match="shift_operator"):
        with db.begin_nested():
            db.execute(text("""INSERT INTO shift_assignments
                SELECT (SELECT id FROM shifts LIMIT 1), (SELECT id FROM people WHERE category='other' LIMIT 1)"""))


def test_approver_contact_must_be_other(db):
    with pytest.raises(DBAPIError, match="other"):
        with db.begin_nested():
            db.execute(text("""INSERT INTO approvers (unit_id, contact_id)
                SELECT (SELECT id FROM units LIMIT 1), (SELECT id FROM people WHERE category='shift_operator' LIMIT 1)"""))


def test_lock_window_is_shift_end_plus_60_minutes(db):
    now = datetime.now(TZ)
    st = _one(db, "SELECT id FROM shift_types LIMIT 1")

    def make_handover(out_end: datetime) -> str:
        out_id = _one(db, "INSERT INTO shifts (shift_type_id, starts_at, ends_at) VALUES (:t, :s, :e) RETURNING id",
                      t=st, s=out_end - timedelta(hours=8), e=out_end)
        in_id = _one(db, "INSERT INTO shifts (shift_type_id, starts_at, ends_at) VALUES (:t, :s, :e) RETURNING id",
                     t=st, s=out_end, e=out_end + timedelta(hours=8))
        return str(_one(db, "INSERT INTO handovers (outgoing_shift_id, incoming_shift_id) VALUES (:o, :i) RETURNING id",
                        o=out_id, i=in_id))

    locked = make_handover(now - timedelta(minutes=30))     # inside grace -> locked
    expired = make_handover(now - timedelta(minutes=90))    # grace over -> not locked
    not_yet = make_handover(now + timedelta(minutes=20))    # draft phase -> not locked
    ids = {str(r) for r in db.execute(text("SELECT handover_id FROM system_lock")).scalars()}
    assert locked in ids and expired not in ids and not_yet not in ids

    db.execute(text("UPDATE handovers SET status='completed' WHERE id=:i"), {"i": locked})
    assert locked not in {str(r) for r in db.execute(text("SELECT handover_id FROM system_lock")).scalars()}


def test_audit_shift_prefers_assigned_shift_when_overlapping(db):
    now = datetime.now(TZ)
    st = _one(db, "SELECT id FROM shift_types LIMIT 1")
    op = _one(db, "SELECT id FROM people WHERE category='shift_operator' LIMIT 1")
    early = _one(db, "INSERT INTO shifts (shift_type_id, starts_at, ends_at) VALUES (:t, :s, :e) RETURNING id",
                 t=st, s=now - timedelta(days=400, hours=4), e=now - timedelta(days=400) + timedelta(hours=4))
    late = _one(db, "INSERT INTO shifts (shift_type_id, starts_at, ends_at) VALUES (:t, :s, :e) RETURNING id",
                t=st, s=now - timedelta(days=400, hours=1), e=now - timedelta(days=400) + timedelta(hours=7))
    db.execute(text("INSERT INTO shift_assignments VALUES (:s, :p)"), {"s": early, "p": op})
    at = now - timedelta(days=400)
    assert {s.id for s in active_shifts(db, at)} == {early, late}
    assert audit_shift_for(db, op, at) == early          # assigned one wins
    other = _one(db, "SELECT id FROM people WHERE category='shift_operator' AND id <> :p LIMIT 1", p=op)
    assert audit_shift_for(db, other, at) == late       # otherwise latest started
    assert isinstance(db.get(Shift, early), Shift)
