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
    response = anon_client.get("/")
    assert response.status_code == 302
    assert response.headers["Location"] == "/sign-in/"

    signin_page = settings.static_dir / "sign-in"
    signin_page.mkdir(parents=True)
    (signin_page / "index.html").write_text("<h1>Sign in</h1>", encoding="utf-8")
    public = anon_client.get("/sign-in/")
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
