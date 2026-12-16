from datetime import datetime, timedelta

from app.config import TZ
from tests.conftest import login


def test_dashboard_snapshot(client):
    assert client.get("/api/dashboard").status_code == 401
    login(client)

    site = client.get("/api/sites").json()[0]
    inc = client.post("/api/incidents", json={"site_id": site["id"], "description": "בדיקת לוח בקרה"}).json()
    eq = next(e for e in client.get("/api/equipment").json() if e["status"] == "up")
    client.patch(f"/api/equipment/{eq['id']}", json={"status": "down"})

    # a running work with an outage active now and one starting later today
    now = datetime.now(TZ).replace(second=0, microsecond=0)
    today = now.date()
    person = client.get("/api/people").json()[0]
    outage_type = client.get("/api/outage-types").json()[0]
    fmt = lambda t: t.strftime("%Y-%m-%dT%H:%M")  # noqa: E731
    w = client.post("/api/works", json={
        "purpose": "עבודה ללוח", "date_from": today.isoformat(), "date_to": (today + timedelta(days=1)).isoformat(),
        "time_from": "00:00", "time_to": "23:59", "executor_id": person["id"],
        "sites": [{"site_id": site["id"]}],
        "outages": [{"outage_type_id": outage_type["id"], "starts_at": fmt(now - timedelta(minutes=30)),
                     "ends_at": fmt(now + timedelta(minutes=30))},
                    {"outage_type_id": outage_type["id"], "starts_at": fmt(now + timedelta(hours=2)),
                     "ends_at": fmt(now + timedelta(hours=3))}],
    })
    assert w.status_code == 201, w.text
    wid = w.json()["id"]

    def get():
        r = client.get("/api/dashboard")
        assert r.status_code == 200, r.text
        return r.json()

    d = get()
    assert inc["id"] in [i["id"] for i in d["incidents_open"]]
    down = next(e for e in d["equipment_down"] if e["id"] == eq["id"])
    assert down["down_since"] is not None
    assert wid in [x["id"] for x in d["works_today"]]
    assert wid not in [x["id"] for x in d["works_tomorrow"]]
    assert wid not in [o["work_id"] for o in d["outages_active"]]  # draft: outages don't count yet

    client.post(f"/api/works/{wid}/status", json={"status": "pending_approval"})
    d = get()
    status = next(x for x in d["works_today"] if x["id"] == wid)["status"]
    if status == "pending_approval":
        assert wid in [x["id"] for x in d["works_pending"]]
        for a in next(x for x in d["works_pending"] if x["id"] == wid)["approvals"]:
            client.patch(f"/api/works/{wid}/approvals/{a['approver_id']}", json={"status": "approved"})
    client.post(f"/api/works/{wid}/status", json={"status": "in_progress"})

    d = get()
    assert [o["work_id"] for o in d["outages_active"]].count(wid) == 1
    assert [o["work_id"] for o in d["outages_upcoming"]].count(wid) == 1
    assert wid not in [x["id"] for x in d["works_pending"]]
    assert all(i["status"] != "closed" for i in d["incidents_open"])
    assert isinstance(d["current_shifts"], list) and isinstance(d["next_shifts"], list)
