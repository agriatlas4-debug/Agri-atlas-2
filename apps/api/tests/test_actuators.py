def test_actuators_are_exposed(client):
    response = client.get("/api/actuators")
    assert response.status_code == 200
    payload = response.get_json()
    assert set(payload) == {"fans", "dehum", "shade", "mist", "irrig", "drain", "rootcool", "acid", "alkali"}
    assert payload["fans"]["mode"] == "auto"


def test_manual_control_requires_signed_in_session(anon_client):
    response = anon_client.post("/api/actuators", json={"actuator": "fans", "mode": "on"})
    assert response.status_code == 401
    assert response.get_json()["ok"] is False


def test_manual_control_rejects_unknown_actuator(client):
    response = client.post(
        "/api/actuators",
        json={"actuator": "laser", "mode": "on"},
    )
    assert response.status_code == 400


def test_manual_control_persists_the_override(client, store):
    response = client.post(
        "/api/actuators",
        json={"actuator": "fans", "mode": "on"},
    )
    assert response.status_code == 200
    assert response.get_json()["actuators"]["fans"]["on"] is True
    assert store.overrides() == {"fans": "on"}


def test_manual_control_can_return_to_auto(client, store):
    client.post(
        "/api/actuators",
        json={"actuator": "fans", "mode": "on"},
    )
    response = client.post(
        "/api/actuators",
        json={"actuator": "fans", "mode": "auto"},
    )
    assert response.status_code == 200
    assert store.overrides() == {}


def test_viewer_cannot_change_actuators(client, app):
    # create viewer via invite
    created = client.post("/api/auth/invites", json={"email": "viewer2@example.rw", "role": "Viewer"})
    assert created.status_code == 201
    code = created.get_json()["code"]
    viewer = app.test_client()
    viewer.environ_base["HTTP_ORIGIN"] = "http://localhost:3000"
    reg = viewer.post("/api/auth/register", json={
        "firstName": "View", "lastName": "Er", "username": "viewer2",
        "email": "viewer2@example.rw", "password": "a-long-test-password-2026", "inviteCode": code,
    })
    assert reg.status_code == 201
    viewer.csrf_token = reg.get_json()["csrfToken"]
    response = viewer.post("/api/actuators", json={"actuator": "fans", "mode": "on"})
    assert response.status_code == 403
