from datetime import date, datetime, timedelta

from tests.conftest import login
from tests.test_api_shift_board import _operators, _scheme

FAR = date(2027, 8, 1)  # a Sunday past the seeded weeks


def _gen(client, scheme="8-8-8", days=7):
    r = client.post("/api/shifts/generate", json={"scheme_id": _scheme(client, scheme)["id"], "date_from": str(FAR),
                                                   "date_to": str(FAR + timedelta(days=days - 1))})
    assert r.status_code == 200, r.text


def _t(iso):
    return datetime.fromisoformat(iso.replace("Z", "+00:00"))


def test_rules_admin_only(client):
    login(client, "noa")
    assert client.get("/api/schedule-rules").json()["operators_per_shift"] == 2
    body = {"operators_per_shift": 1, "min_rest_hours": 12, "max_shifts_per_week": 4, "max_nights_per_week": 1,
            "max_hours_per_week": 40}
    assert client.put("/api/schedule-rules", json=body).status_code == 403
    login(client)
    assert client.put("/api/schedule-rules", json={**body, "min_rest_hours": 99}).status_code == 422
    assert client.put("/api/schedule-rules", json=body).json() == body


def test_preview_respects_rules_and_apply(client):
    login(client, "noa")
    _gen(client)
    ops = _operators(client)
    # one operator is away all of Monday
    away = ops[0]
    r = client.post("/api/shift-constraints", json={"person_id": away["id"], "starts_at": f"{FAR + timedelta(days=1)}T00:00",
                                                     "ends_at": f"{FAR + timedelta(days=2)}T00:00", "reason": "חופש"})
    assert r.status_code == 201, r.text
    p = client.post("/api/shifts/auto/preview", json={"week_start": str(FAR + timedelta(days=3)), "mode": "fill"}).json()
    assert p["week_start"] == str(FAR) and p["status"] in ("optimal", "feasible")
    rules = p["rules"]
    shifts = {s["id"]: s for s in client.get(f"/api/shifts/week?start={FAR}").json()["shifts"]}
    assert len(p["shifts"]) == 21
    assert all(len(s["operators"]) == rules["operators_per_shift"] and s["changed"] and not s["unfilled"]
               for s in p["shifts"])
    # rest between any two shifts of the same operator, and the constraint
    per = {}
    for s in p["shifts"]:
        a, b = _t(shifts[s["shift_id"]]["starts_at"]), _t(shifts[s["shift_id"]]["ends_at"])
        for o in s["operators"]:
            per.setdefault(o["id"], []).append((a, b))
            if o["id"] == away["id"]:
                assert not (a < _t(f"{FAR + timedelta(days=2)}T00:00+03:00") and b > _t(f"{FAR + timedelta(days=1)}T00:00+03:00"))
    for spans in per.values():
        spans.sort()
        assert len(spans) <= rules["max_shifts_per_week"]
        for (a1, b1), (a2, _) in zip(spans, spans[1:]):
            assert a2 >= b1 + timedelta(hours=rules["min_rest_hours"])
    assert all(t["nights"] <= rules["max_nights_per_week"] and t["hours"] <= rules["max_hours_per_week"]
               for t in p["load"])

    body = {"week_start": str(FAR), "assignments": [{"shift_id": s["shift_id"], "person_ids": [o["id"] for o in s["operators"]]}
                                                    for s in p["shifts"]]}
    assert client.post("/api/shifts/auto/apply", json=body).json() == {"changed": 21}
    board = client.get(f"/api/shifts/week?start={FAR}").json()["shifts"]
    assert all(len(s["operators"]) == 2 for s in board)
    # applying again changes nothing; a fill preview keeps everything
    assert client.post("/api/shifts/auto/apply", json=body).json() == {"changed": 0}
    again = client.post("/api/shifts/auto/preview", json={"week_start": str(FAR), "mode": "fill"}).json()
    assert not any(s["changed"] for s in again["shifts"])


def test_apply_refuses_overlap_and_locked(client):
    login(client, "noa")
    _gen(client, "12-8-8", days=1)
    b = client.get(f"/api/shifts/week?start={FAR}").json()["shifts"]
    morning, noon = b[0], b[1]  # 09-17 and 13-21 overlap
    op = _operators(client)[0]["id"]
    r = client.post("/api/shifts/auto/apply", json={"week_start": str(FAR), "assignments": [
        {"shift_id": morning["id"], "person_ids": [op]}, {"shift_id": noon["id"], "person_ids": [op]}]})
    assert r.status_code == 409 and r.json()["detail"]["code"] == "assignment_overlap"
    # a shift that already started is locked
    cur = client.get("/api/shifts/week").json()
    started = next(s for s in cur["shifts"] if _t(s["starts_at"]) < datetime.now().astimezone())
    r = client.post("/api/shifts/auto/apply", json={"week_start": cur["week_start"], "assignments": [
        {"shift_id": started["id"], "person_ids": []}]})
    assert r.status_code == 409 and r.json()["detail"]["code"] == "shift_locked"
