from datetime import datetime, timedelta

from sqlalchemy import select, text

from app.config import TZ
from app.handovers import generate, tick
from app.models import Handover, Shift, ShiftType
from tests.conftest import login


def _pair(db, end: datetime) -> tuple[Shift, Shift]:
    """A fresh outgoing shift ending at `end` and the incoming one starting then (odd seconds: no clash
    with seeded shifts)."""
    st = db.scalars(select(ShiftType)).first()
    end = end.replace(microsecond=0) + timedelta(seconds=7)
    out = Shift(shift_type_id=st.id, starts_at=end - timedelta(hours=8), ends_at=end)
    inc = Shift(shift_type_id=st.id, starts_at=end, ends_at=end + timedelta(hours=8))
    db.add_all([out, inc])
    db.flush()
    db.refresh(out)
    db.refresh(inc)
    return out, inc


def _clear_pending(db):
    db.execute(text("UPDATE handovers SET status = 'completed' WHERE status = 'pending'"))


def test_draft_generated_and_synced(db):
    _clear_pending(db)
    now = datetime.now(TZ)
    out, inc = _pair(db, now + timedelta(minutes=20))
    tick(db, now)
    h = db.scalar(select(Handover).where(Handover.outgoing_shift_id == out.id))
    assert h is not None and h.status == "pending" and h.incoming_shift_id == inc.id
    kinds = {i.kind for i in h.items}
    assert "incident_open" in kinds or "incident_opened" in kinds
    assert all(i.is_open for i in h.items if i.kind in {"incident_open", "equipment_down", "work_pending"})

    # a new incident before the shift end shows up on the next tick; acks of other items are kept
    first = h.items[0]
    first.acknowledged = True
    db.execute(text("INSERT INTO incidents (description, site_id) SELECT 'תקלת בדיקה', id FROM sites LIMIT 1"))
    tick(db, now + timedelta(minutes=1))
    db.refresh(h)
    assert any(i.summary.endswith("תקלת בדיקה") and i.kind == "incident_opened" for i in h.items)
    assert next(i for i in h.items if i.id == first.id).acknowledged


def test_lock_checklist_and_sign(client, db):
    _clear_pending(db)
    login(client)
    now = datetime.now(TZ)
    out, _ = _pair(db, now - timedelta(minutes=10))
    h = generate(db, out, now - timedelta(minutes=11))
    db.flush()

    st = client.get("/api/handovers/status").json()
    assert st["locked"] is True and str(h.id) in st["pending"]
    site = client.get("/api/sites").json()[0]
    r = client.post("/api/incidents", json={"site_id": site["id"], "description": "x"})
    assert r.status_code == 423 and r.json()["detail"]["code"] == "system_locked"

    r = client.put(f"/api/handovers/{h.id}/notes", json={"outgoing_notes": "  לבדוק את הממסר  "})
    assert r.status_code == 200 and r.json()["outgoing_notes"] == "לבדוק את הממסר"
    r = client.post(f"/api/handovers/{h.id}/complete")
    assert r.status_code == 409 and r.json()["detail"]["code"] == "handover_open_items"

    for item in client.get(f"/api/handovers/{h.id}").json()["items"]:
        if item["is_open"]:
            r = client.put(f"/api/handovers/{h.id}/items/{item['id']}", json={"acknowledged": True})
            assert r.status_code == 200
    acked = [i for i in r.json()["items"] if i["acknowledged"]]
    assert acked and all(i["acknowledged_by_name"] for i in acked)

    r = client.post(f"/api/handovers/{h.id}/complete")
    assert r.status_code == 200, r.text
    assert r.json()["status"] == "completed" and r.json()["completed_by_name"]
    assert client.get("/api/handovers/status").json()["locked"] is False
    assert client.post("/api/incidents", json={"site_id": site["id"], "description": "x"}).status_code == 201
    # a finished handover is read-only and shows in the recent list
    assert client.put(f"/api/handovers/{h.id}/notes", json={"outgoing_notes": "y"}).status_code == 409
    assert str(h.id) in [x["id"] for x in client.get("/api/handovers/recent?limit=5").json()]


def test_skip_after_grace(db):
    _clear_pending(db)
    now = datetime.now(TZ)
    out, _ = _pair(db, now - timedelta(minutes=50))
    tick(db, now)  # late generation inside the grace period
    h = db.scalar(select(Handover).where(Handover.outgoing_shift_id == out.id))
    assert h.status == "pending"
    tick(db, now + timedelta(minutes=15))
    db.refresh(h)
    assert h.status == "skipped"
    row = db.execute(text("""SELECT message, changes, shift_id FROM audit_log
                             WHERE entity_type = 'handovers' AND entity_id = :i AND action = 'system'"""),
                     {"i": str(h.id)}).one()
    assert row.message == "Handover not performed" and row.shift_id == out.id and "shift" in row.changes
