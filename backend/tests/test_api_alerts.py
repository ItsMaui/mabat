from datetime import datetime, timedelta

from sqlalchemy import text

from app.api.alerts import compute_alerts
from app.config import TZ
from tests.conftest import login

NOW = datetime(2027, 3, 10, 12, 0, tzinfo=TZ)  # fixed "now", away from the seeded data


def _iso(d: datetime) -> str:
    return d.strftime("%Y-%m-%dT%H:%M")


def _by_id(db):
    return {a.id: a for a in compute_alerts(db, NOW)}


def test_supernova_chazlash(client, db):
    login(client)
    unit = client.get("/api/units").json()[0]
    platform = client.post("/api/platforms", json={"name": "פלטפורמת התראות"}).json()
    base = {"serial_number": "X", "platform_id": platform["id"], "unit_id": unit["id"], "sub_unit": "פלוגה א'"}
    ids = {}
    for code, delta in [("A-PAST", -timedelta(hours=1)), ("A-SOON", timedelta(days=3)), ("A-FAR", timedelta(days=9))]:
        r = client.post("/api/supernova-packages", json={**base, "package_code": code, "chazlash_at": _iso(NOW + delta)})
        assert r.status_code == 201, r.text
        ids[code] = r.json()["id"]
    inactive = client.post("/api/supernova-packages",
                           json={**base, "package_code": "A-OFF", "chazlash_at": _iso(NOW - timedelta(days=1))}).json()
    client.patch(f"/api/supernova-packages/{inactive['id']}", json={"is_active": False})

    got = _by_id(db)
    past = got[f"chazlash_passed:danger:{ids['A-PAST']}"]
    assert past.title == "A-PAST" and past.detail == f"{unit['name']} · פלוגה א'"
    assert f"chazlash_soon:warning:{ids['A-SOON']}" in got
    mine = {a.entity_id for a in got.values()}
    assert not {ids["A-FAR"], inactive["id"]} & {str(x) for x in mine}


def test_stale_incidents(client, db):
    login(client)
    site = client.get("/api/sites").json()[0]

    def incident(age: timedelta, status: str = "open") -> str:
        return str(db.scalar(text("""INSERT INTO incidents (site_id, description, opened_at, status, closed_at)
                                     VALUES (:s, 'תקלת בדיקה', :o, CAST(:st AS incident_status),
                                             CASE WHEN CAST(:st AS text) = 'closed' THEN CAST(:o AS timestamptz) END) RETURNING id"""),
                             {"s": site["id"], "o": NOW - age, "st": status}))

    fresh, old, ancient = incident(timedelta(hours=5)), incident(timedelta(hours=30)), incident(timedelta(hours=80))
    closed = incident(timedelta(hours=80), "closed")
    got = _by_id(db)
    assert f"incident_stale:warning:{old}" in got and f"incident_stale:danger:{ancient}" in got
    assert got[f"incident_stale:warning:{old}"].detail == site["name"]
    assert not any(a.endswith(fresh) or a.endswith(closed) for a in got)


def test_works_and_outages(client, db):
    login(client)
    rules = client.get("/api/approval-rules").json()
    ruled = {r["site_id"] for r in rules if r["trigger"] == "site"}
    site_rule = next(r for r in rules if r["trigger"] == "site" and r["is_active"])
    free = next(s for s in client.get("/api/sites").json() if s["id"] not in ruled and s["is_active"])
    outage_type = client.get("/api/outage-types").json()[0]
    ex = next(p for p in client.get("/api/people").json() if p["is_active"])
    day = str(NOW.date())

    def work(time_from: str, sites, outages=()):
        r = client.post("/api/works", json={
            "purpose": f"עבודה {time_from}", "date_from": day, "date_to": day, "time_from": time_from,
            "time_to": "23:00", "executor_id": ex["id"], "sites": sites, "outages": list(outages)})
        assert r.status_code == 201, r.text
        return r.json()

    soon = work("15:00", [{"site_id": site_rule["site_id"]}])            # starts in 3h, draft
    late = work("10:00", [{"site_id": site_rule["site_id"]}])            # should have started already
    rejected = work("18:00", [{"site_id": site_rule["site_id"]}])
    db.execute(text("UPDATE work_approvals SET status = 'rejected' WHERE work_id = :w"), {"w": rejected["id"]})
    db.execute(text("UPDATE works SET status = 'pending_approval' WHERE id = :w"), {"w": rejected["id"]})
    # an approved work: its outage in 1h alerts, the one in 5h does not
    approved = work("12:30", [{"site_id": free["id"]}], [
        {"outage_type_id": outage_type["id"], "starts_at": f"{day}T13:00", "ends_at": f"{day}T14:00"},
        {"outage_type_id": outage_type["id"], "starts_at": f"{day}T17:00", "ends_at": f"{day}T18:00"}])
    db.execute(text("UPDATE works SET status = 'approved' WHERE id = :w"), {"w": approved["id"]})

    got = _by_id(db)
    assert got[f"work_unapproved:warning:{soon['id']}"].detail == next(
        s["name"] for s in client.get("/api/sites").json() if s["id"] == site_rule["site_id"])
    assert f"work_unapproved:danger:{late['id']}" in got
    assert f"work_rejected:danger:{rejected['id']}" in got
    first, second = sorted(approved["outages"], key=lambda o: o["starts_at"])
    alert = got[f"outage_soon:warning:{first['id']}"]
    assert str(alert.entity_id) == approved["id"] and alert.title == outage_type["name"]
    assert not any(k.endswith(second["id"]) for k in got)
    assert not any(k.endswith(approved["id"]) and k.startswith("work_") for k in got)

    # critical first
    sev = [a.severity for a in got.values()]
    assert sev == sorted(sev, key=lambda s: s != "danger")


def test_alerts_endpoint(client):
    assert client.get("/api/alerts").status_code == 401
    login(client, "viewer")
    r = client.get("/api/alerts")
    assert r.status_code == 200 and isinstance(r.json()["alerts"], list)
