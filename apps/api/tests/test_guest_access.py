import hashlib
import json

ORIGIN = {"Origin": "http://localhost:3000"}

REGISTRATION = {
    "firstName": "Guest",
    "lastName": "Tester",
    "username": "guest.tester",
    "email": "guest.tester@example.rw",
    "password": "a-long-test-password-2026",
    "inviteCode": "test-bootstrap-invite-code-9c2a",
}


def _sign_in_as_guest(app, token):
    guest = app.test_client()
    guest.environ_base["HTTP_ORIGIN"] = "http://localhost:3000"
    response = guest.post("/api/auth/guest", json={"token": token})
    if response.status_code == 200:
        guest.csrf_token = response.get_json()["csrfToken"]
    return guest, response


def _viewer_client(app, client):
    created = client.post("/api/auth/invites", json={"email": "viewer.guest@example.rw", "role": "Viewer"})
    assert created.status_code == 201
    viewer = app.test_client()
    viewer.environ_base["HTTP_ORIGIN"] = "http://localhost:3000"
    registered = viewer.post(
        "/api/auth/register",
        json={
            **REGISTRATION,
            "email": "viewer.guest@example.rw",
            "username": "viewer.guest",
            "inviteCode": created.get_json()["code"],
        },
    )
    assert registered.status_code == 201
    viewer.csrf_token = registered.get_json()["csrfToken"]
    return viewer


def test_admin_generates_guest_token_and_guest_signs_in_read_only(client, app):
    created = client.post("/api/auth/guest-token")
    assert created.status_code == 201
    payload = created.get_json()
    assert payload["ok"] is True
    assert isinstance(payload["token"], str) and len(payload["token"]) >= 32
    assert payload["expires_at"]

    status = client.get("/api/auth/guest-token").get_json()
    assert status["configured"] is True
    assert status["expires_at"] == payload["expires_at"]
    assert "token" not in status

    guest, response = _sign_in_as_guest(app, payload["token"])
    assert response.status_code == 200
    signed_in = response.get_json()
    assert signed_in["authenticated"] is True
    assert signed_in["user"]["role"] == "Guest"
    assert signed_in["user"]["name"] == "Guest visitor"

    # Read-only Guest: reads work, writes are rejected by the API guard.
    assert guest.get("/api/settings").status_code == 200
    assert guest.put("/api/settings", json={"farm": "Guest cannot edit"}).status_code == 403
    assert guest.post("/api/actuators", json={"actuator": "fans", "mode": "on"}).status_code == 403
    assert guest.post("/api/auth/guest-token").status_code == 403
    assert guest.get("/api/users").status_code == 403


def test_guest_token_rotation_revocation_and_expiry(client, app, store):
    first = client.post("/api/auth/guest-token").get_json()["token"]
    second = client.post("/api/auth/guest-token").get_json()["token"]
    assert first != second

    _, old = _sign_in_as_guest(app, first)
    assert old.status_code == 401

    guest, fresh = _sign_in_as_guest(app, second)
    assert fresh.status_code == 200

    revoked = client.delete("/api/auth/guest-token")
    assert revoked.status_code == 200
    assert revoked.get_json()["configured"] is False
    assert client.get("/api/auth/guest-token").get_json()["configured"] is False

    # Revoking also signs out Guest sessions that already exist.
    assert guest.get("/api/settings").status_code == 401
    _, after_revoke = _sign_in_as_guest(app, second)
    assert after_revoke.status_code == 401

    # An expired token is refused even if its hash matches.
    expired = client.post("/api/auth/guest-token").get_json()["token"]
    store.set_config_value(
        "guest_token",
        json.dumps(
            {
                "hash": hashlib.sha256(expired.encode("utf-8")).hexdigest(),
                "created_at": "2020-01-01T00:00:00+00:00",
                "expires_at": "2020-01-02T00:00:00+00:00",
            }
        ),
    )
    _, after_expiry = _sign_in_as_guest(app, expired)
    assert after_expiry.status_code == 401
    assert client.get("/api/auth/guest-token").get_json()["configured"] is False


def test_guest_token_management_requires_admin_and_csrf(client, app):
    assert app.test_client().post("/api/auth/guest-token").status_code == 401

    viewer = _viewer_client(app, client)
    assert viewer.get("/api/auth/guest-token").status_code == 403
    assert viewer.post("/api/auth/guest-token").status_code == 403
    assert viewer.delete("/api/auth/guest-token").status_code == 403

    missing_csrf = client.post("/api/auth/guest-token", headers={"X-Agri-CSRF-Token": ""})
    assert missing_csrf.status_code == 403

    bad_shape = client.post("/api/auth/guest-token", json=[])
    assert bad_shape.status_code == 400


def test_guest_sign_in_validates_origin_body_and_token(anon_client, app):
    no_origin = app.test_client().post("/api/auth/guest", json={"token": "anything"})
    assert no_origin.status_code == 403

    missing = anon_client.post("/api/auth/guest", json={})
    assert missing.status_code == 401

    wrong_type = anon_client.post("/api/auth/guest", json={"token": 12345})
    assert wrong_type.status_code == 401

    oversized = anon_client.post("/api/auth/guest", json={"token": "x" * 513})
    assert oversized.status_code == 401

    not_object = anon_client.post("/api/auth/guest", json=["token"])
    assert not_object.status_code == 400


def test_guest_page_is_public(anon_client, settings):
    guest_page = settings.static_dir / "guest"
    guest_page.mkdir(parents=True)
    (guest_page / "index.html").write_text("<h1>Guest access</h1>", encoding="utf-8")

    response = anon_client.get("/guest/")
    assert response.status_code == 200
    assert b"Guest access" in response.data


def test_share_link_page_is_public(anon_client, settings):
    share_page = settings.static_dir / "share" / "link"
    share_page.mkdir(parents=True)
    (share_page / "index.html").write_text("<h1>Share guest link</h1>", encoding="utf-8")

    response = anon_client.get("/share/link/")
    assert response.status_code == 200
    assert b"Share guest link" in response.data


def test_guest_details_are_public_only_for_valid_token(client, app, anon_client):
    created = client.post("/api/auth/guest-token").get_json()

    # Public GET (no session, no Origin header, like a browser address bar).
    response = app.test_client().get("/api/auth/guest-details", query_string={"token": created["token"]})
    assert response.status_code == 200
    payload = response.get_json()
    assert payload["ok"] is True
    assert payload["user"]["name"] == "Guest visitor"
    assert payload["user"]["role"] == "Guest"
    assert payload["user"]["email"] == "guest@agri-atlas.local"
    assert payload["user"]["active"] is True
    assert payload["expires_at"] == created["expires_at"]
    assert payload["shared_by"] == {"name": "Test Admin", "email": "tester@example.com"}
    assert "hash" not in payload
    assert "token" not in payload
    assert "agri_session" not in response.headers.get("Set-Cookie", "")

    missing = anon_client.get("/api/auth/guest-details")
    assert missing.status_code == 400
    assert missing.get_json()["ok"] is False

    wrong = anon_client.get("/api/auth/guest-details", query_string={"token": "not-a-real-token"})
    assert wrong.status_code == 401
    assert wrong.get_json()["error"] == "This guest link is invalid or has expired."

    oversized = anon_client.get("/api/auth/guest-details", query_string={"token": "x" * 513})
    assert oversized.status_code == 401

    client.delete("/api/auth/guest-token")
    revoked = anon_client.get("/api/auth/guest-details", query_string={"token": created["token"]})
    assert revoked.status_code == 401
