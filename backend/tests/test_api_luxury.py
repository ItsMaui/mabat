from tests.conftest import login


def test_luxury_crud(client):
    login(client)
    unit = client.get("/api/units").json()[0]
    platform = client.post("/api/platforms", json={"name": "פלטפורמת יוקרה"}).json()
    pkg = client.post("/api/supernova-packages", json={
        "package_code": "SN-LUX", "serial_number": "X9", "platform_id": platform["id"], "unit_id": unit["id"]}).json()

    body = {"platform_id": platform["id"], "location": " מוצב בדיקה ", "unit_id": unit["id"], "sub_unit": "",
            "supernova_package_id": pkg["id"]}
    r = client.post("/api/luxury-items", json=body)
    assert r.status_code == 201, r.text
    x = r.json()
    assert x["location"] == "מוצב בדיקה" and x["sub_unit"] is None
    assert x["platform_name"] == platform["name"] and x["unit_name"] == unit["name"]
    assert x["supernova_package_code"] == "SN-LUX"

    # a package is the antenna of one item at most
    dup = client.post("/api/luxury-items", json=body)
    assert dup.status_code == 409 and dup.json()["detail"] == {"code": "unique", "field": "supernova_package_id"}

    # optional fields; unlink the antenna
    r = client.post("/api/luxury-items", json={"platform_id": platform["id"], "unit_id": unit["id"]})
    assert r.status_code == 201 and r.json()["supernova_package_id"] is None
    r = client.patch(f"/api/luxury-items/{x['id']}", json={"supernova_package_id": None, "sub_unit": "פלוגה ב'"})
    assert r.status_code == 200 and r.json()["supernova_package_id"] is None and r.json()["sub_unit"] == "פלוגה ב'"

    # required references, active only
    assert client.post("/api/luxury-items", json={"unit_id": unit["id"]}).status_code == 422
    client.patch(f"/api/supernova-packages/{pkg['id']}", json={"is_active": False})
    r = client.patch(f"/api/luxury-items/{x['id']}", json={"supernova_package_id": pkg["id"]})
    assert r.status_code == 409 and r.json()["detail"]["code"] == "inactive_reference"

    hist = client.get(f"/api/audit/luxury_items/{x['id']}").json()
    assert [e["action"] for e in hist["entries"]] == ["update", "insert"]
    assert hist["refs"][pkg["id"]] == "SN-LUX"  # the linked package reads by its code
    log = client.get("/api/audit?group=luxury_items").json()["entries"]
    assert any(e["record_id"] == x["id"] and e["record_label"].startswith(platform["name"]) for e in log)

    client.post("/api/auth/logout")
    login(client, "viewer")
    assert client.get("/api/luxury-items").status_code == 200
    assert client.patch(f"/api/luxury-items/{x['id']}", json={"location": "x"}).status_code == 403
