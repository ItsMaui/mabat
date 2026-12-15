from datetime import date, timedelta

from tests.conftest import login

FAR = date(2027, 6, 6)  # a Sunday well past the seeded weeks


def _scheme(client, name):
    return next(s for s in client.get("/api/shift-schemes").json() if s["name"] == name)


def _operators(client):
    return [p for p in client.get("/api/people").json() if p["category"] == "shift_operator" and p["is_active"]]


def test_week_board_for_current_week(client):
    login(client, "noa")
    b = client.get("/api/shifts/week").json()
    assert len(b["days"]) == 7 and date.fromisoformat(b["days"][0]).weekday() == 6  # Sunday
    assert [c["name"] for c in b["columns"]] == ["בוקר", "צהריים", "לילה"]
    assert len(b["shifts"]) == 21 and not b["missing_days"]
    assert all(len(s["operators"]) == 2 for s in b["shifts"])


def test_generate_overlapping_scheme_and_conflicts(client):
    login(client, "noa")
    r = client.post("/api/shifts/generate", json={"scheme_id": _scheme(client, "12-8-8")["id"],
                                                   "date_from": str(FAR), "date_to": str(FAR + timedelta(days=6))})
    assert r.json() == {"created": 21, "skipped_existing": 0, "conflict_days": []}
    # generating again skips everything
    r = client.post("/api/shifts/generate", json={"scheme_id": _scheme(client, "12-8-8")["id"],
                                                   "date_from": str(FAR), "date_to": str(FAR + timedelta(days=6))})
    assert r.json()["created"] == 0 and r.json()["skipped_existing"] == 21
    # another scheme on the same days is refused (overlap), but a later day is fine
    r = client.post("/api/shifts/generate", json={"scheme_id": _scheme(client, "8-8-8")["id"],
                                                   "date_from": str(FAR + timedelta(days=6)),
                                                   "date_to": str(FAR + timedelta(days=8))})
    out = r.json()
    assert str(FAR + timedelta(days=6)) in out["conflict_days"]
    assert out["created"] >= 3

    b = client.get(f"/api/shifts/week?start={FAR + timedelta(days=3)}").json()
    assert b["week_start"] == str(FAR)
    assert [c["name"] for c in b["columns"]] == ["בוקר", "צהריים", "לילה"]
    night = [s for s in b["shifts"] if s["shift_type_id"] == b["columns"][2]["shift_type_id"]][0]
    assert night["starts_at"].endswith("18:00:00Z") or "T18:00" in night["starts_at"]  # 21:00 Israel (UTC+3 in June)


def test_assignments_overlap_and_constraints(client):
    login(client, "noa")
    client.post("/api/shifts/generate", json={"scheme_id": _scheme(client, "12-8-8")["id"],
                                               "date_from": str(FAR), "date_to": str(FAR)})
    b = client.get(f"/api/shifts/week?start={FAR}").json()
    by_name = {c["name"]: c["shift_type_id"] for c in b["columns"]}
    day = [s for s in b["shifts"] if s["day"] == str(FAR)]
    morning = next(s for s in day if s["shift_type_id"] == by_name["בוקר"])
    noon = next(s for s in day if s["shift_type_id"] == by_name["צהריים"])
    op1, op2 = _operators(client)[:2]

    r = client.put(f"/api/shifts/{morning['id']}/assignments", json={"person_ids": [op1["id"], op2["id"]]})
    assert r.status_code == 200 and len(r.json()["operators"]) == 2

    # 12-8-8: morning 09-17 overlaps noon 13-21 -> same person cannot do both
    r = client.put(f"/api/shifts/{noon['id']}/assignments", json={"person_ids": [op1["id"]]})
    assert r.status_code == 409
    d = r.json()["detail"]
    assert d["code"] == "assignment_overlap" and d["params"]["name"] == op1["full_name"]

    # non-operators are refused
    other = next(p for p in client.get("/api/people").json() if p["category"] == "other")
    assert client.put(f"/api/shifts/{noon['id']}/assignments",
                      json={"person_ids": [other["id"]]}).json()["detail"]["code"] == "category"

    # a constraint overlapping the shift is reported (warning, not a block)
    r = client.post("/api/shift-constraints", json={
        "person_id": op2["id"], "starts_at": f"{FAR}T10:00:00+03:00", "ends_at": f"{FAR}T12:00:00+03:00",
        "reason": "תור לרופא"})
    assert r.status_code == 201
    cid = r.json()["id"]
    b = client.get(f"/api/shifts/week?start={FAR}").json()
    m = next(s for s in b["shifts"] if s["id"] == morning["id"])
    assert [c["person_id"] for c in m["constraint_conflicts"]] == [op2["id"]]

    # an empty shift can be deleted; one with operators cannot
    assert client.delete(f"/api/shifts/{morning['id']}").json()["detail"]["code"] == "shift_has_operators"
    assert client.delete(f"/api/shifts/{noon['id']}").status_code == 204

    # constraint edit/delete; bad ranges rejected
    r = client.put(f"/api/shift-constraints/{cid}", json={
        "person_id": op2["id"], "starts_at": f"{FAR}T12:00:00+03:00", "ends_at": f"{FAR}T10:00:00+03:00"})
    assert r.status_code == 422
    assert client.delete(f"/api/shift-constraints/{cid}").status_code == 204

    # removing all operators works
    r = client.put(f"/api/shifts/{morning['id']}/assignments", json={"person_ids": []})
    assert r.json()["operators"] == []


def test_constraint_only_for_operators(client):
    login(client, "noa")
    other = next(p for p in client.get("/api/people").json() if p["category"] == "other")
    r = client.post("/api/shift-constraints", json={
        "person_id": other["id"], "starts_at": f"{FAR}T10:00:00+03:00", "ends_at": f"{FAR}T12:00:00+03:00"})
    assert r.json()["detail"] == {"code": "category", "field": "person_id"}


def test_constraint_naive_time_is_israel_time(client):
    login(client, "noa")
    op = _operators(client)[0]
    r = client.post("/api/shift-constraints", json={
        "person_id": op["id"], "starts_at": "2027-01-10T08:00", "ends_at": "2027-07-10T08:00"})
    # winter UTC+2, summer UTC+3
    assert r.json()["starts_at"].startswith("2027-01-10T06:00") and r.json()["ends_at"].startswith("2027-07-10T05:00")


def test_day_scheme_per_day(client):
    login(client, "noa")
    day = FAR + timedelta(days=14)  # Sunday, empty
    s888, s1212 = _scheme(client, "8-8-8")["id"], _scheme(client, "12-12")["id"]
    for i in range(3):
        r = client.put("/api/shifts/day-scheme", json={"day": str(day + timedelta(days=i)), "scheme_id": s888})
        assert r.json() == {"created": 3, "removed_shifts": 0, "removed_assignments": 0, "removed_neighbors": 0,
                            "skipped_covered": 0}
    # assign someone on Monday, then switch Monday to 12-12
    b = client.get(f"/api/shifts/week?start={day}").json()
    monday = [s for s in b["shifts"] if s["day"] == str(day + timedelta(days=1))]
    op = _operators(client)[0]
    assert client.put(f"/api/shifts/{monday[0]['id']}/assignments", json={"person_ids": [op["id"]]}).status_code == 200
    r = client.put("/api/shifts/day-scheme", json={"day": str(day + timedelta(days=1)), "scheme_id": s1212})
    # Tuesday's empty 8-8-8 night (00-08) lies inside Monday's 12-12 night (20-08) -> removed
    assert r.json() == {"created": 2, "removed_shifts": 3, "removed_assignments": 1, "removed_neighbors": 1,
                        "skipped_covered": 0}
    b = client.get(f"/api/shifts/week?start={day}").json()
    assert {c["scheme_name"] for c in b["columns"]} == {"8-8-8", "12-12"}
    assert len(b["shifts"]) == 3 + 2 + 2
    # 12-8-8 on Sunday: its night (21:00-09:00) overlaps Monday's 12-12 morning -> refused, nothing changed
    r = client.put("/api/shifts/day-scheme", json={"day": str(day), "scheme_id": _scheme(client, "12-8-8")["id"]})
    assert r.status_code == 409 and r.json()["detail"]["code"] == "day_scheme_overlap"
    assert len(client.get(f"/api/shifts/week?start={day}").json()["shifts"]) == 7
    # re-applying 8-8-8 on Tuesday: its night 00-08 is already covered by Monday's 12-12 night -> skipped
    r = client.put("/api/shifts/day-scheme", json={"day": str(day + timedelta(days=2)), "scheme_id": s888})
    assert r.json() == {"created": 2, "removed_shifts": 2, "removed_assignments": 0, "removed_neighbors": 0,
                        "skipped_covered": 1}
    # back to 8-8-8 on Monday: Monday's 12-12 is replaced, Tuesday's night stays missing (shown as a gap)
    r = client.put("/api/shifts/day-scheme", json={"day": str(day + timedelta(days=1)), "scheme_id": s888})
    assert r.json()["created"] == 3
    # a day that already started cannot change
    r = client.put("/api/shifts/day-scheme", json={"day": str(date.today() - timedelta(days=1)), "scheme_id": s888})
    assert r.status_code == 409 and r.json()["detail"]["code"] == "day_started"
    # a scheme that overlaps itself (12-8-8 morning 09-17 / noon 13-21) on a free day
    r = client.put("/api/shifts/day-scheme", json={"day": str(day + timedelta(days=4)),
                                                   "scheme_id": _scheme(client, "12-8-8")["id"]})
    assert r.status_code == 200 and r.json()["created"] == 3
