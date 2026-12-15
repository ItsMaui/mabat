from datetime import datetime, timedelta

from app.config import TZ
from tests.conftest import login


def _refs(client):
    site = next(s for s in client.get("/api/sites").json() if s["is_active"])
    eq = next(e for e in client.get("/api/equipment").json() if e["is_active"])
    return site, eq


def test_create_validation_and_edit(client):
    login(client)
    site, eq = _refs(client)
    r = client.post("/api/incidents", json={"description": "x"})
    assert r.status_code == 422 and r.json()["detail"]["code"] == "site_or_equipment"
    future = (datetime.now(TZ) + timedelta(hours=2)).strftime("%Y-%m-%dT%H:%M")
    r = client.post("/api/incidents", json={"site_id": site["id"], "description": "x", "opened_at": future})
    assert r.status_code == 422 and r.json()["detail"]["code"] == "opened_in_future"

    r = client.post("/api/incidents", json={"equipment_id": eq["id"], "description": "  נפילת קו  "})
    assert r.status_code == 201, r.text
    inc = r.json()
    assert inc["status"] == "open" and inc["description"] == "נפילת קו" and inc["closed_at"] is None
    assert inc["equipment"]["id"] == eq["id"] and inc["site"] is None and inc["opened_by_name"]

    r = client.put(f"/api/incidents/{inc['id']}", json={"site_id": site["id"], "equipment_id": eq["id"],
                                                        "description": "נפילת קו באתר", "opened_at": "2026-01-05T07:30"})
    assert r.status_code == 200, r.text
    assert r.json()["site"]["id"] == site["id"]
    assert datetime.fromisoformat(r.json()["opened_at"]).astimezone(TZ).strftime("%d/%m %H:%M") == "05/01 07:30"


def test_status_flow_thread_and_close(client):
    login(client)
    site, _ = _refs(client)
    inc = client.post("/api/incidents", json={"site_id": site["id"], "description": "תקלה"}).json()
    iid = inc["id"]

    r = client.post(f"/api/incidents/{iid}/updates", json={"body": "בוצע אתחול"})
    assert r.status_code == 201 and r.json()["updates_count"] == 1
    assert r.json()["last_update"]["body"] == "בוצע אתחול"

    r = client.post(f"/api/incidents/{iid}/status", json={"status": "waiting_external", "note": "ממתין לספק"})
    assert r.status_code == 200
    d = r.json()
    assert d["status"] == "waiting_external" and d["updates_count"] == 2
    assert [(e["old"], e["new"]) for e in d["status_events"]] == [("open", "waiting_external")]

    assert client.post(f"/api/incidents/{iid}/status", json={"status": "waiting_external"}).status_code == 409

    d = client.post(f"/api/incidents/{iid}/status", json={"status": "closed"}).json()
    assert d["status"] == "closed" and d["closed_at"]
    # closed: no updates or edits until reopened
    assert client.post(f"/api/incidents/{iid}/updates", json={"body": "x"}).status_code == 409
    assert client.put(f"/api/incidents/{iid}", json={"site_id": site["id"], "description": "y"}).status_code == 409

    d = client.post(f"/api/incidents/{iid}/status", json={"status": "open"}).json()
    assert d["status"] == "open" and d["closed_at"] is None and len(d["status_events"]) == 3

    hist = client.get(f"/api/audit/incidents/{iid}").json()["entries"]
    assert {e["entity_type"] for e in hist} == {"incidents", "incident_updates"}


def test_list_filters(client):
    login(client)
    site, eq = _refs(client)
    a = client.post("/api/incidents", json={"site_id": site["id"], "description": "a",
                                            "opened_at": "2026-02-10T23:30"}).json()
    b = client.post("/api/incidents", json={"equipment_id": eq["id"], "description": "b",
                                            "opened_at": "2026-02-11T00:30"}).json()
    client.post(f"/api/incidents/{b['id']}/status", json={"status": "closed"})

    ids = lambda q: {i["id"] for i in client.get(f"/api/incidents?{q}").json()}  # noqa: E731
    assert ids("date_from=2026-02-10&date_to=2026-02-10") == {a["id"]}  # Israel calendar day
    assert ids("date_from=2026-02-11&date_to=2026-02-11") == {b["id"]}
    assert a["id"] in ids(f"site_id={site['id']}") and b["id"] not in ids(f"site_id={site['id']}")
    assert b["id"] in ids(f"equipment_id={eq['id']}")
    open_ids = ids("status=open&status=in_progress&status=waiting_external")
    assert a["id"] in open_ids and b["id"] not in open_ids
