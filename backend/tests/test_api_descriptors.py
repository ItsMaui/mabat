import io

from tests.conftest import login

PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 64


def _first(client, path, **match):
    for row in client.get(path).json():
        if all(row.get(k) == v for k, v in match.items()):
            return row
    raise AssertionError(f"no row in {path} matching {match}")


def test_requires_login(client):
    assert client.get("/api/sites").status_code == 401


def test_site_crud_and_history(client):
    login(client)
    unit = _first(client, "/api/units")
    r = client.post("/api/sites", json={"name": "  אתר בדיקה ", "unit_id": unit["id"], "grid_ref": "212345 765432"})
    assert r.status_code == 201, r.text
    site = r.json()
    assert site["name"] == "אתר בדיקה" and site["unit_name"] == unit["name"]
    assert site["grid_ref"] == "212345/765432"  # normalized

    other_unit = [u for u in client.get("/api/units").json() if u["id"] != unit["id"]][0]
    r = client.patch(f"/api/sites/{site['id']}", json={"unit_id": other_unit["id"]})
    assert r.json()["unit_name"] == other_unit["name"]

    # deactivate (soft delete)
    assert client.patch(f"/api/sites/{site['id']}", json={"is_active": False}).json()["is_active"] is False

    hist = client.get(f"/api/audit/sites/{site['id']}").json()
    actions = [e["action"] for e in hist["entries"]]
    assert actions == ["update", "update", "insert"]
    upd = hist["entries"][1]
    assert upd["user_name"] == "מנהל מערכת"
    assert set(upd["changes"]) == {"unit_id"}
    assert hist["refs"][other_unit["id"]] == other_unit["name"]  # ids resolved to names


def test_unique_name_conflict(client):
    login(client)
    site = _first(client, "/api/sites")
    r = client.post("/api/sites", json={"name": site["name"], "unit_id": site["unit_id"], "grid_ref": "212345/765432"})
    assert r.status_code == 409 and r.json()["detail"] == {"code": "unique", "field": "name"}


def test_inactive_reference_rejected(client):
    login(client)
    unit = client.post("/api/units", json={"name": "יחידה זמנית"}).json()
    client.patch(f"/api/units/{unit['id']}", json={"is_active": False})
    r = client.post("/api/sites", json={"name": "אתר חדש", "unit_id": unit["id"], "grid_ref": "212345/765432"})
    assert r.status_code == 409 and r.json()["detail"]["code"] == "inactive_reference"


def test_patch_null_on_required_field(client):
    login(client)
    site = _first(client, "/api/sites")
    r = client.patch(f"/api/sites/{site['id']}", json={"name": None})
    assert r.status_code == 422 and r.json()["detail"]["field"] == "name"


def test_equipment_status_toggle(client):
    login(client, "noa")  # descriptors are editable by any user
    eq = _first(client, "/api/equipment", status="up")
    r = client.patch(f"/api/equipment/{eq['id']}", json={"status": "down"})
    assert r.status_code == 200 and r.json()["status"] == "down"


def test_approver_contact_must_be_other(client):
    login(client)
    op = _first(client, "/api/people", category="shift_operator")
    unit = _first(client, "/api/units")
    r = client.post("/api/approvers", json={"unit_id": unit["id"], "contact_id": op["id"]})
    assert r.status_code == 409 and r.json()["detail"] == {"code": "category", "field": "contact_id"}


def test_person_category_fields_and_photo(client):
    login(client)
    body = {"category": "other", "full_name": "בדיקה בדיקה", "rank": "סרן", "phone": "050-1234567",
            "personal_number": "9999999", "service": "reserve", "red_phone": "1234"}
    p = client.post("/api/people", json=body).json()
    assert p["red_phone"] == "1234"
    # photo only for operators
    r = client.post(f"/api/people/{p['id']}/photo", files={"file": ("a.png", io.BytesIO(PNG), "image/png")})
    assert r.status_code == 409
    # switching to operator clears red phone
    p = client.patch(f"/api/people/{p['id']}", json={"category": "shift_operator"}).json()
    assert p["red_phone"] is None
    r = client.post(f"/api/people/{p['id']}/photo", files={"file": ("a.png", io.BytesIO(PNG), "image/png")})
    assert r.status_code == 200, r.text
    url = r.json()["photo_url"]
    assert client.get(url).content == PNG
    # not an image
    r = client.post(f"/api/people/{p['id']}/photo", files={"file": ("a.png", io.BytesIO(b"hello"), "image/png")})
    assert r.status_code == 415
    # duplicate personal number
    r = client.post("/api/people", json=body)
    assert r.json()["detail"] == {"code": "unique", "field": "personal_number"}


def test_operator_with_future_shifts_cannot_become_other(client):
    login(client)
    op = _first(client, "/api/people", category="shift_operator")
    r = client.patch(f"/api/people/{op['id']}", json={"category": "other"})
    assert r.status_code == 409 and r.json()["detail"]["code"] == "in_use_shifts"


def test_operator_color(client):
    login(client)
    body = {"category": "shift_operator", "full_name": "צבע בדיקה", "rank": "סמל", "phone": "050-1234567",
            "personal_number": "9999998", "service": "regular"}
    p = client.post("/api/people", json=body).json()
    used = {o["color"] for o in client.get("/api/people").json() if o["category"] == "shift_operator" and o["id"] != p["id"]}
    assert p["color"] and p["color"] not in used  # auto-picked, least used
    p = client.patch(f"/api/people/{p['id']}", json={"color": "#ABCDEF"}).json()
    assert p["color"] == "#abcdef"
    assert client.patch(f"/api/people/{p['id']}", json={"color": "red"}).status_code == 422
    p = client.patch(f"/api/people/{p['id']}", json={"category": "other"}).json()
    assert p["color"] is None
