from tests.conftest import login


def _template(client):
    ts = client.get("/api/order-templates").json()
    assert ts, "the general template exists"
    return ts[0]


def test_order_crud_and_validation(client):
    login(client)
    t = _template(client)
    keys = {f["key"]: f for f in t["fields"]}
    assert keys["classification"]["banner"] and keys["mission"]["required"]

    base = {"template_id": t["id"], "title": "פקודת בדיקה"}
    good = {"classification": "שמור", "date": "2026-12-20", "issuer": "  חמ\"ל דמה ", "mission": "לבדוק",
            "unknown": "dropped", "reference": ""}
    r = client.post("/api/orders", json={**base, "content": good})
    assert r.status_code == 201, r.text
    o = r.json()
    assert o["content"] == {"classification": "שמור", "date": "2026-12-20", "issuer": "חמ\"ל דמה", "mission": "לבדוק"}
    assert o["created_by_name"] and o["template_name"] == t["name"]

    def err(content):
        r = client.post("/api/orders", json={**base, "content": content})
        assert r.status_code == 422, r.text
        return r.json()["detail"]

    assert err({**good, "mission": " "}) == {"code": "required", "field": "content.mission",
                                              "params": {"name": "משימה"}}
    assert err({**good, "classification": "לא קיים"})["code"] == "invalid_option"
    assert err({**good, "date": "2026-02-30"})["code"] == "invalid_date"

    r = client.put(f"/api/orders/{o['id']}", json={**base, "title": "פקודה מעודכנת",
                                                   "content": {**good, "situation": "מצב חדש"}})
    assert r.status_code == 200 and r.json()["content"]["situation"] == "מצב חדש"
    assert o["id"] in [x["id"] for x in client.get("/api/orders").json()]
    hist = client.get(f"/api/audit/orders/{o['id']}").json()["entries"]
    assert {e["action"] for e in hist} == {"insert", "update"}

    assert client.delete(f"/api/orders/{o['id']}").status_code == 204
    assert client.get(f"/api/orders/{o['id']}").status_code == 404


def test_template_editing_is_admin_only_and_validated(client):
    login(client)
    t = _template(client)
    fields = t["fields"]
    body = {"name": t["name"], "fields": [*fields, {"key": "notes", "label": "הערות", "type": "textarea"}]}
    r = client.put(f"/api/order-templates/{t['id']}", json=body)
    assert r.status_code == 200, r.text
    assert r.json()["fields"][-1]["key"] == "notes"

    dup = {"name": t["name"], "fields": [*fields, fields[0]]}
    assert client.put(f"/api/order-templates/{t['id']}", json=dup).status_code == 422
    no_opts = {"name": t["name"], "fields": [{"key": "x", "label": "x", "type": "select"}]}
    assert client.put(f"/api/order-templates/{t['id']}", json=no_opts).status_code == 422

    client.post("/api/auth/logout")
    login(client, "noa")
    assert client.put(f"/api/order-templates/{t['id']}", json=body).status_code == 403
    assert client.get("/api/order-templates").status_code == 200


PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 64


def test_template_logos(client, conn):
    login(client)
    # start without logos, whatever the dev DB holds (rolled back after the test)
    conn.exec_driver_sql("UPDATE order_templates SET schema = schema - 'logos'")
    t = _template(client)
    assert t["logos"] == {"right": None, "left": None}

    r = client.post(f"/api/order-templates/{t['id']}/logos/right", files={"file": ("a.png", PNG, "image/png")})
    assert r.status_code == 200, r.text
    url = r.json()["logos"]["right"]
    assert url.startswith("/api/files/logos/right_") and r.json()["logos"]["left"] is None
    assert client.get(url).content == PNG

    # editing the fields keeps the logos
    r = client.put(f"/api/order-templates/{t['id']}", json={"name": t["name"], "fields": t["fields"]})
    assert r.json()["logos"]["right"] == url

    bad = client.post(f"/api/order-templates/{t['id']}/logos/left", files={"file": ("a.txt", b"hello", "text/plain")})
    assert bad.status_code == 415
    assert client.post(f"/api/order-templates/{t['id']}/logos/top", files={"file": ("a.png", PNG)}).status_code == 422

    r = client.delete(f"/api/order-templates/{t['id']}/logos/right")
    assert r.json()["logos"]["right"] is None
    assert client.get(url).status_code == 404

    client.post("/api/auth/logout")
    login(client, "noa")
    assert client.post(f"/api/order-templates/{t['id']}/logos/right",
                       files={"file": ("a.png", PNG, "image/png")}).status_code == 403


def test_multiple_templates(client, conn):
    login(client)
    conn.exec_driver_sql("UPDATE order_templates SET schema = schema - 'logos'")
    general = _template(client)
    r = client.post(f"/api/order-templates/{general['id']}/logos/left", files={"file": ("a.png", PNG, "image/png")})
    src_logo = r.json()["logos"]["left"]

    # duplicate: same fields, its own copy of the logo file
    r = client.post("/api/order-templates", json={"name": "פקודת בדיקה ב", "fields": general["fields"],
                                                  "copy_from": general["id"]})
    assert r.status_code == 201, r.text
    dup = r.json()
    assert dup["is_active"] and dup["orders_count"] == 0 and dup["fields"] == general["fields"]
    assert dup["logos"]["left"] and dup["logos"]["left"] != src_logo
    assert client.get(dup["logos"]["left"]).content == PNG
    taken = client.post("/api/order-templates", json={"name": "פקודת בדיקה ב", "fields": general["fields"]})
    assert taken.status_code == 409 and taken.json()["detail"]["field"] == "name"

    # a new, empty-logo template
    r = client.post("/api/order-templates", json={"name": "דוח קצר",
                                                  "fields": [{"key": "body", "label": "תוכן", "type": "textarea"}]})
    short = r.json()
    assert r.status_code == 201 and short["logos"] == {"right": None, "left": None}
    o = client.post("/api/orders", json={"template_id": short["id"], "title": "דוח", "content": {"body": "x"}})
    assert o.status_code == 201, o.text

    # deactivate: keeps its orders, refused for new ones; cannot be deleted while used
    r = client.put(f"/api/order-templates/{short['id']}", json={"name": "דוח קצר", "fields": short["fields"],
                                                               "is_active": False})
    assert r.status_code == 200 and not r.json()["is_active"] and r.json()["orders_count"] == 1
    r = client.post("/api/orders", json={"template_id": short["id"], "title": "דוח", "content": {"body": "x"}})
    assert r.status_code == 422 and r.json()["detail"]["code"] == "inactive_reference"
    assert client.put(f"/api/orders/{o.json()['id']}", json={"template_id": short["id"], "title": "דוח 2",
                                                             "content": {"body": "y"}}).status_code == 200
    r = client.delete(f"/api/order-templates/{short['id']}")
    assert r.status_code == 409 and r.json()["detail"]["code"] == "template_in_use"
    assert client.get("/api/order-templates").json()[-1]["id"] == short["id"]  # inactive last

    # delete an unused template: its logo file goes too
    assert client.delete(f"/api/order-templates/{dup['id']}").status_code == 204
    assert client.get(dup["logos"]["left"]).status_code == 404
    assert client.get(src_logo).content == PNG

    # the last active template stays active
    others = [t for t in client.get("/api/order-templates").json() if t["is_active"] and t["id"] != general["id"]]
    for t in others:
        conn.exec_driver_sql(f"UPDATE order_templates SET is_active = false WHERE id = '{t['id']}'")
    r = client.put(f"/api/order-templates/{general['id']}", json={"name": general["name"],
                                                                 "fields": general["fields"], "is_active": False})
    assert r.status_code == 409 and r.json()["detail"]["code"] == "last_active_template"

    # the daily order takes the chosen template's logos
    r = client.get("/api/daily-order", params={"day": "2026-12-20", "template_id": short["id"]})
    assert r.status_code == 200
    assert client.get("/api/daily-order", params={"template_id": dup["id"]}).status_code == 404

    client.post("/api/auth/logout")
    login(client, "noa")
    assert client.post("/api/order-templates", json={"name": "x", "fields": general["fields"]}).status_code == 403
    assert client.delete(f"/api/order-templates/{short['id']}").status_code == 403
