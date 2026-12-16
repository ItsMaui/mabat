"""Roles (spec 4.9): viewer < editor < approver < admin, enforced by the API."""
from tests.conftest import login
from tests.test_api_works import DAY, _body, _setup


def _user(client, role: str, n: int) -> str:
    """A new user with `role` (as admin); returns its username."""
    login(client)
    person = [p for p in client.get("/api/people").json() if p["username"] is None and p["is_active"]][n]
    name = f"perm.{role}"
    r = client.post("/api/users", json={"person_id": person["id"], "username": name, "password": "secret1",
                                         "role": role})
    assert r.status_code == 201 and r.json()["role"] == role, r.text
    return name


def test_viewer_reads_only(client):
    name = _user(client, "viewer", 0)
    login(client, name, "secret1")
    assert client.get("/api/auth/me").json()["role"] == "viewer"
    assert client.get("/api/works").status_code == 200
    assert client.get("/api/shifts/week").status_code == 200
    assert client.get("/api/daily-order").status_code == 200  # a document to read
    sites = client.get("/api/sites").json()
    r = client.post("/api/incidents", json={"site_id": sites[0]["id"], "description": "ניסיון"})
    assert r.status_code == 403 and r.json()["detail"]["code"] == "forbidden_editor"
    assert client.patch(f"/api/sites/{sites[0]['id']}", json={"name": "x"}).status_code == 403
    # own password still works
    assert client.post("/api/auth/password", json={"current_password": "secret1",
                                                   "new_password": "secret2"}).status_code == 204


def test_editor_edits_but_does_not_approve(client):
    editor = _user(client, "editor", 0)
    login(client)  # an approver-required work, submitted
    site_rule, _, _, _, ex = _setup(client)
    login(client, editor, "secret1")
    w = client.post("/api/works", json=_body(ex, [{"site_id": site_rule["site_id"]}])).json()
    w = client.post(f"/api/works/{w['id']}/status", json={"status": "pending_approval"}).json()
    assert w["status"] == "pending_approval"
    approver_id = w["approvals"][0]["approver_id"]
    r = client.patch(f"/api/works/{w['id']}/approvals/{approver_id}", json={"status": "approved"})
    assert r.status_code == 403 and r.json()["detail"]["code"] == "forbidden_approver"
    # settings are for admins
    r = client.put("/api/schedule-rules", json={"operators_per_shift": 2, "min_rest_hours": 8, "max_shifts_per_week": 5,
                                                 "max_nights_per_week": 2, "max_hours_per_week": 48})
    assert r.status_code == 403 and r.json()["detail"]["code"] == "forbidden_admin"
    assert client.get("/api/users").status_code == 403

    approver = _user(client, "approver", 1)
    login(client, approver, "secret1")
    r = client.patch(f"/api/works/{w['id']}/approvals/{approver_id}", json={"status": "approved"})
    assert r.status_code == 200, r.text
    assert client.get("/api/users").status_code == 403


def test_admin_changes_roles(client):
    name = _user(client, "viewer", 0)
    uid = next(u["id"] for u in client.get("/api/users").json() if u["username"] == name)
    assert client.patch(f"/api/users/{uid}", json={"role": "boss"}).status_code == 422
    assert client.patch(f"/api/users/{uid}", json={"role": "editor"}).json()["role"] == "editor"
    login(client, name, "secret1")
    sites = client.get("/api/sites").json()
    assert client.post("/api/incidents", json={"site_id": sites[0]["id"], "description": "עכשיו מותר"}).status_code == 201
