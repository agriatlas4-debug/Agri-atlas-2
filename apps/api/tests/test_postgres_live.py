"""End-to-end checks against a real PostgreSQL server.

Skipped unless `AGRI_TEST_DATABASE_URL` is set, because CI and laptops have no
PostgreSQL. To run them on the server:

    export AGRI_TEST_DATABASE_URL=postgresql://agri:pw@localhost:5432/agri_test
    python -m pytest apps/api/tests/test_postgres_live.py -q

The suite truncates every table before each test, so it refuses to run against a
database whose name does not contain "test".
"""
from __future__ import annotations

import os
import sys
from pathlib import Path
from urllib.parse import urlsplit

import pytest
from flask.testing import FlaskClient

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from agri_api import Settings, create_app  # noqa: E402
from agri_api.services import db  # noqa: E402

TABLES = (
    "readings",
    "settings",
    "app_config",
    "stock_items",
    "users",
    "auth_accounts",
    "auth_invites",
    "auth_sessions",
    "alerts",
    "inspections",
    "actuator_overrides",
    "rule_profiles",
    "sms_recipients",
    "sms_messages",
    "email_recipients",
    "email_messages",
    "vision_frames",
)

ADMIN = {
    "firstName": "Live",
    "lastName": "Admin",
    "username": "liveadmin",
    "email": "live@example.com",
    "password": "correct-horse-battery",
    "inviteCode": "live-bootstrap-invite-code",
}


class CsrfClient(FlaskClient):
    """Carries the session cookie and the CSRF header, like the dashboard client."""

    csrf_token: str | None = None

    def open(self, *args, **kwargs):  # type: ignore[override]
        method = str(kwargs.get("method") or (args[1] if len(args) > 1 else "GET")).upper()
        if self.csrf_token and method not in {"GET", "HEAD", "OPTIONS"}:
            headers = {**(kwargs.get("headers") or {})}
            headers.setdefault("X-Agri-CSRF-Token", self.csrf_token)
            kwargs["headers"] = headers
        return super().open(*args, **kwargs)


@pytest.fixture(scope="session")
def postgres_url() -> str:
    url = os.environ.get("AGRI_TEST_DATABASE_URL", "").strip()
    if not url:
        pytest.skip("AGRI_TEST_DATABASE_URL is not set")
    name = (urlsplit(url).path or "").lstrip("/")
    if "test" not in name.lower():
        pytest.skip(f"refusing to truncate a database named {name!r}; point this at a *test* database")
    if db.psycopg is None:
        pytest.skip("psycopg is not installed")
    return url


def truncate(url: str) -> None:
    with db.connection(Path("unused.db"), url) as con:
        con.execute(f"TRUNCATE {', '.join(TABLES)} RESTART IDENTITY")


@pytest.fixture
def app(postgres_url: str, tmp_path: Path):
    truncate(postgres_url)
    settings = Settings(
        data_dir=tmp_path,
        db_path=tmp_path / "unused.db",
        csv_path=tmp_path / "sensor_log.csv",
        static_dir=tmp_path / "static",
        database_url=postgres_url,
        ingest_token="test-ingest",
        bootstrap_invite="live-bootstrap-invite-code",
        start_workers=False,
    )
    application = create_app(settings, start_workers=False)
    application.config.update(TESTING=True)
    application.test_client_class = CsrfClient
    yield application
    truncate(postgres_url)


def sign_in(app):
    """Register the bootstrap administrator and return a CSRF-ready client."""
    session = app.test_client()
    session.environ_base["HTTP_ORIGIN"] = "http://localhost:3000"
    response = session.post("/api/auth/register", json=ADMIN)
    assert response.status_code == 201, response.get_json()
    session.csrf_token = response.get_json()["csrfToken"]
    return session


def new_client(app):
    client = app.test_client()
    client.environ_base["HTTP_ORIGIN"] = "http://localhost:3000"
    return client


# ------------------------------------------------------------------ schema + data


def test_app_boots_migrates_and_seeds(app):
    store = app.extensions["agri_store"]
    assert store.backend == db.POSTGRES
    assert store.settings()["farm"] == "Kinigi greenhouse A"
    assert len(store.stock()) == 8
    assert len(store.users()) == 3


def test_reading_round_trips_with_camel_case_columns(app):
    store = app.extensions["agri_store"]
    store.insert_reading(
        {
            "ts": "2026-08-10 09:00:00",
            "greenhouse": 1,
            "day": 1,
            "stage": 1,
            "airTemp": 17.2,
            "rh": 66.0,
            "soilTemp": 16.1,
            "n": 60.0,
        },
        ["ts", "greenhouse", "day", "stage", "airTemp", "rh", "soilTemp", "n"],
    )
    rows = store.recent_readings(1)
    assert len(rows) == 1
    assert rows[0]["airTemp"] == pytest.approx(17.2)
    assert rows[0]["soilTemp"] == pytest.approx(16.1)
    assert store.reading_ts_exists(1, "2026-08-10 09:00:00") is True
    assert store.reading_count() == 1


def test_ingest_is_idempotent_by_device_timestamp(app):
    store = app.extensions["agri_store"]
    payload = {
        "device": "pi-live",
        "ts": "2026-08-10 09:05:00",
        "readings": {"airTemp": 18.0, "rh": 64.0, "co2": 780.0, "soilTemp": 16.0, "moist": 70.0},
    }
    runtime = app.extensions["agri_runtime"]
    assert runtime.ingest(payload)["stored"] is True
    assert runtime.ingest(payload)["duplicate"] is True
    assert store.reading_count() == 1


def test_identity_ids_come_back_for_every_insert(app):
    store = app.extensions["agri_store"]
    item = store.add_stock({"name": "DAP", "cat": "Fertiliser", "qty": 10, "unit": "kg", "min": 2})
    assert item["id"] == 9  # eight seeded rows, identity continues past them
    alert = store.add_alert("warn", "RH high", "85%", "rh-high")
    assert alert["id"] >= 1
    assert store.add_alert("warn", "RH high", "85%", "rh-high") is None  # deduped
    inspection = store.add_inspection({"level": "good", "result": "No blight", "signs": "", "note": ""})
    assert inspection["id"] >= 1


def test_settings_and_overrides_persist(app):
    store = app.extensions["agri_store"]
    assert store.update_settings({"farm": "Kinigi greenhouse B", "interval": 5})["farm"] == "Kinigi greenhouse B"
    assert store.settings()["interval"] == 5
    store.set_override("fans", "on")
    assert store.overrides() == {"fans": "on"}
    store.set_override("fans", "auto")
    assert store.overrides() == {}


def test_vision_frame_bytes_round_trip(app):
    store = app.extensions["agri_store"]
    jpeg = b"\xff\xd8\xff\xe0fake-jpeg-bytes"
    store.insert_vision(
        {"t": "2026-08-10 09:10:00", "label": "healthy", "confidence": 0.91, "probs": {"healthy": 0.91}},
        jpeg,
    )
    latest = store.latest_vision()
    assert latest["label"] == "healthy"
    assert latest["has_frame"] is True
    assert store.latest_vision_frame() == jpeg


# ------------------------------------------------------------------------- auth


def test_register_login_and_logout(app):
    session = sign_in(app)
    assert session.get("/api/auth/session").get_json()["user"]["username"] == "liveadmin"
    assert session.post("/api/auth/logout").status_code == 200
    assert session.get("/api/auth/session").get_json()["authenticated"] is False
    response = session.post(
        "/api/auth/login", json={"identifier": "liveadmin", "password": "correct-horse-battery"}
    )
    assert response.status_code == 200, response.get_json()


def test_invites_are_single_use(app):
    admin = sign_in(app)
    created = admin.post("/api/auth/invites", json={"email": "aline@example.com", "role": "Agronomist"})
    assert created.status_code == 201, created.get_json()
    code = created.get_json()["code"]

    guest = new_client(app)
    signup = guest.post(
        "/api/auth/register",
        json={
            "firstName": "Aline",
            "lastName": "Uwase",
            "username": "aline",
            "email": "aline@example.com",
            "password": "another-long-password",
            "inviteCode": code,
        },
    )
    assert signup.status_code == 201, signup.get_json()

    reuse = new_client(app).post(
        "/api/auth/register",
        json={
            "firstName": "Eric",
            "lastName": "Habimana",
            "username": "eric",
            "email": "eric@example.com",
            "password": "another-long-password",
            "inviteCode": code,
        },
    )
    assert reuse.status_code == 400
    assert admin.get("/api/auth/invites").get_json() == []  # consumed, not pending


def test_registration_without_a_valid_invite_is_rejected(app):
    sign_in(app)
    response = new_client(app).post(
        "/api/auth/register",
        json={**ADMIN, "username": "intruder", "email": "intruder@example.com", "inviteCode": "nope-nope"},
    )
    assert response.status_code == 400


def test_reset_keeps_accounts_and_reseeds(app):
    session = sign_in(app)
    app.extensions["agri_store"].add_alert("info", "test", "", "reset-key")
    response = session.post("/api/reset")
    assert response.status_code == 200, response.get_json()
    store = app.extensions["agri_store"]
    assert store.alerts() == []
    assert len(store.stock()) == 8
    assert len(store.users()) == 4  # three seeded + the registered admin
    assert session.get("/api/auth/session").get_json()["authenticated"] is True
