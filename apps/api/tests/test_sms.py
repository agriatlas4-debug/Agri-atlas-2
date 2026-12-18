import pytest

from agri_api.services.sms import SmsError
from agri_api.services.validation import require_phone


class FakeSmsClient:
    configured = True

    def __init__(self, *, fail: bool = False):
        self.calls: list[dict[str, str]] = []
        self.fail = fail

    def send(self, to: str, message: str, *, idempotency_key: str = "") -> dict[str, str]:
        self.calls.append({"to": to, "message": message, "idempotency_key": idempotency_key})
        if self.fail:
            raise SmsError("OpenSMS rejected the message (400): bad number")
        return {"id": f"job-{len(self.calls)}", "status": "sent"}


def _use_fake(client, *, fail: bool = False) -> FakeSmsClient:
    fake = FakeSmsClient(fail=fail)
    client.application.extensions["agri_sms"] = fake
    return fake


def _recipient(client, *, phone: str = "+250788123456", name: str = "Isaac"):
    return client.post("/api/sms/recipients", json={"name": name, "phone": phone})


# ------------------------------------------------------------------ validation


@pytest.mark.parametrize("phone", ["+250788123456", "+14155552671", "+639275288212"])
def test_require_phone_accepts_e164(phone):
    assert require_phone(phone) == phone


@pytest.mark.parametrize(
    "phone",
    ["0788123456", "250788123456", "+250 788 123 456", "+0123456789", "not-a-phone", True, 250788123456, ""],
)
def test_require_phone_rejects_bad_values(phone):
    with pytest.raises(ValueError):
        require_phone(phone)


# ------------------------------------------------------------------- recipients


def test_sms_overview_starts_empty_and_unconfigured(client):
    overview = client.get("/api/sms").get_json()
    assert overview["configured"] is False
    assert overview["recipients"] == []
    assert overview["messages"] == []
    assert client.get("/api/health").get_json()["sms_enabled"] is False


def test_recipient_crud(client):
    created = _recipient(client)
    assert created.status_code == 201
    recipient = created.get_json()
    assert recipient["active"] is True

    updated = client.patch(
        f"/api/sms/recipients/{recipient['id']}", json={"name": "Farm manager", "active": False}
    )
    assert updated.status_code == 200
    assert updated.get_json()["name"] == "Farm manager"
    assert updated.get_json()["active"] is False

    assert client.delete(f"/api/sms/recipients/{recipient['id']}").status_code == 200
    assert client.delete(f"/api/sms/recipients/{recipient['id']}").status_code == 404


def test_recipient_rejects_bad_input_and_duplicate_numbers(client):
    assert _recipient(client).status_code == 201
    assert _recipient(client).status_code == 409

    for payload in (
        {"name": "No phone"},
        {"name": "Local", "phone": "0788123456"},
        {"name": "Spaces", "phone": "+250 788 123 456"},
        {"name": "   ", "phone": "+250788999999"},
        {"name": "Bool", "phone": "+250788999999", "active": "yes"},
        {"name": "Extra", "phone": "+250788999999", "evil": 1},
        {"name": 123, "phone": "+250788999999"},
    ):
        response = client.post("/api/sms/recipients", json=payload)
        assert response.status_code == 400, payload
        assert response.get_json()["ok"] is False


# ------------------------------------------------------------------ alert -> SMS


def test_warning_alert_sends_sms_once_and_logs_it(client):
    fake = _use_fake(client)
    recipient = _recipient(client).get_json()

    response = client.post(
        "/api/alerts", json={"level": "warn", "title": "RH high", "detail": "82%", "key": "rh-high"}
    )
    assert response.status_code == 201
    alert = response.get_json()["alert"]
    assert response.get_json()["sms"][0]["status"] == "sent"

    assert len(fake.calls) == 1
    assert fake.calls[0]["to"] == "+250788123456"
    assert "RH high" in fake.calls[0]["message"]
    assert fake.calls[0]["idempotency_key"] == f"agri-alert-{alert['id']}-{recipient['id']}"

    message = client.get("/api/sms").get_json()["messages"][0]
    assert message["provider_id"] == "job-1"
    assert message["status"] == "sent"
    assert message["attempts"] == 1

    # The same key is deduped by the alert log, so no second SMS goes out.
    deduped = client.post(
        "/api/alerts", json={"level": "warn", "title": "RH high", "detail": "82%", "key": "rh-high"}
    )
    assert deduped.get_json()["deduped"] is True
    assert len(fake.calls) == 1


def test_info_alerts_and_inactive_recipients_do_not_send_sms(client):
    fake = _use_fake(client)
    inactive = _recipient(client, phone="+250788111111", name="Off duty").get_json()
    client.patch(f"/api/sms/recipients/{inactive['id']}", json={"active": False})

    info = client.post("/api/alerts", json={"level": "info", "title": "Boot", "key": "boot"})
    assert info.status_code == 201
    client.post("/api/alerts", json={"level": "crit", "title": "RH critical", "key": "rh-critical"})

    assert fake.calls == []


def test_failed_send_is_logged_without_failing_the_alert(client):
    fake = _use_fake(client, fail=True)
    _recipient(client)

    response = client.post("/api/alerts", json={"level": "crit", "title": "Sensor silent", "key": "sensor-offline"})
    assert response.status_code == 201
    assert response.get_json()["sms"][0]["status"] == "failed"

    message = client.get("/api/sms").get_json()["messages"][0]
    assert message["status"] == "failed"
    assert "bad number" in message["error"]
    assert len(fake.calls) == 1


# ------------------------------------------------------------------- manual test


def test_test_send_uses_saved_recipient_and_validates_id(client):
    fake = _use_fake(client)
    recipient = _recipient(client).get_json()

    response = client.post("/api/sms/test", json={"recipient_id": recipient["id"]})
    assert response.status_code == 200
    assert response.get_json()["ok"] is True
    assert fake.calls[0]["idempotency_key"].startswith("agri-test-")

    # The test send is stored in sms_messages and visible in the overview log.
    overview = client.get("/api/sms").get_json()
    saved = overview["messages"][0]
    assert saved["kind"] == "test"
    assert saved["level"] == "info"
    assert saved["phone"] == recipient["phone"]
    assert saved["recipient_id"] == recipient["id"]
    assert saved["title"] == "System check"
    assert saved["status"] == "sent"
    assert saved["provider_id"] == "job-1"
    assert saved["attempts"] == 1

    assert client.post("/api/sms/test", json={"recipient_id": 999999}).status_code == 404
    for payload in ({}, {"recipient_id": "one"}, {"recipient_id": 0}, {"recipient_id": True}):
        assert client.post("/api/sms/test", json=payload).status_code == 400


# --------------------------------------------------------------- gateway client


def test_opensms_client_sets_user_agent_cloudflare_accepts(monkeypatch):
    """opensms.dev sits behind Cloudflare, which 403s Python's default urllib UA."""
    from agri_api.config import Settings
    from agri_api.services import sms as sms_module

    captured = {}

    class FakeResponse:
        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def read(self, *_args):
            return b'{"id": "job-1", "status": "sent"}'

    def fake_urlopen(request, timeout=None):
        captured["headers"] = {k.lower(): v for k, v in request.header_items()}
        captured["timeout"] = timeout
        return FakeResponse()

    monkeypatch.setattr(sms_module.urllib.request, "urlopen", fake_urlopen)
    client = sms_module.OpenSmsClient(
        Settings(opensms_api_key="opensms_test", opensms_base_url="https://opensms.dev", sms_timeout_seconds=3.0)
    )
    result = client.send("+250788123456", "hello", idempotency_key="agri-test-1")

    assert result == {"id": "job-1", "status": "sent", "raw_status": "sent"}
    assert captured["headers"]["user-agent"] == "Agri-Atlas/1.0"
    assert captured["headers"]["authorization"] == "Bearer opensms_test"
    assert captured["headers"]["idempotency-key"] == "agri-test-1"
    assert captured["timeout"] == 3.0
