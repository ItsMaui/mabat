from tests.conftest import login


def test_settings_are_admin_only(client):
    login(client, "noa")
    assert client.get("/api/users").status_code == 403
    rule = client.get("/api/approval-rules").json()[0]  # reading is allowed
    assert client.patch(f"/api/approval-rules/{rule['id']}", json={"is_active": False}).status_code == 403


def test_approval_rule_target_and_duplicates(client):
    login(client)
    approver = client.get("/api/approvers").json()[0]
    r = client.post("/api/approval-rules", json={"trigger": "site", "approver_id": approver["id"]})
    assert r.status_code == 422 and r.json()["detail"]["field"] == "site_id"

    site = client.get("/api/sites").json()[-1]
    body = {"trigger": "site", "site_id": site["id"], "approver_id": approver["id"]}
    r = client.post("/api/approval-rules", json=body)
    assert r.status_code == 201 and r.json()["site_name"] == site["name"]
    assert client.post("/api/approval-rules", json=body).json()["detail"]["code"] == "duplicate_rule"

    # climbing rule ignores a stray site_id
    r = client.post("/api/approval-rules", json={"trigger": "climbing", "site_id": site["id"],
                                                 "approver_id": client.get("/api/approvers").json()[-1]["id"]})
    assert r.status_code == 201 and r.json()["site_id"] is None


def test_shift_type_crud(client):
    login(client)
    scheme = client.post("/api/shift-schemes", json={"name": "בדיקה 6-6"}).json()
    r = client.post("/api/shift-types", json={"scheme_id": scheme["id"], "name": "לילה",
                                              "start_time": "22:00", "end_time": "22:00"})
    assert r.status_code == 422 and r.json()["detail"]["code"] == "same_times"
    r = client.post("/api/shift-types", json={"scheme_id": scheme["id"], "name": "לילה",
                                              "start_time": "22:00", "end_time": "04:00"})
    assert r.status_code == 201 and r.json()["end_time"] == "04:00:00"


def test_user_management_and_password(client):
    login(client)
    person = [p for p in client.get("/api/people").json() if p["username"] is None][0]
    r = client.post("/api/users", json={"person_id": person["id"], "username": "Test.User", "password": "secret1"})
    assert r.status_code == 201 and r.json()["username"] == "test.user"
    uid = r.json()["id"]
    assert client.post("/api/users", json={"person_id": person["id"], "username": "x2", "password": "secret1"}
                       ).json()["detail"]["field"] == "person_id"

    # admin cannot lock themself out
    me = client.get("/api/auth/me").json()
    assert me["role"] == "admin" and me["is_admin"]
    assert client.patch(f"/api/users/{me['id']}", json={"role": "editor"}).json()["detail"]["code"] == "self_lockout"
    assert r.json()["role"] == "editor"  # default role of a new user

    # admin reset, then user changes own password
    client.patch(f"/api/users/{uid}", json={"password": "reset123"})
    client.post("/api/auth/logout")
    login(client, "test.user", "reset123")
    r = client.post("/api/auth/password", json={"current_password": "wrong", "new_password": "newpass1"})
    assert r.json()["detail"]["code"] == "wrong_password"
    assert client.post("/api/auth/password", json={"current_password": "reset123", "new_password": "newpass1"}
                       ).status_code == 204
    client.post("/api/auth/logout")
    login(client, "test.user", "newpass1")

    # deactivated user cannot log in
    client.post("/api/auth/logout")
    login(client)
    client.patch(f"/api/users/{uid}", json={"is_active": False})
    client.post("/api/auth/logout")
    assert client.post("/api/auth/login", json={"username": "test.user", "password": "newpass1"}).status_code == 401
