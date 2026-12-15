def test_settings_roundtrip(client):
    before = client.get("/api/settings").get_json()
    assert before["farm"] == "Kinigi greenhouse A"
    assert before["theme"] == "auto"

    response = client.put("/api/settings", json={"farm": "Block C", "rootDepth": 18, "theme": "dark"})
    assert response.status_code == 200
    updated = response.get_json()
    assert updated["farm"] == "Block C"
    assert updated["rootDepth"] == 18
    assert updated["theme"] == "dark"


def test_settings_reject_a_bad_planting_date(client):
    response = client.put("/api/settings", json={"planting": "not-a-date"})
    assert response.status_code == 400
    assert response.get_json()["ok"] is False


def test_settings_reject_unknown_out_of_range_and_wrong_types(client):
    for payload in (
        {"evil": "x"},
        {"interval": 9999},
        {"interval": True},
        {"interval": 2.5},
        {"theme": "neon"},
        {"farm": "   "},
        {"manager": {"name": "Jean"}},
        {"rootDepth": -1},
        {"rootDepth": "deep"},
    ):
        response = client.put("/api/settings", json=payload)
        assert response.status_code == 400, payload
        assert response.get_json()["ok"] is False


def test_stock_crud(client):
    created = client.post("/api/stock", json={"name": "Urea", "cat": "Fertiliser", "qty": 10, "unit": "kg", "min": 4})
    assert created.status_code == 201
    item = created.get_json()
    assert item["id"] > 0 and item["qty"] == 10

    patched = client.patch(f"/api/stock/{item['id']}", json={"delta": -3})
    assert patched.status_code == 200
    assert patched.get_json()["qty"] == 7

    never_negative = client.patch(f"/api/stock/{item['id']}", json={"delta": -100})
    assert never_negative.status_code == 400
    assert next(row for row in client.get("/api/stock").get_json() if row["id"] == item["id"])["qty"] == 7

    assert client.delete(f"/api/stock/{item['id']}").status_code == 200
    assert client.delete(f"/api/stock/{item['id']}").status_code == 404


def test_stock_requires_a_name(client):
    response = client.post("/api/stock", json={"name": "  "})
    assert response.status_code == 400


def test_users_crud_and_toggle(client):
    created = client.post("/api/users", json={"name": "Solange", "role": "Viewer", "email": "s@example.rw"})
    assert created.status_code == 201
    user = created.get_json()
    assert user["active"] is True

    disabled = client.patch(f"/api/users/{user['id']}", json={"active": False})
    assert disabled.get_json()["active"] is False

    assert client.delete(f"/api/users/{user['id']}").status_code == 200
    assert client.delete(f"/api/users/{user['id']}").status_code == 404


def test_alerts_are_deduplicated_for_the_same_key(client):
    first = client.post("/api/alerts", json={"level": "warn", "title": "RH high", "detail": "x", "key": "rh"})
    assert first.status_code == 201
    assert first.get_json()["deduped"] is False

    second = client.post("/api/alerts", json={"level": "warn", "title": "RH high", "detail": "x", "key": "rh"})
    assert second.status_code == 200
    assert second.get_json()["deduped"] is True

    # A different level is a different event.
    third = client.post("/api/alerts", json={"level": "crit", "title": "RH critical", "detail": "x", "key": "rh"})
    assert third.status_code == 201


def test_alert_acknowledge_and_clear(client):
    alert = client.post("/api/alerts", json={"level": "info", "title": "Boot", "key": "boot"}).get_json()["alert"]
    assert client.patch(f"/api/alerts/{alert['id']}").get_json()["ack"] is True

    client.post("/api/alerts", json={"level": "warn", "title": "Second", "key": "second"})
    # Only the unacknowledged alert is counted; the first one was already seen.
    assert client.post("/api/alerts/ack-all").get_json()["acknowledged"] == 1
    assert client.delete("/api/alerts").get_json()["deleted"] == 2
    assert client.get("/api/alerts").get_json() == []


def test_alerts_require_a_title(client):
    assert client.post("/api/alerts", json={"level": "warn"}).status_code == 400


def test_inspections_are_recorded(client):
    created = client.post(
        "/api/inspections",
        json={"level": "warn", "result": "Early water stress", "signs": "Drooping", "note": "Row 3"},
    )
    assert created.status_code == 201
    listed = client.get("/api/inspections").get_json()
    assert len(listed) == 1
    assert listed[0]["result"] == "Early water stress"


def test_stock_users_alerts_and_inspections_reject_bad_input(client):
    assert client.post("/api/stock", json={"name": "Urea", "qty": -1, "unit": "kg", "min": 0}).status_code == 400
    assert client.post("/api/stock", json={"name": "Urea", "qty": "many", "unit": "kg", "min": 0}).status_code == 400
    assert client.post("/api/stock", json={"name": "Urea", "qty": 1, "unit": "kg", "min": 0, "evil": 1}).status_code == 400
    assert client.post("/api/stock", json={"name": "Urea", "qty": 1, "min": 0}).status_code == 400

    assert client.post("/api/users", json={"name": "Bad Email", "role": "Viewer", "email": "not-email"}).status_code == 400
    assert client.post("/api/users", json={"name": "Bad Role", "role": "Superuser", "email": "bad@example.rw"}).status_code == 400
    user = client.post(
        "/api/users", json={"name": "Toggle Me", "role": "Viewer", "email": "toggle@example.rw"}
    ).get_json()
    assert client.patch(f"/api/users/{user['id']}", json={"active": "false"}).status_code == 400

    assert client.post("/api/alerts", json={"level": "critter", "title": "Bad level"}).status_code == 400
    assert client.get("/api/alerts?limit=nope").status_code == 400
    assert client.get("/api/alerts?limit=0").status_code == 400

    assert client.post("/api/inspections", json={"level": "critter", "result": "Seen"}).status_code == 400
    assert client.post("/api/inspections", json={"level": "warn", "result": "  "}).status_code == 400
    assert client.post("/api/inspections", json={"level": "warn", "result": "Seen", "note": ["x"]}).status_code == 400


def test_reset_reseeds_farm_records(client, store):
    client.post("/api/alerts", json={"level": "warn", "title": "x", "key": "x"})
    client.delete("/api/stock/1")
    assert len(store.stock()) == 7

    assert client.post("/api/reset").get_json()["ok"] is True
    assert client.get("/api/alerts").get_json() == []
    assert len(store.stock()) == 8
    assert len(store.users()) == 4
    assert client.get("/api/auth/session").get_json()["authenticated"] is True
