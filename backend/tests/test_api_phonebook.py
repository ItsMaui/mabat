"""Phone book (spec 4.17), contacts, and the record timeline (spec 4.18)."""
from datetime import datetime, timedelta

from sqlalchemy import text

from app.config import TZ
from tests.conftest import login


def test_contacts_crud_and_rules(client):
    login(client)
    unit = client.get("/api/units").json()[0]
    r = client.post("/api/contacts", json={"name": "מוקד בדיקה", "unit_id": unit["id"], "phone": " 03-1234567 ",
                                           "red_phone": "", "notes": ""})
    assert r.status_code == 201, r.text
    c = r.json()
    assert c["phone"] == "03-1234567" and c["red_phone"] is None and c["notes"] is None
    assert c["unit_name"] == unit["name"]

    # a contact needs at least one number
    r = client.post("/api/contacts", json={"name": "בלי מספר"})
    assert r.status_code == 422 and r.json()["detail"] == {"code": "contact_number_required", "field": "phone"}
    r = client.patch(f"/api/contacts/{c['id']}", json={"phone": None})
    assert r.status_code == 422 and r.json()["detail"]["code"] == "contact_number_required"
    r = client.patch(f"/api/contacts/{c['id']}", json={"red_phone": "4455", "phone": None})
    assert r.status_code == 200 and r.json()["phone"] is None
    assert client.post("/api/contacts", json={"name": "x", "phone": "abc"}).status_code == 422

    hist = client.get(f"/api/audit/contacts/{c['id']}").json()["entries"]
    assert sorted(h["action"] for h in hist) == ["insert", "update"]
    hits = client.get("/api/search", params={"q": "מוקד בדיקה"}).json()["groups"]
    assert any(g["kind"] == "contacts" and g["hits"][0]["id"] == c["id"] for g in hits)


def test_person_unit_and_position(client):
    login(client)
    p = next(x for x in client.get("/api/people").json() if x["category"] == "other")
    unit = client.get("/api/units").json()[-1]
    r = client.patch(f"/api/people/{p['id']}", json={"unit_id": unit["id"], "position": "  קצין בדיקות  "})
    assert r.status_code == 200, r.text
    assert r.json()["unit_name"] == unit["name"] and r.json()["position"] == "קצין בדיקות"
    r = client.patch(f"/api/people/{p['id']}", json={"position": ""})
    assert r.status_code == 200 and r.json()["position"] is None
    client.patch(f"/api/units/{unit['id']}", json={"is_active": False})
    r = client.patch(f"/api/people/{p['id']}", json={"unit_id": unit["id"]})
    assert r.status_code == 409 and r.json()["detail"]["code"] == "inactive_reference"


def test_phonebook(client):
    login(client)
    book = client.get("/api/phonebook").json()["entries"]
    people = {e["id"]: e for e in book if e["kind"] == "person"}
    contacts = [e for e in book if e["kind"] == "contact"]
    assert contacts and all(c["phone"] or c["red_phone"] for c in contacts)
    # approvers: their contact person lists the unit
    approver = client.get("/api/approvers").json()[0]
    assert approver["unit_name"] in people[approver["contact_id"]]["approver_units"]
    # whoever is on an active shift right now is marked
    current = client.get("/api/shifts/current").json()
    on = {o["id"] for s in current["current"] for o in s["operators"]}
    assert on == {pid for pid, e in people.items() if e["on_shift"]}
    # inactive records are left out
    pid = next(iter(people))
    client.patch(f"/api/people/{pid}", json={"is_active": False})
    assert all(e["id"] != pid for e in client.get("/api/phonebook").json()["entries"])


def test_timeline_equipment(client, conn):
    login(client)
    eq = client.post("/api/equipment", json={
        "type_id": client.get("/api/equipment-types").json()[0]["id"], "serial_number": "TL-1",
        "grid_ref": "230000/760000", "status": "up", "unit_id": client.get("/api/units").json()[0]["id"]}).json()
    # it went down 10 hours ago (the audit trail is the source of status history)
    assert client.patch(f"/api/equipment/{eq['id']}", json={"status": "down"}).status_code == 200
    conn.execute(text("""UPDATE audit_log SET created_at = created_at - interval '20 hours'
                         WHERE entity_type = 'equipment' AND entity_id = :id AND action = 'insert'"""),
                 {"id": eq["id"]})
    conn.execute(text("""UPDATE audit_log SET created_at = created_at - interval '10 hours'
                         WHERE entity_type = 'equipment' AND entity_id = :id AND action = 'update'"""),
                 {"id": eq["id"]})
    inc = client.post("/api/incidents", json={"equipment_id": eq["id"], "description": "בדיקת ציר זמן"}).json()

    t = client.get(f"/api/timeline/equipment/{eq['id']}", params={"days": 30}).json()
    assert t["label"].endswith("TL-1") and t["status"] == "down"
    assert [s["status"] for s in t["segments"]] == ["up", "down"]
    assert 0.45 < t["stats"]["availability"] < 0.55 and t["stats"]["downs"] == 1
    assert t["stats"]["incidents"] == 1 and t["stats"]["open_incidents"] == 1
    types = [e["type"] for e in t["events"]]
    assert types == ["incident_opened", "status_down", "created"]
    assert t["events"][0]["ref_id"] == inc["id"] and t["events"][0]["ref_kind"] == "incidents"

    assert client.get(f"/api/timeline/equipment/{inc['id']}").status_code == 404
    assert client.get(f"/api/timeline/units/{eq['id']}").status_code == 422


def test_timeline_site(client):
    login(client)
    site = client.get("/api/sites").json()[0]
    before = client.get(f"/api/timeline/sites/{site['id']}").json()
    assert before["segments"] == [] and before["status"] is None
    events = before["events"]
    ats = [datetime.fromisoformat(e["at"]) for e in events]
    assert ats == sorted(ats, reverse=True)
    # every incident of the site in the period is there, opened and (if so) closed
    opened = [e for e in events if e["type"] == "incident_opened"]
    assert len(opened) >= before["stats"]["incidents"]

    r = client.post("/api/log", json={"body": "רישום לציר הזמן", "site_id": site["id"], "is_important": True})
    after = client.get(f"/api/timeline/sites/{site['id']}").json()
    assert after["stats"]["log_entries"] == before["stats"]["log_entries"] + 1
    log = next(e for e in after["events"] if e["type"] == "log" and e["ref_id"] == r.json()["id"])
    assert log["important"] and log["by"]

    short = client.get(f"/api/timeline/sites/{site['id']}", params={"days": 1}).json()
    since = datetime.fromisoformat(short["since"])
    assert datetime.now(TZ) - since < timedelta(days=1, minutes=1)
    assert all(e["type"] in ("work", "outage") or datetime.fromisoformat(e["at"]) >= since
               or e["status"] != "closed" for e in short["events"])
