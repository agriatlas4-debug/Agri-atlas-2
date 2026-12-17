import datetime as dt
import sys
from pathlib import Path

import pytest
from flask.testing import FlaskClient

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from agri_api import Settings, create_app  # noqa: E402

READINGS = {
    "airTemp": 17.2,
    "rh": 66.0,
    "co2": 780.0,
    "soilTemp": 16.1,
    "moist": 72.0,
    "ph": 5.9,
    "ec": 1.7,
    "n": 60.0,
    "p": 45.0,
    "k": 90.0,
    "gas": None,
    "_meta": {
        "missing_channels": [],
        "not_measured_channels": ["gas"],
        "soil_probe_connected": True,
        "dht11_connected": True,
        "mq135_analog_connected": True,
    },
}

ADMIN = {
    "firstName": "Test",
    "lastName": "Admin",
    "username": "tester",
    "email": "tester@example.com",
    "password": "correct-horse-battery",
    "inviteCode": "test-bootstrap-invite-code-9c2a",
}


class AuthClient(FlaskClient):
    """Test client that carries the session cookie and the CSRF header.

    Mutating browser routes need `X-Agri-CSRF-Token`; the value comes from the
    login/register response, exactly like the dashboard's client does.
    """

    csrf_token: str | None = None

    def open(self, *args, **kwargs):  # type: ignore[override]
        method = str(kwargs.get("method") or (args[1] if len(args) > 1 else "GET")).upper()
        if self.csrf_token and method not in {"GET", "HEAD", "OPTIONS"}:
            headers = {**(kwargs.get("headers") or {})}
            headers.setdefault("X-Agri-CSRF-Token", self.csrf_token)
            kwargs["headers"] = headers
        return super().open(*args, **kwargs)


@pytest.fixture
def settings(tmp_path: Path) -> Settings:
    return Settings(
        data_dir=tmp_path,
        db_path=tmp_path / "agri-test.db",
        csv_path=tmp_path / "sensor_log.csv",
        static_dir=tmp_path / "static",
        # Tests must never reach a real PostgreSQL server, even when the
        # developer's shell exports one for the app.
        database_url="",
        control_token="test-token",
        ingest_token="test-ingest",
        bootstrap_invite="test-bootstrap-invite-code-9c2a",
        # Pin browser-facing settings: a developer .env at the repo root is
        # loaded by config.py and must not change what the tests assert.
        cors_origins=("http://localhost:3000", "http://127.0.0.1:3000"),
        session_cookie_secure=False,
        cookie_samesite="lax",
        dashboard_url="",
        ws_enabled=False,
        smtp_host="",
        # Pin SMS too: a developer .env with a real OpenSMS key must never
        # make a test send an SMS.
        opensms_api_key="",
        opensms_base_url="https://opensms.invalid",
        sms_timeout_seconds=1.0,
        start_workers=False,
        auth_rate_limit=10,
        auth_rate_window_seconds=900,
        proxy_depth=0,
    )


@pytest.fixture
def app(settings: Settings):
    application = create_app(settings, start_workers=False)
    application.config.update(TESTING=True)
    application.test_client_class = AuthClient
    return application


@pytest.fixture
def anonymous_client(app):
    """No session, no CSRF token — the state a stranger's browser is in."""
    anonymous = app.test_client()
    # The auth guard rejects register/login without an allowed Origin.
    anonymous.environ_base["HTTP_ORIGIN"] = "http://localhost:3000"
    return anonymous


@pytest.fixture
def anon_client(anonymous_client):
    """Alias kept for tests written before the auth layer landed."""
    return anonymous_client


@pytest.fixture
def client(app):
    """Signed in as the bootstrap administrator."""
    session = app.test_client()
    session.environ_base["HTTP_ORIGIN"] = "http://localhost:3000"
    response = session.post("/api/auth/register", json=ADMIN)
    assert response.status_code == 201, response.get_json()
    session.csrf_token = response.get_json()["csrfToken"]
    return session


@pytest.fixture
def runtime(app):
    return app.extensions["agri_runtime"]


@pytest.fixture
def store(app):
    return app.extensions["agri_store"]


@pytest.fixture
def ingest(client):
    """Post a device frame; the default timestamp is unique per call."""

    def post(readings=None, *, ts: str | None = None, device: str = "pi-test", token: str | None = "test-ingest", **extra):
        payload = {
            "device": device,
            "ts": ts or dt.datetime.now().strftime("%Y-%m-%d %H:%M:%S.%f"),
            "readings": dict(READINGS) if readings is None else readings,
            **extra,
        }
        headers = {"X-Agri-Device-Token": token} if token else {}
        return client.post("/api/ingest", json=payload, headers=headers)

    return post
