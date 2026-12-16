"""Operations log (spec 4.15)."""
from datetime import datetime, timedelta

from sqlalchemy import select

from app.config import TZ
from app.handovers import collect_items
from tests.conftest import login
from tests.test_api_daily_order import _slides
from tests.test_api_handovers import _pair


def _local(d: datetime) -> str:
    return d.astimezone(TZ).strftime("%Y-%m-%dT%H:%M")


def test_write_edit_delete(client):
    login(client)
    site = client.get("/api/sites").json()[0]
    r = client.post("/api/log", json={"body": "  שיחה עם האתר  ", "kind": "call", "site_id": site["id"]})
    assert r.status_code == 201, r.text
    e = r.json()
    assert e["body"] == "שיחה עם האתר" and e["kind"] == "call" and e["site"]["name"] == site["name"]
    assert e["author_name"] and not e["is_important"] and not e["edited"]
    assert e["shift"] is not None  # seeded shifts cover now

    at = datetime.now(TZ) - timedelta(hours=30)
    r = client.put(f"/api/log/{e['id']}", json={"body": "שיחה מתוקנת", "kind": "report", "is_important": True,
                                               "occurred_at": _local(at)})
    assert r.status_code == 200, r.text
    assert r.json()["is_important"] and r.json()["site"] is None

    day = at.astimezone(TZ).date()
    got = client.get("/api/log", params={"date_from": str(day), "date_to": str(day), "important": "true"}).json()
    assert any(x["id"] == e["id"] for x in got)
    assert not any(x["id"] == e["id"] for x in client.get("/api/log", params={"kind": "note"}).json())
    assert any(x["id"] == e["id"] for x in client.get("/api/log", params={"q": "מתוקנת"}).json())

    hist = client.get(f"/api/audit/log_entries/{e['id']}").json()["entries"]
    assert sorted(h["action"] for h in hist) == ["insert", "update"]
    assert client.delete(f"/api/log/{e['id']}").status_code == 204
    assert client.put(f"/api/log/{e['id']}", json={"body": "x"}).status_code == 404


def test_validation(client):
    login(client)
    r = client.post("/api/log", json={"body": "   "})
    assert r.status_code == 422 and r.json()["detail"]["field"] == "body"
    future = datetime.now(TZ) + timedelta(hours=1)
    r = client.post("/api/log", json={"body": "x", "occurred_at": _local(future)})
    assert r.status_code == 422 and r.json()["detail"]["code"] == "occurred_in_future"
    r = client.post("/api/log", json={"body": "x", "kind": "gossip"})
    assert r.status_code == 422


def test_viewer_reads_only(client):
    from tests.test_permissions import _user
    login(client, _user(client, "viewer", 0), "secret1")
    assert client.get("/api/log").status_code == 200
    assert client.post("/api/log", json={"body": "x"}).status_code == 403


def test_handover_and_daily_order(client, db):
    login(client)
    now = datetime.now(TZ)
    out, inc = _pair(db, now + timedelta(minutes=20))
    important = client.post("/api/log", json={"body": "הנחיה חשובה לבדיקה", "kind": "instruction",
                                              "is_important": True}).json()
    plain = client.post("/api/log", json={"body": "רישום רגיל לבדיקה"}).json()
    items = {str(i.entity_id): i for i in collect_items(db, out, inc) if i.entity_type == "log_entry"}
    assert items[important["id"]].is_open and items[important["id"]].kind == "log_important"
    assert not items[plain["id"]].is_open and items[plain["id"]].summary.endswith("רישום רגיל לבדיקה")

    r = client.get(f"/api/daily-order?day={now.date()}&classification=שמור")
    text = "\n".join(_slides(r.content))
    assert "הנחיה חשובה לבדיקה" in text and "רישום רגיל לבדיקה" not in text
