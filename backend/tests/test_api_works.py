from datetime import date

from sqlalchemy import text

from tests.conftest import login

DAY = date(2027, 3, 10)


def _rules(client):
    return client.get("/api/approval-rules").json()


def _setup(client):
    """A site with a site rule, a site without one, an outage type with a rule, the climbing approver."""
    rules = _rules(client)
    site_rule = next(r for r in rules if r["trigger"] == "site" and r["is_active"])
    ruled_sites = {r["site_id"] for r in rules if r["trigger"] == "site"}
    free_site = next(s for s in client.get("/api/sites").json() if s["id"] not in ruled_sites and s["is_active"])
    outage_rule = next(r for r in rules if r["trigger"] == "outage_type")
    climb_rule = next(r for r in rules if r["trigger"] == "climbing")
    executor = next(p for p in client.get("/api/people").json() if p["is_active"])
    return site_rule, free_site, outage_rule, climb_rule, executor


def _body(executor, sites, outages=(), **kw):
    b = {"purpose": "עבודת בדיקה", "date_from": str(DAY), "date_to": str(DAY), "time_from": "08:00",
         "time_to": "16:00", "executor_id": executor["id"], "sites": list(sites), "outages": list(outages)}
    b.update(kw)
    return b


def test_create_derives_approvers_and_matches_view(client, db):
    login(client)
    site_rule, free_site, outage_rule, climb_rule, ex = _setup(client)
    sites = [{"site_id": site_rule["site_id"]}, {"site_id": free_site["id"], "has_climbing": True, "climb_height_m": 12}]
    outages = [{"outage_type_id": outage_rule["outage_type_id"], "starts_at": f"{DAY}T09:00", "ends_at": f"{DAY}T11:00"}]
    preview = client.post("/api/works/approvers-preview", json={
        "sites": sites, "outage_type_ids": [outage_rule["outage_type_id"]]}).json()
    r = client.post("/api/works", json=_body(ex, sites, outages))
    assert r.status_code == 201, r.text
    w = r.json()
    assert w["status"] == "draft"
    expected = {site_rule["approver_id"], outage_rule["approver_id"], climb_rule["approver_id"]}
    got = {a["approver_id"] for a in w["approvals"]}
    assert got == expected == {p["approver_id"] for p in preview}  # de-duplicated union
    assert all(a["status"] == "pending" for a in w["approvals"])
    view = {str(x) for x in db.scalars(text("SELECT approver_id FROM work_required_approvers WHERE work_id = :w"),
                                       {"w": w["id"]})}
    assert view == got
    triggers = {t["trigger"] for a in w["approvals"] for t in a["reasons"]}
    assert triggers == {"site", "climbing", "outage_type"}
    # the outage time was read as Israel time
    assert w["outages"][0]["starts_at"].startswith(f"{DAY}T07:00") or "+02:00" in w["outages"][0]["starts_at"]


def test_validation(client):
    login(client)
    site_rule, free_site, outage_rule, _, ex = _setup(client)
    site = [{"site_id": free_site["id"]}]
    cases = [
        (_body(ex, [{"site_id": free_site["id"], "has_climbing": True}]), "climb_height_required"),
        (_body(ex, []), "sites_required"),
        (_body(ex, site, date_to="2027-03-09"), "date_order"),
        (_body(ex, site, time_to="08:00"), "time_same"),
        (_body(ex, site, [{"outage_type_id": outage_rule["outage_type_id"],
                           "starts_at": "2027-03-11T09:00", "ends_at": "2027-03-11T10:00"}]), "outage_outside_dates"),
        (_body(ex, site, [{"outage_type_id": outage_rule["outage_type_id"],
                           "starts_at": f"{DAY}T10:00", "ends_at": f"{DAY}T09:00"}]), "outage_order"),
        (_body(ex, site + site), "duplicate_site"),
    ]
    for body, code in cases:
        r = client.post("/api/works", json=body)
        assert r.status_code == 422 and r.json()["detail"]["code"] == code, (code, r.text)
    # a night window may run past midnight on its last day
    ok = _body(ex, site, [{"outage_type_id": outage_rule["outage_type_id"],
                           "starts_at": f"{DAY}T23:00", "ends_at": "2027-03-11T01:30"}], time_from="22:00", time_to="02:00")
    assert client.post("/api/works", json=ok).status_code == 201


def test_status_flow_and_approvals(client):
    login(client)
    site_rule, free_site, outage_rule, _, ex = _setup(client)
    outages = [{"outage_type_id": outage_rule["outage_type_id"], "starts_at": f"{DAY}T09:00", "ends_at": f"{DAY}T10:00"}]
    w = client.post("/api/works", json=_body(ex, [{"site_id": site_rule["site_id"]}], outages)).json()
    wid = w["id"]
    assert client.patch(f"/api/works/{wid}/approvals/{w['approvals'][0]['approver_id']}",
                        json={"status": "approved"}).json()["detail"]["code"] == "approvals_closed"
    assert client.post(f"/api/works/{wid}/status", json={"status": "done"}).json()["detail"]["code"] == "bad_transition"
    w = client.post(f"/api/works/{wid}/status", json={"status": "pending_approval"}).json()
    assert w["status"] == "pending_approval"
    approvers = [a["approver_id"] for a in w["approvals"]]

    # a rejection keeps it pending and flags it
    w = client.patch(f"/api/works/{wid}/approvals/{approvers[0]}", json={"status": "rejected", "note": "לא עכשיו"}).json()
    assert w["status"] == "pending_approval" and w["has_rejection"]
    rejected = next(a for a in w["approvals"] if a["approver_id"] == approvers[0])
    assert rejected["note"] == "לא עכשיו" and rejected["updated_by_name"] == "מנהל מערכת"

    for a in approvers:
        w = client.patch(f"/api/works/{wid}/approvals/{a}", json={"status": "approved"}).json()
    assert w["status"] == "approved" and not w["has_rejection"] and w["approvals_done"] == w["approvals_total"]

    # editing an approved work: the approvers that remain keep their status, a new one sends it back to pending
    body = _body(ex, [{"site_id": site_rule["site_id"]}, {"site_id": free_site["id"], "has_climbing": True,
                                                         "climb_height_m": 5}], outages)
    w = client.put(f"/api/works/{wid}", json=body).json()
    kept = {a["approver_id"]: a["status"] for a in w["approvals"]}
    assert all(kept[a] == "approved" for a in approvers if a in kept)
    if len(kept) > len(set(approvers)):
        assert w["status"] == "pending_approval"
    # removing the outage drops its approver (unless another rule also requires it)
    w = client.put(f"/api/works/{wid}", json=_body(ex, [{"site_id": site_rule["site_id"]}])).json()
    assert {a["approver_id"] for a in w["approvals"]} == {site_rule["approver_id"]}
    assert w["status"] == "approved"  # the remaining approver had approved

    w = client.post(f"/api/works/{wid}/status", json={"status": "in_progress"}).json()
    assert w["status"] == "in_progress"
    assert client.put(f"/api/works/{wid}", json=body).json()["detail"]["code"] == "work_locked"
    assert client.post(f"/api/works/{wid}/status", json={"status": "done"}).json()["status"] == "done"


def test_no_approvers_submit_is_approved_and_list_filters(client):
    login(client)
    _, free_site, _, _, ex = _setup(client)
    w = client.post("/api/works", json=_body(ex, [{"site_id": free_site["id"]}])).json()
    assert w["approvals"] == []
    w = client.post(f"/api/works/{w['id']}/status", json={"status": "pending_approval"}).json()
    assert w["status"] == "approved"
    lst = client.get("/api/works", params={"date_from": str(DAY), "date_to": str(DAY),
                                           "site_id": free_site["id"], "status": ["approved"]}).json()
    assert [x["id"] for x in lst] == [w["id"]]
    assert client.get("/api/works", params={"date_from": "2027-03-11", "site_id": free_site["id"]}).json() == []


def test_work_changes_are_audited(client, db):
    login(client)
    _, free_site, _, _, ex = _setup(client)
    w = client.post("/api/works", json=_body(ex, [{"site_id": free_site["id"]}])).json()
    rows = db.execute(text("SELECT entity_type, action, user_id FROM audit_log WHERE entity_type IN "
                           "('works','work_sites') AND (entity_id = :w OR changes->>'work_id' = :w)"),
                      {"w": w["id"]}).all()
    assert {(r.entity_type, r.action) for r in rows} >= {("works", "insert"), ("work_sites", "insert")}
    assert all(r.user_id is not None for r in rows)
