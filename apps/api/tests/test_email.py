from dataclasses import replace
import io
import json
import urllib.error

import pytest

from agri_api import create_app
from agri_api.services import mailer
from agri_api.services.mailer import MailError
from agri_api.services.validation import require_email
from tests.conftest import AuthClient

ADMIN_PAYLOAD = {
    "firstName": "Test",
    "lastName": "Admin",
    "username": "tester",
    "email": "tester@example.com",
    "password": "correct-horse-battery",
    "inviteCode": "test-bootstrap-invite-code-9c2a",
}


def _email_app(settings, monkeypatch, *, fail: bool = False):
    sent: list[dict[str, str]] = []

    def fake_send(_settings, to_email, subject, body):  # noqa: ANN001
        sent.append({"to": to_email, "subject": subject, "body": body})
        if fail:
            raise MailError("SMTP refused the message")

    monkeypatch.setattr(mailer, "send_email", fake_send)
    configured = replace(
        settings,
        smtp_host="smtp.test",
        smtp_port=2525,
        smtp_from="no-reply@agri.test",
        smtp_security="none",
    )
    application = create_app(configured, start_workers=False)
    application.config.update(TESTING=True)
    application.test_client_class = AuthClient
    client = application.test_client()
    client.environ_base["HTTP_ORIGIN"] = "http://localhost:3000"
    response = client.post("/api/auth/register", json=ADMIN_PAYLOAD)
    assert response.status_code == 201, response.get_json()
    client.csrf_token = response.get_json()["csrfToken"]
    return application, client, sent


def _recipient(client, *, email: str = "isaac@example.com", name: str = "Isaac"):
    return client.post("/api/email/recipients", json={"name": name, "email": email})


# ------------------------------------------------------------------ validation


@pytest.mark.parametrize("email", ["isaac@example.com", "Farm.Manager@Example.RW", "a@b.co"])
def test_require_email_accepts_valid_addresses(email):
    assert require_email(email) == email.lower()


@pytest.mark.parametrize(
    "email",
    ["plain", "no@tld", "@example.com", "a b@example.com", "a@b", "", True, 42],
)
def test_require_email_rejects_bad_values(email):
    with pytest.raises(ValueError):
        require_email(email)


# ------------------------------------------------------------------- recipients


def test_email_overview_starts_empty_and_unconfigured(client):
    overview = client.get("/api/email").get_json()
    assert overview["configured"] is False
    assert overview["recipients"] == []
    assert overview["messages"] == []
    assert client.get("/api/health").get_json()["email_enabled"] is False


def test_recipient_crud(client):
    created = _recipient(client)
    assert created.status_code == 201
    recipient = created.get_json()
    assert recipient["active"] is True
    assert recipient["email"] == "isaac@example.com"

    updated = client.patch(
        f"/api/email/recipients/{recipient['id']}", json={"name": "Farm manager", "active": False}
    )
    assert updated.status_code == 200
    assert updated.get_json()["name"] == "Farm manager"
    assert updated.get_json()["active"] is False

    assert client.delete(f"/api/email/recipients/{recipient['id']}").status_code == 200
    assert client.delete(f"/api/email/recipients/{recipient['id']}").status_code == 404


def test_recipient_rejects_bad_input_and_duplicate_addresses(client):
    assert _recipient(client).status_code == 201
    assert _recipient(client, email="ISAAC@Example.com").status_code == 409

    for payload in (
        {"name": "No email"},
        {"name": "Bad", "email": "not-an-email"},
        {"name": "   ", "email": "other@example.com"},
        {"name": "Bool", "email": "bool@example.com", "active": "yes"},
        {"name": "Extra", "email": "extra@example.com", "evil": 1},
        {"name": 123, "email": "num@example.com"},
    ):
        response = client.post("/api/email/recipients", json=payload)
        assert response.status_code == 400, payload
        assert response.get_json()["ok"] is False


# ---------------------------------------------------------------- alert -> email


def test_warning_alert_emails_once_and_logs_it(settings, monkeypatch):
    _application, client, sent = _email_app(settings, monkeypatch)
    recipient = _recipient(client).get_json()

    response = client.post(
        "/api/alerts", json={"level": "warn", "title": "RH high", "detail": "82%", "key": "rh-high"}
    )
    assert response.status_code == 201
    alert = response.get_json()["alert"]
    assert response.get_json()["email"][0]["status"] == "sent"

    assert len(sent) == 1
    assert sent[0]["to"] == "isaac@example.com"
    assert "RH high" in sent[0]["subject"]
    assert "82%" in sent[0]["body"]

    message = client.get("/api/email").get_json()["messages"][0]
    assert message["email"] == "isaac@example.com"
    assert message["status"] == "sent"
    assert message["attempts"] == 1
    assert message["provider_id"] == f"alert-{alert['id']}"
    assert client.get("/api/email").get_json()["configured"] is True
    assert client.get("/api/health").get_json()["email_enabled"] is True

    # The same key is deduped by the alert log, so no second email goes out.
    deduped = client.post(
        "/api/alerts", json={"level": "warn", "title": "RH high", "detail": "82%", "key": "rh-high"}
    )
    assert deduped.get_json()["deduped"] is True
    assert len(sent) == 1


def test_info_alerts_and_inactive_recipients_do_not_send_email(settings, monkeypatch):
    _application, client, sent = _email_app(settings, monkeypatch)
    inactive = _recipient(client, email="off@example.com", name="Off duty").get_json()
    client.patch(f"/api/email/recipients/{inactive['id']}", json={"active": False})

    info = client.post("/api/alerts", json={"level": "info", "title": "Boot", "key": "boot"})
    assert info.status_code == 201
    client.post("/api/alerts", json={"level": "crit", "title": "RH critical", "key": "rh-critical"})

    assert sent == []


def test_unconfigured_smtp_sends_no_alert_email(client):
    _recipient(client)
    response = client.post("/api/alerts", json={"level": "crit", "title": "RH critical", "key": "rh-critical"})
    assert response.status_code == 201
    assert response.get_json()["email"] == []
    assert client.get("/api/email").get_json()["messages"] == []


def test_failed_send_is_logged_without_failing_the_alert(settings, monkeypatch):
    _application, client, sent = _email_app(settings, monkeypatch, fail=True)
    _recipient(client)

    response = client.post("/api/alerts", json={"level": "crit", "title": "Sensor silent", "key": "sensor-offline"})
    assert response.status_code == 201
    assert response.get_json()["email"][0]["status"] == "failed"

    message = client.get("/api/email").get_json()["messages"][0]
    assert message["status"] == "failed"
    assert "SMTP refused" in message["error"]
    assert len(sent) == 1


# ------------------------------------------------------------------- manual test


def test_test_send_uses_saved_recipient_and_validates_id(settings, monkeypatch):
    _application, client, sent = _email_app(settings, monkeypatch)
    recipient = _recipient(client).get_json()

    response = client.post("/api/email/test", json={"recipient_id": recipient["id"]})
    assert response.status_code == 200
    assert response.get_json()["ok"] is True
    assert sent[0]["to"] == "isaac@example.com"

    assert client.post("/api/email/test", json={"recipient_id": 999999}).status_code == 404
    for payload in ({}, {"recipient_id": "one"}, {"recipient_id": 0}, {"recipient_id": True}):
        assert client.post("/api/email/test", json=payload).status_code == 400


def test_test_send_reports_unconfigured_smtp(client):
    recipient = _recipient(client).get_json()
    response = client.post("/api/email/test", json={"recipient_id": recipient["id"]})
    assert response.status_code == 200
    body = response.get_json()
    assert body["ok"] is False
    assert body["message"]["status"] == "failed"
    assert "not configured" in body["message"]["error"].lower()


# --------------------------------------------------------------- Resend HTTPS


def test_resend_https_api_sends_json_and_configures_email(settings, monkeypatch):
    captured: dict[str, object] = {}

    class FakeResponse:
        def __enter__(self):
            return self

        def __exit__(self, *_args):
            return False

        def read(self):
            return b'{"id":"msg_123"}'

    def fake_urlopen(request, timeout):  # noqa: ANN001
        captured["url"] = request.full_url
        captured["headers"] = {key.lower(): value for key, value in request.header_items()}
        captured["payload"] = json.loads(request.data.decode("utf-8"))
        captured["timeout"] = timeout
        return FakeResponse()

    monkeypatch.setattr(mailer.urllib.request, "urlopen", fake_urlopen)
    resend_settings = replace(
        settings,
        smtp_host="",
        smtp_from="no-reply@agri.test",
        smtp_user="",
        resend_api_key="re_test_key",
    )
    assert mailer.email_configured(resend_settings) is True
    assert resend_settings.email_provider == "resend"

    mailer.send_email(resend_settings, "isaac@example.com", "Test subject", "Body text")

    assert captured["url"] == mailer.RESEND_API_URL
    assert captured["headers"]["authorization"] == "Bearer re_test_key"
    assert captured["headers"]["content-type"] == "application/json"
    assert captured["payload"] == {
        "from": "Agri-Atlas <no-reply@agri.test>",
        "to": ["isaac@example.com"],
        "subject": "Test subject",
        "text": "Body text",
    }
    assert captured["timeout"] == mailer.SMTP_TIMEOUT_SECONDS


def test_resend_configures_email_overview_and_health(settings, monkeypatch):
    configured = replace(
        settings,
        smtp_host="",
        smtp_from="no-reply@agri.test",
        smtp_user="",
        resend_api_key="re_test_key",
    )
    application = create_app(configured, start_workers=False)
    application.config.update(TESTING=True)
    application.test_client_class = AuthClient
    client = application.test_client()
    client.environ_base["HTTP_ORIGIN"] = "http://localhost:3000"
    response = client.post("/api/auth/register", json=ADMIN_PAYLOAD)
    assert response.status_code == 201, response.get_json()
    client.csrf_token = response.get_json()["csrfToken"]

    assert client.get("/api/email").get_json()["configured"] is True
    health = client.get("/api/health").get_json()
    assert health["email_enabled"] is True
    assert health["email_provider"] == "resend"


def test_resend_http_error_is_a_mail_error_with_provider_detail(settings, monkeypatch):
    def fake_urlopen(_request, timeout):  # noqa: ANN001
        raise urllib.error.HTTPError(
            mailer.RESEND_API_URL,
            422,
            "Unprocessable Entity",
            hdrs=None,
            fp=io.BytesIO(b'{"message":"The from address is not verified"}'),
        )

    monkeypatch.setattr(mailer.urllib.request, "urlopen", fake_urlopen)
    resend_settings = replace(
        settings,
        smtp_host="",
        smtp_from="no-reply@agri.test",
        smtp_user="",
        resend_api_key="re_test_key",
    )
    with pytest.raises(MailError, match="HTTP 422.*from address is not verified"):
        mailer.send_email(resend_settings, "isaac@example.com", "Subject", "Body")


def test_smtp_network_unreachable_error_mentions_resend_fallback(settings, monkeypatch):
    class UnreachableSMTP:
        def __init__(self, *_args, **_kwargs):
            raise OSError(101, "Network is unreachable")

    monkeypatch.setattr(mailer.smtplib, "SMTP", UnreachableSMTP)
    smtp_settings = replace(
        settings,
        smtp_host="smtp.example.com",
        smtp_port=587,
        smtp_from="no-reply@agri.test",
        smtp_user="",
        resend_api_key="",
    )
    with pytest.raises(MailError, match="AGRI_RESEND_API_KEY"):
        mailer.send_email(smtp_settings, "isaac@example.com", "Subject", "Body")
