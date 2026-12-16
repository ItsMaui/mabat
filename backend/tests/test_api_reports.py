"""Reports (spec 4.12): trends over a date range, computed live."""
from datetime import date, datetime, timedelta

from sqlalchemy import text

from app.config import TZ
from tests.conftest import login

D = date(2027, 3, 1)  # a week away from the seeded data


def _at(day: int, hour: int) -> datetime:
    return datetime(2027, 3, day, hour, tzinfo=TZ)


def _get(client, a: date, b: date):
    return client.get("/api/reports", params={"date_from": str(a), "date_to": str(b)})


def test_range_validation(client):
    login(client)
    r = _get(client, D, D - timedelta(days=1))
    assert r.status_code == 422 and r.json()["detail"]["code"] == "range_order"
    r = _get(client, D, D + timedelta(days=366))
    assert r.status_code == 422 and r.json()["detail"] == {"code": "range_too_long", "field": "date_to",
                                                           "params": {"max": 366}}
    assert _get(client, D, D + timedelta(days=365)).json()["granularity"] == "month"
    assert _get(client, D, D + timedelta(days=60)).json()["granularity"] == "week"


def test_incidents_works_operators(client, db):
    login(client)
    site = client.get("/api/sites").json()[0]

    def incident(opened: datetime, closed: datetime | None = None):
        db.execute(text("""INSERT INTO incidents (site_id, description, opened_at, status, closed_at)
                           VALUES (:s, 'תקלת דוח', :o, CAST(:st AS incident_status), :c)"""),
                   {"s": site["id"], "o": opened, "c": closed, "st": "closed" if closed else "open"})

    incident(_at(2, 8), _at(2, 12))      # 4h
    incident(_at(3, 8), _at(4, 8))       # 24h
    incident(_at(5, 8))                  # still open
    incident(_at(6, 23), _at(8, 1))      # closed after the range
    ot = client.get("/api/outage-types").json()[0]
    ex = next(p for p in client.get("/api/people").json() if p["is_active"])
    w = client.post("/api/works", json={
        "purpose": "עבודת דוח", "date_from": "2027-03-03", "date_to": "2027-03-03", "time_from": "08:00",
        "time_to": "16:00", "executor_id": ex["id"], "sites": [{"site_id": site["id"]}],
        "outages": [{"outage_type_id": ot["id"], "starts_at": "2027-03-03T09:00", "ends_at": "2027-03-03T12:00"}]})
    assert w.status_code == 201, w.text
    db.execute(text("UPDATE works SET status = 'done' WHERE id = :w"), {"w": w.json()["id"]})

    op = next(p for p in client.get("/api/people").json() if p["category"] == "shift_operator" and p["is_active"])
    st = db.scalar(text("SELECT id FROM shift_types LIMIT 1"))
    for start, hours in [(_at(2, 8), 8), (_at(3, 0), 8)]:
        sid = db.scalar(text("INSERT INTO shifts (shift_type_id, starts_at, ends_at) VALUES (:t, :a, :b) RETURNING id"),
                        {"t": st, "a": start, "b": start + timedelta(hours=hours)})
        db.execute(text("INSERT INTO shift_assignments VALUES (:s, :p)"), {"s": sid, "p": op["id"]})

    r = _get(client, D, D + timedelta(days=6))
    assert r.status_code == 200, r.text
    rep = r.json()
    k = rep["kpis"]
    assert rep["granularity"] == "day" and len(rep["incidents_series"]) == 7
    assert (k["incidents_opened"], k["incidents_closed"], k["median_close_hours"], k["open_at_end"]) == \
        (4, 2, 14.0, rep["previous"]["open_at_end"] + 2)  # + the seeded open ones
    assert (k["works"], k["works_done"], k["outage_hours"]) == (1, 1, 3.0)
    assert rep["incidents_series"][1] == {"start": "2027-03-02", "opened": 1, "closed": 1}
    row = rep["incidents_by_site"][0]
    assert row["site_id"] == site["id"] and (row["opened"], row["still_open"], row["median_hours"]) == (4, 2, 14.0)
    assert rep["works_by_status"] == {"done": 1}
    assert rep["outages_by_type"] == [{"outage_type_id": ot["id"], "name": ot["name"], "outages": 1, "hours": 3.0}]
    load = next(o for o in rep["operators"] if o["person_id"] == op["id"])
    assert (load["shifts"], load["hours"], load["nights"]) == (2, 16.0, 1)
    assert rep["previous"]["incidents_opened"] == 0


def test_equipment_availability(client, db):
    login(client)
    unit = client.get("/api/units").json()[0]
    etype = client.get("/api/equipment-types").json()[0]
    e = client.post("/api/equipment", json={"type_id": etype["id"], "serial_number": "R-1", "unit_id": unit["id"],
                                            "status": "up", "grid_ref": "210000/740000"})
    assert e.status_code == 201, e.text
    eid = e.json()["id"]
    a = datetime.now(TZ).date() - timedelta(days=10)
    start = datetime.combine(a, datetime.min.time(), TZ)
    db.execute(text("UPDATE audit_log SET created_at = :t WHERE entity_type = 'equipment' AND entity_id = :e"),
               {"t": start - timedelta(days=1), "e": eid})
    for at, old, new in [(start + timedelta(hours=24), "up", "down"), (start + timedelta(hours=36), "down", "up")]:
        db.execute(text("""INSERT INTO audit_log (entity_type, entity_id, action, changes, created_at)
                           VALUES ('equipment', :e, 'update', CAST(:c AS jsonb), :t)"""),
                   {"e": eid, "t": at, "c": f'{{"status": {{"old": "{old}", "new": "{new}"}}}}'})

    rep = _get(client, a, a + timedelta(days=2)).json()
    row = next(r for r in rep["equipment"] if r["equipment_id"] == eid)
    assert (row["down_hours"], row["downs"]) == (12.0, 1)
    assert abs(row["availability"] - (1 - 12 / 72)) < 1e-3
    assert row["unit_name"] == unit["name"] and row["label"].endswith("R-1")


def test_viewer_can_read(client):
    from tests.test_permissions import _user
    name = _user(client, "viewer", 0)
    login(client, name, "secret1")
    assert _get(client, D, D).status_code == 200
