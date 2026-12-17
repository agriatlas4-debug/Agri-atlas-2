import re
from dataclasses import replace

import pytest

from agri_api import create_app
from agri_api.services import mailer
from tests.conftest import AuthClient

ORIGIN = {"Origin": "http://localhost:3000"}


def _registration_payload(**overrides):
    return {
        "firstName": "Aline",
        "lastName": "Uwase",
        "username": "aline.uwase",
        "email": "aline@example.rw",
        "password": "a-long-test-password-2026",
        "inviteCode": "test-bootstrap-invite-code-9c2a",
        **overrides,
    }


def test_bootstrap_registration_creates_first_admin_and_http_only_session(anon_client):
    response = anon_client.post("/api/auth/register", json=_registration_payload(), headers=ORIGIN)

    assert response.status_code == 201
    assert response.get_json()["user"]["role"] == "Admin"
    assert response.get_json()["csrfToken"]
    cookie = response.headers["Set-Cookie"]
    assert "HttpOnly" in cookie
    assert "SameSite=Lax" in cookie

    session = anon_client.get("/api/auth/session").get_json()
    assert session["authenticated"] is True
    assert session["user"]["username"] == "aline.uwase"


def test_bootstrap_invite_is_one_time(anon_client):
    bad = anon_client.post(
        "/api/auth/register",
        json=_registration_payload(inviteCode="wrong-code"),
        headers=ORIGIN,
    )
    assert bad.status_code == 400

    first = anon_client.post("/api/auth/register", json=_registration_payload(), headers=ORIGIN)
    assert first.status_code == 201

    second = anon_client.post(
        "/api/auth/register",
        json=_registration_payload(username="second-user", email="second@example.rw"),
        headers=ORIGIN,
    )
    assert second.status_code == 400


def test_login_logout_and_generic_invalid_credentials(anon_client):
    registered = anon_client.post("/api/auth/register", json=_registration_payload(), headers=ORIGIN)
    assert registered.status_code == 201

    anon_client.post(
        "/api/auth/logout",
        headers={"X-Agri-CSRF-Token": registered.get_json()["csrfToken"]},
    )
    assert anon_client.get("/api/auth/session").get_json()["authenticated"] is False

    invalid = anon_client.post(
        "/api/auth/login",
        json={"identifier": "aline.uwase", "password": "incorrect-password"},
        headers=ORIGIN,
    )
    assert invalid.status_code == 401
    assert invalid.get_json()["error"] == "Invalid username/email or password."

    signed_in = anon_client.post(
        "/api/auth/login",
        json={"identifier": "aline@example.rw", "password": "a-long-test-password-2026"},
        headers=ORIGIN,
    )
    assert signed_in.status_code == 200
    assert signed_in.get_json()["authenticated"] is True
    assert anon_client.get("/api/auth/session").get_json()["authenticated"] is True


def test_admin_can_issue_email_bound_invite_and_new_user_gets_invited_role(client, app):
    created = client.post(
        "/api/auth/invites",
        json={"email": "new-operator@example.rw", "role": "Field operator"},
    )
    assert created.status_code == 201
    invite = created.get_json()
    assert invite["invite"]["role"] == "Field operator"
    assert invite["code"]

    signup = app.test_client()
    signup.environ_base["HTTP_ORIGIN"] = "http://localhost:3000"
    response = signup.post(
        "/api/auth/register",
        json=_registration_payload(
            username="new.operator",
            email="new-operator@example.rw",
            inviteCode=invite["code"],
        ),
    )
    assert response.status_code == 201
    assert response.get_json()["user"]["role"] == "Field operator"

    used = signup.post(
        "/api/auth/register",
        json=_registration_payload(
            username="another.operator",
            email="new-operator@example.rw",
            inviteCode=invite["code"],
        ),
    )
    assert used.status_code == 400


def test_viewer_cannot_issue_invites(client, app):
    created = client.post("/api/auth/invites", json={"email": "viewer@example.rw", "role": "Viewer"})
    assert created.status_code == 201
    invite_code = created.get_json()["code"]

    viewer = app.test_client()
    viewer.environ_base["HTTP_ORIGIN"] = "http://localhost:3000"
    registered = viewer.post(
        "/api/auth/register",
        json=_registration_payload(
            username="viewer.user",
            email="viewer@example.rw",
            inviteCode=invite_code,
        ),
    )
    assert registered.status_code == 201

    response = viewer.post(
        "/api/auth/invites",
        json={"email": "other@example.rw", "role": "Viewer"},
        headers={"X-Agri-CSRF-Token": registered.get_json()["csrfToken"]},
    )
    assert response.status_code == 403
    settings_response = viewer.put(
        "/api/settings",
        json={"farm": "Viewer cannot edit"},
        headers={"X-Agri-CSRF-Token": registered.get_json()["csrfToken"]},
    )
    assert settings_response.status_code == 403


def test_dashboard_api_and_pages_require_a_session(anon_client, settings):
    assert anon_client.get("/api/settings").status_code == 401

    # "/" is the public landing page (index.html), so the dashboard home is
    # /overview and that is what bounces an anonymous visitor.
    landing = anon_client.get("/")
    assert landing.status_code != 302
    protected = anon_client.get("/overview")
    assert protected.status_code == 302
    assert protected.headers["Location"] == "/auth/sign-in/"

    signin_page = settings.static_dir / "auth" / "sign-in"
    signin_page.mkdir(parents=True)
    (signin_page / "index.html").write_text("<h1>Sign in</h1>", encoding="utf-8")
    public = anon_client.get("/auth/sign-in/")
    assert public.status_code == 200
    assert b"Sign in" in public.data


def test_authenticated_writes_require_csrf(client):
    response = client.put(
        "/api/settings",
        json={"farm": "No CSRF"},
        headers={"X-Agri-CSRF-Token": ""},
    )
    assert response.status_code == 403


def test_last_active_admin_cannot_be_disabled_or_removed(client, app):
    profile_id = app.extensions["agri_auth"].public_account(1)["user_id"]
    disabled = client.patch(f"/api/users/{profile_id}", json={"active": False})
    assert disabled.status_code == 409
    removed = client.delete(f"/api/users/{profile_id}")
    assert removed.status_code == 409


def test_admin_can_manage_device_ingest_token(client):
    status = client.get('/api/auth/device-token')
    assert status.status_code == 200
    body = status.get_json()
    assert body['ok'] is True
    assert body['configured'] in {True, False}

    rotated = client.post('/api/auth/device-token/rotate')
    assert rotated.status_code == 200
    token = rotated.get_json()['token']
    assert token
    assert rotated.get_json()['source'] == 'database'

    status2 = client.get('/api/auth/device-token')
    assert status2.get_json()['configured'] is True
    assert status2.get_json()['source'] == 'database'

    cleared = client.post('/api/auth/device-token/clear')
    assert cleared.status_code == 200
    # env fallback may still make it configured in tests (settings.ingest_token set)


def test_non_admin_cannot_manage_device_ingest_token(client, app):
    created = client.post('/api/auth/invites', json={'email': 'op@example.rw', 'role': 'Field operator'})
    code = created.get_json()['code']
    op = app.test_client()
    op.environ_base['HTTP_ORIGIN'] = 'http://localhost:3000'
    reg = op.post('/api/auth/register', json={
        'firstName':'Op','lastName':'Er','username':'operator1','email':'op@example.rw',
        'password':'a-long-test-password-2026','inviteCode':code,
    })
    op.csrf_token = reg.get_json()['csrfToken']
    assert op.get('/api/auth/device-token').status_code == 403
    assert op.post('/api/auth/device-token/rotate').status_code == 403


def test_db_ingest_token_overrides_env_and_can_be_cleared(anon_client, app):
    store = app.extensions['agri_store']
    settings = app.extensions['agri_settings']
    # env fallback is configured by fixture (test-ingest)
    assert store.configured_ingest_token(settings.ingest_token) == 'test-ingest'

    token = store.rotate_ingest_token()
    assert store.configured_ingest_token(settings.ingest_token) == token

    # ingest accepts db token
    from tests.conftest import READINGS
    import datetime as dt
    res = anon_client.post('/api/ingest', json={'device':'pi','ts':dt.datetime.now().strftime('%Y-%m-%d %H:%M:%S.%f'),'readings':READINGS}, headers={'X-Agri-Device-Token': token})
    assert res.status_code == 200
    # old env token rejected when db token is set
    res2 = anon_client.post('/api/ingest', json={'device':'pi','ts':dt.datetime.now().strftime('%Y-%m-%d %H:%M:%S.%f'),'readings':READINGS}, headers={'X-Agri-Device-Token': 'test-ingest'})
    assert res2.status_code == 401

    store.clear_ingest_token()
    assert store.configured_ingest_token(settings.ingest_token) == 'test-ingest'


def test_cross_site_hosting_forces_secure_none_cookie(app, settings):
    """Vercel dashboard + Railway API: SameSite=None and Secure, without AGRI_COOKIE_SECURE."""
    from dataclasses import replace

    app.extensions["agri_settings"] = replace(settings, cookie_samesite="none", session_cookie_secure=False)
    client = app.test_client()
    client.environ_base["HTTP_ORIGIN"] = "http://localhost:3000"

    response = client.post("/api/auth/register", json=_registration_payload())
    assert response.status_code == 201, response.get_json()
    cookie = response.headers["Set-Cookie"]
    assert "SameSite=None" in cookie
    assert "Secure" in cookie


def test_health_is_public_for_uptime_probes(anon_client):
    """Railway/systemd/Uptime Kuma probe /api/health without a session."""
    response = anon_client.get("/api/health")
    assert response.status_code == 200, response.get_json()
    payload = response.get_json()
    assert payload["ok"] is True
    assert "database" in payload


# ------------------------------------------------------------ password reset


def _smtp_app(settings, monkeypatch):
    sent: list[dict[str, str]] = []

    def fake_send(settings, to_email, subject, body):  # noqa: ANN001
        sent.append({"to": to_email, "subject": subject, "body": body})

    monkeypatch.setattr(mailer, "send_email", fake_send)
    configured = replace(
        settings,
        smtp_host="smtp.test",
        smtp_port=2525,
        smtp_from="no-reply@agri.test",
        smtp_security="none",
        dashboard_url="",
    )
    application = create_app(configured, start_workers=False)
    application.config.update(TESTING=True)
    application.test_client_class = AuthClient
    return application, sent


def _registered_client(application):
    client = application.test_client()
    client.environ_base["HTTP_ORIGIN"] = "http://localhost:3000"
    response = client.post(
        "/api/auth/register",
        json=_registration_payload(email="aline@example.rw", username="aline.uwase"),
    )
    assert response.status_code == 201, response.get_json()
    client.csrf_token = response.get_json()["csrfToken"]
    return client


def _reset_token(body: str) -> str:
    match = re.search(r"/auth/reset-password/\?token=([A-Za-z0-9_\-]+)", body)
    assert match, body
    return match.group(1)


def test_forgot_password_emails_single_use_reset_link(settings, monkeypatch):
    application, sent = _smtp_app(settings, monkeypatch)
    signed_in = _registered_client(application)
    stranger = application.test_client()
    stranger.environ_base["HTTP_ORIGIN"] = "http://localhost:3000"

    unknown = stranger.post("/api/auth/forgot-password", json={"identifier": "nobody@example.rw"})
    assert unknown.status_code == 200
    assert unknown.get_json()["ok"] is True
    assert sent == []

    response = stranger.post("/api/auth/forgot-password", json={"identifier": "aline@example.rw"})
    assert response.status_code == 200
    assert "reset link" in response.get_json()["message"]
    assert len(sent) == 1
    assert sent[0]["to"] == "aline@example.rw"
    assert "reset" in sent[0]["subject"].lower()
    token = _reset_token(sent[0]["body"])

    reset = stranger.post(
        "/api/auth/reset-password",
        json={"token": token, "password": "a-brand-new-password-2026"},
    )
    assert reset.status_code == 200

    # Every existing session is signed out and the old password stops working.
    assert signed_in.get("/api/auth/session").get_json()["authenticated"] is False
    old = stranger.post(
        "/api/auth/login",
        json={"identifier": "aline@example.rw", "password": "a-long-test-password-2026"},
    )
    assert old.status_code == 401
    new = stranger.post(
        "/api/auth/login",
        json={"identifier": "aline@example.rw", "password": "a-brand-new-password-2026"},
    )
    assert new.status_code == 200

    reused = stranger.post(
        "/api/auth/reset-password",
        json={"token": token, "password": "another-long-password-2026"},
    )
    assert reused.status_code == 400


def test_reset_password_rejects_expired_token_and_short_password(settings, monkeypatch):
    application, sent = _smtp_app(settings, monkeypatch)
    _registered_client(application)
    stranger = application.test_client()
    stranger.environ_base["HTTP_ORIGIN"] = "http://localhost:3000"

    assert stranger.post("/api/auth/forgot-password", json={"identifier": "aline.uwase"}).status_code == 200
    token = _reset_token(sent[0]["body"])

    short = stranger.post("/api/auth/reset-password", json={"token": token, "password": "too-short"})
    assert short.status_code == 400
    assert "12 and 128" in short.get_json()["error"]

    store = application.extensions["agri_store"]
    with store.connect() as con:
        con.execute(
            "UPDATE auth_password_resets SET expires_at = ?",
            ("2000-01-01T00:00:00+00:00",),
        )
    expired = stranger.post(
        "/api/auth/reset-password",
        json={"token": token, "password": "a-brand-new-password-2026"},
    )
    assert expired.status_code == 400
    assert "invalid or has expired" in expired.get_json()["error"]


def test_forgot_password_reports_unconfigured_smtp(client, anon_client):
    response = anon_client.post("/api/auth/forgot-password", json={"identifier": "tester@example.com"})
    assert response.status_code == 503
    assert "not configured" in response.get_json()["error"]


def test_reset_endpoints_require_allowed_origin_and_new_pages_are_public(app, settings):
    bare = app.test_client()
    blocked = bare.post("/api/auth/forgot-password", json={"identifier": "tester@example.com"})
    assert blocked.status_code == 403
    blocked_reset = bare.post("/api/auth/reset-password", json={"token": "x", "password": "y" * 20})
    assert blocked_reset.status_code == 403

    for page in ("auth/forgot-password", "auth/reset-password"):
        folder = settings.static_dir / page
        folder.mkdir(parents=True)
        (folder / "index.html").write_text(f"<h1>{page}</h1>", encoding="utf-8")
        public = bare.get(f"/{page}/")
        assert public.status_code == 200
        assert page.encode() in public.data

    # Signed-in users are sent back to the dashboard instead of seeing the forms.
    signed_in = app.test_client()
    signed_in.environ_base["HTTP_ORIGIN"] = "http://localhost:3000"
    assert signed_in.post("/api/auth/register", json=_registration_payload()).status_code == 201
    redirected = signed_in.get("/auth/forgot-password/")
    assert redirected.status_code == 302
    assert redirected.headers["Location"] == "/overview"


def test_landing_page_is_public_for_anonymous_visitors(anon_client):
    """The index page hosts the landing page: no session, no auth sign-in redirect."""
    for path in ("/", "/landing/"):
        response = anon_client.get(path)
        assert response.status_code != 302, path
        assert "/auth/sign-in" not in response.headers.get("Location", ""), path

    # Legacy links redirect to the clean URL before any session is needed; the
    # guarded page is what the visitor lands on next.
    index = anon_client.get("/index.html")
    assert index.status_code == 302
    assert index.headers["Location"] == "/"

    # Exported pages are still behind the session, however they are addressed.
    direct = anon_client.get("/monitoring/index.html")
    assert direct.status_code == 302
    assert direct.headers["Location"] == "/auth/sign-in/"


# --------------------------------------------------- change / reset password


def _register_invited(app, admin, *, email, username, role="Field operator"):
    created = admin.post("/api/auth/invites", json={"email": email, "role": role})
    assert created.status_code == 201, created.get_json()
    code = created.get_json()["code"]
    invited = app.test_client()
    invited.environ_base["HTTP_ORIGIN"] = "http://localhost:3000"
    registered = invited.post(
        "/api/auth/register",
        json=_registration_payload(username=username, email=email, inviteCode=code),
    )
    assert registered.status_code == 201, registered.get_json()
    invited.csrf_token = registered.get_json()["csrfToken"]
    return invited


def test_signed_in_user_changes_own_password_and_other_sessions_are_signed_out(client, app):
    other = app.test_client()
    other.environ_base["HTTP_ORIGIN"] = "http://localhost:3000"
    assert (
        other.post(
            "/api/auth/login",
            json={"identifier": "tester", "password": "correct-horse-battery"},
        ).status_code
        == 200
    )
    assert other.get("/api/auth/session").get_json()["authenticated"] is True

    wrong = client.post(
        "/api/auth/change-password",
        json={"currentPassword": "not-my-password", "newPassword": "a-brand-new-password-2026"},
    )
    assert wrong.status_code == 400
    assert wrong.get_json()["error"] == "Current password is incorrect."

    short = client.post(
        "/api/auth/change-password",
        json={"currentPassword": "correct-horse-battery", "newPassword": "short"},
    )
    assert short.status_code == 400
    assert "12 and 128" in short.get_json()["error"]

    same = client.post(
        "/api/auth/change-password",
        json={"currentPassword": "correct-horse-battery", "newPassword": "correct-horse-battery"},
    )
    assert same.status_code == 400
    assert "different" in same.get_json()["error"]

    changed = client.post(
        "/api/auth/change-password",
        json={"currentPassword": "correct-horse-battery", "newPassword": "a-brand-new-password-2026"},
    )
    assert changed.status_code == 200
    assert changed.get_json()["ok"] is True

    # The caller stays signed in; the other session is signed out.
    assert client.get("/api/auth/session").get_json()["authenticated"] is True
    assert other.get("/api/auth/session").get_json()["authenticated"] is False

    anon = app.test_client()
    anon.environ_base["HTTP_ORIGIN"] = "http://localhost:3000"
    old = anon.post("/api/auth/login", json={"identifier": "tester", "password": "correct-horse-battery"})
    assert old.status_code == 401
    new = anon.post("/api/auth/login", json={"identifier": "tester", "password": "a-brand-new-password-2026"})
    assert new.status_code == 200


def test_change_password_validates_input_and_requires_a_session(client, anon_client):
    assert (
        anon_client.post(
            "/api/auth/change-password",
            json={"currentPassword": "whatever-password", "newPassword": "a-long-new-password-2026"},
        ).status_code
        == 401
    )
    for payload in (
        {"currentPassword": {"x": 1}, "newPassword": "a-long-new-password-2026"},
        {"currentPassword": "correct-horse-battery", "newPassword": {"x": 1}},
        {"currentPassword": "correct-horse-battery"},
        {"currentPassword": "correct-horse-battery", "newPassword": "x" * 129},
    ):
        response = client.post("/api/auth/change-password", json=payload)
        assert response.status_code == 400, payload

    # Without the CSRF header the session guard rejects the write.
    no_csrf = client.post(
        "/api/auth/change-password",
        json={"currentPassword": "correct-horse-battery", "newPassword": "a-brand-new-password-2026"},
        headers={"X-Agri-CSRF-Token": ""},
    )
    assert no_csrf.status_code == 403


def test_non_admin_can_change_own_password_but_cannot_reset_others(client, app):
    operator = _register_invited(app, client, email="op-change@example.rw", username="op.change")

    changed = operator.post(
        "/api/auth/change-password",
        json={"currentPassword": "a-long-test-password-2026", "newPassword": "another-long-password-2026"},
    )
    assert changed.status_code == 200

    admin_row = next(u for u in client.get("/api/users").get_json() if u["email"] == "tester@example.com")
    forbidden = operator.post(
        f"/api/auth/users/{admin_row['id']}/password",
        json={"newPassword": "attacker-password-2026"},
    )
    assert forbidden.status_code == 403


def test_admin_resets_team_member_password_and_revokes_their_sessions(client, anon_client, app):
    member_client = _register_invited(app, client, email="op-reset@example.rw", username="op.reset")
    member = next(u for u in client.get("/api/users").get_json() if u["email"] == "op-reset@example.rw")
    assert member["has_account"] is True
    url = f"/api/auth/users/{member['id']}/password"

    assert anon_client.post(url, json={"newPassword": "a-long-new-password-2026"}).status_code == 401
    for payload in (
        {},
        {"newPassword": ["not", "text"]},
        {"newPassword": "short"},
        {"newPassword": "x" * 129},
    ):
        assert client.post(url, json=payload).status_code == 400, payload

    missing = client.post("/api/auth/users/999999/password", json={"newPassword": "a-long-new-password-2026"})
    assert missing.status_code == 404

    created = client.post("/api/users", json={"name": "No Login", "email": "nologin@example.rw", "role": "Viewer"})
    assert created.status_code == 201
    no_account = client.post(
        f"/api/auth/users/{created.get_json()['id']}/password",
        json={"newPassword": "a-long-new-password-2026"},
    )
    assert no_account.status_code == 400
    assert "does not have a login account" in no_account.get_json()["error"].lower()

    reset = client.post(url, json={"newPassword": "admin-set-password-2026"})
    assert reset.status_code == 200
    assert reset.get_json()["ok"] is True
    assert member_client.get("/api/auth/session").get_json()["authenticated"] is False

    fresh = app.test_client()
    fresh.environ_base["HTTP_ORIGIN"] = "http://localhost:3000"
    old = fresh.post(
        "/api/auth/login",
        json={"identifier": "op-reset@example.rw", "password": "a-long-test-password-2026"},
    )
    assert old.status_code == 401
    new = fresh.post(
        "/api/auth/login",
        json={"identifier": "op-reset@example.rw", "password": "admin-set-password-2026"},
    )
    assert new.status_code == 200


def test_auth_rejects_non_string_inputs(anon_client):
    bad_register = anon_client.post(
        "/api/auth/register",
        json=_registration_payload(firstName={"name": "Aline"}),
        headers=ORIGIN,
    )
    assert bad_register.status_code == 400

    bad_login = anon_client.post(
        "/api/auth/login",
        json={"identifier": ["tester"], "password": "correct-horse-battery"},
        headers=ORIGIN,
    )
    assert bad_login.status_code == 401

    bad_reset = anon_client.post(
        "/api/auth/reset-password",
        json={"token": 12345, "password": "a-long-test-password-2026"},
        headers=ORIGIN,
    )
    assert bad_reset.status_code == 400


def test_admin_sets_reusable_per_user_invite_code(client, app):
    """A seeded user (email, role) gets an invite_code column value.

    Registration with that code is email-bound, lands on the user's role and
    does not consume the code - unlike the one-time auth_invites rows.
    """
    seeded = client.get("/api/users").get_json()
    aline = next(u for u in seeded if u["email"] == "aline@agri-atlas.rw")

    patched = client.patch(f"/api/users/{aline['id']}", json={"inviteCode": "KINIGI-TEST123"})
    assert patched.status_code == 200
    assert patched.get_json()["invite_code"] == "KINIGI-TEST123"

    anon = app.test_client()
    anon.environ_base["HTTP_ORIGIN"] = "http://localhost:3000"

    wrong_email = anon.post(
        "/api/auth/register",
        json=_registration_payload(username="aline.uwase", email="other@example.rw", inviteCode="KINIGI-TEST123"),
        headers=ORIGIN,
    )
    assert wrong_email.status_code == 400

    ok = anon.post(
        "/api/auth/register",
        json=_registration_payload(username="aline.uwase", email="aline@agri-atlas.rw", inviteCode="KINIGI-TEST123"),
        headers=ORIGIN,
    )
    assert ok.status_code == 201
    assert ok.get_json()["user"]["role"] == "Agronomist"

    # Reusable: the code is still on the row, and reusing it reaches the
    # duplicate-account check (409) instead of "invalid code" (400).
    users = client.get("/api/users").get_json()
    assert next(u for u in users if u["id"] == aline["id"])["invite_code"] == "KINIGI-TEST123"
    again = anon.post(
        "/api/auth/register",
        json=_registration_payload(username="aline.two", email="aline@agri-atlas.rw", inviteCode="KINIGI-TEST123"),
        headers=ORIGIN,
    )
    assert again.status_code == 409


def test_viewer_cannot_set_an_invite_code(client, app):
    created = client.post("/api/auth/invites", json={"email": "viewer2@example.rw", "role": "Viewer"})
    assert created.status_code == 201
    invite_code = created.get_json()["code"]

    viewer = app.test_client()
    viewer.environ_base["HTTP_ORIGIN"] = "http://localhost:3000"
    registered = viewer.post(
        "/api/auth/register",
        json=_registration_payload(username="viewer.two", email="viewer2@example.rw", inviteCode=invite_code),
        headers=ORIGIN,
    )
    assert registered.status_code == 201

    users = client.get("/api/users").get_json()
    aline = next(u for u in users if u["email"] == "aline@agri-atlas.rw")
    response = viewer.patch(
        f"/api/users/{aline['id']}",
        json={"inviteCode": "KINIGI-TEST123"},
        headers={"X-Agri-CSRF-Token": registered.get_json()["csrfToken"]},
    )
    assert response.status_code == 403


def test_migrate_adds_invite_code_to_an_existing_users_table(tmp_path):
    """Older databases have no invite_code; migrate() must add it in place."""
    import datetime as dt
    import sqlite3

    from agri_api.services.store import Store

    db_path = tmp_path / "old.db"
    con = sqlite3.connect(db_path)
    con.execute(
        "CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, "
        "role TEXT NOT NULL DEFAULT 'Viewer', email TEXT NOT NULL DEFAULT '', "
        "active INTEGER NOT NULL DEFAULT 1)"
    )
    con.commit()
    con.close()

    store = Store(db_path, dt.date(2026, 8, 10))
    store.migrate()
    with store.connect() as con:
        columns = [row["name"] for row in con.execute("PRAGMA table_info(users)").fetchall()]
    assert "invite_code" in columns


# ------------------------------------------------------------ auth throttling


def _throttle_client(application, *, remote: str | None = None, forwarded: str | None = None):
    client = application.test_client()
    client.environ_base["HTTP_ORIGIN"] = "http://localhost:3000"
    if remote:
        client.environ_base["REMOTE_ADDR"] = remote
    if forwarded:
        client.environ_base["HTTP_X_FORWARDED_FOR"] = forwarded
    return client


def _wrong_login(identifier: str = "nobody@example.rw") -> dict[str, str]:
    return {"identifier": identifier, "password": "definitely-wrong-2026"}


def test_auth_throttle_is_shared_across_app_instances(settings):
    """The counter lives in the DB, so a restart or extra worker sees it."""
    first = create_app(settings, start_workers=False)
    first.config.update(TESTING=True)
    first.test_client_class = AuthClient
    client = _throttle_client(first)

    for _ in range(settings.auth_rate_limit):
        assert client.post("/api/auth/login", json=_wrong_login()).status_code == 401
    assert client.post("/api/auth/login", json=_wrong_login()).status_code == 429

    restarted = create_app(settings, start_workers=False)
    restarted.config.update(TESTING=True)
    restarted.test_client_class = AuthClient
    after_restart = _throttle_client(restarted)
    assert after_restart.post("/api/auth/login", json=_wrong_login()).status_code == 429


def test_login_throttle_is_per_account_as_well_as_per_ip(client, app, settings):
    attacker = _throttle_client(app, remote="198.51.100.10")
    for _ in range(settings.auth_rate_limit):
        assert attacker.post("/api/auth/login", json=_wrong_login("tester@example.com")).status_code == 401

    # A different IP cannot guess the same account while its counter is hot.
    other_ip = _throttle_client(app, remote="198.51.100.11")
    blocked = other_ip.post(
        "/api/auth/login",
        json={"identifier": "tester@example.com", "password": "correct-horse-battery"},
    )
    assert blocked.status_code == 429

    # The IP key is separate: another account from a fresh IP is unaffected.
    fresh = _throttle_client(app, remote="198.51.100.12")
    assert fresh.post("/api/auth/login", json=_wrong_login("aline@example.rw")).status_code == 401


def test_reset_password_endpoint_throttles_repeated_bad_submissions(settings, monkeypatch):
    application, sent = _smtp_app(settings, monkeypatch)
    _registered_client(application)
    stranger = _throttle_client(application)

    assert stranger.post("/api/auth/forgot-password", json={"identifier": "aline@example.rw"}).status_code == 200
    token = _reset_token(sent[0]["body"])
    payload = {"token": token, "password": "too-short"}
    for _ in range(settings.auth_rate_limit):
        assert stranger.post("/api/auth/reset-password", json=payload).status_code == 400
    assert stranger.post("/api/auth/reset-password", json=payload).status_code == 429


def test_forgot_password_throttle_is_per_ip_not_per_account(settings, monkeypatch):
    """A victim's email must not be lockable by requests from other IPs."""
    application, sent = _smtp_app(settings, monkeypatch)
    _registered_client(application)

    for index in range(settings.auth_rate_limit + 2):
        client = _throttle_client(application, remote=f"198.51.100.{20 + index}")
        response = client.post("/api/auth/forgot-password", json={"identifier": "aline@example.rw"})
        assert response.status_code == 200, response.get_json()
    assert len(sent) == settings.auth_rate_limit + 2


def test_forwarded_client_ip_is_used_only_when_proxy_depth_enabled(settings, tmp_path):
    def build(depth: int, folder: str):
        root = tmp_path / folder
        configured = replace(
            settings,
            proxy_depth=depth,
            data_dir=root,
            db_path=root / "agri-test.db",
            csv_path=root / "sensor_log.csv",
            static_dir=root / "static",
        )
        application = create_app(configured, start_workers=False)
        application.config.update(TESTING=True)
        application.test_client_class = AuthClient
        return application

    proxied = build(1, "proxied")
    first = _throttle_client(proxied, forwarded="203.0.113.9")
    for _ in range(settings.auth_rate_limit):
        assert first.post("/api/auth/login", json=_wrong_login()).status_code == 401
    second = _throttle_client(proxied, forwarded="203.0.113.10")
    assert second.post("/api/auth/login", json=_wrong_login("other@example.rw")).status_code == 401

    unproxied = build(0, "unproxied")
    first = _throttle_client(unproxied, forwarded="203.0.113.9")
    for _ in range(settings.auth_rate_limit):
        assert first.post("/api/auth/login", json=_wrong_login()).status_code == 401
    second = _throttle_client(unproxied, forwarded="203.0.113.10")
    assert second.post("/api/auth/login", json=_wrong_login("other@example.rw")).status_code == 429
