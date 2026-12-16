from datetime import datetime, timedelta

from app.config import TZ
from tests.conftest import login


def test_central_log_filters_and_records(client):
    login(client)
    site = client.get("/api/sites").json()[0]
    inc = client.post("/api/incidents", json={"site_id": site["id"], "description": "נפילת קו בדיקה"}).json()
    client.post(f"/api/incidents/{inc['id']}/updates", json={"body": "בוצע אתחול"})
    today = datetime.now(TZ).date().isoformat()

    r = client.get(f"/api/audit?group=incidents&date_from={today}&date_to={today}")
    assert r.status_code == 200, r.text
    mine = [e for e in r.json()["entries"] if e["record_id"] == inc["id"]]
    types = {e["entity_type"] for e in mine}
    assert types == {"incidents", "incident_updates"}  # the update row belongs to its incident
    assert all(e["record_type"] == "incidents" and e["record_label"] == "נפילת קו בדיקה" for e in mine)
    assert all(e["user_name"] for e in mine)
    assert r.json()["refs"].get(site["id"]) == site["name"]

    # only works: none of these
    r = client.get(f"/api/audit?group=works&date_from={today}")
    assert all(e["entity_type"].startswith("work") for e in r.json()["entries"])
    # actions + system user
    r = client.get("/api/audit?action=delete&action=system&limit=50")
    assert all(e["action"] in ("delete", "system") for e in r.json()["entries"])
    r = client.get("/api/audit?user=system&limit=20")
    assert all(e["user_name"] is None for e in r.json()["entries"])
    # nothing in the far past
    past = (datetime.now(TZ) - timedelta(days=4000)).date().isoformat()
    assert client.get(f"/api/audit?date_to={past}").json()["entries"] == []

    # paging: newest first, `before` continues where the page ended
    p1 = client.get("/api/audit?limit=3").json()
    p2 = client.get(f"/api/audit?limit=3&before={p1['next_before']}").json()
    ids = [e["id"] for e in p1["entries"] + p2["entries"]]
    assert ids == sorted(ids, reverse=True) and len(set(ids)) == 6

    f = client.get(f"/api/audit/filters?date_from={today}&date_to={today}").json()
    assert any(u["name"] for u in f["users"])
    assert client.get("/api/audit?user=nope").status_code == 422
