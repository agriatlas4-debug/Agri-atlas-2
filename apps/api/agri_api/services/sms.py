"""SMS delivery through the OpenSMS gateway.

The API owns the gateway credentials and the recipient list; the Pi and the
dashboard never see the API key. OpenSMS returns 202 with a job id, so a
successful send means "queued on the paired phone", not "delivered to handset".
Jobs are logged locally with that id so the dashboard can show queue progress.

Only `warn` and `crit` alerts generate SMS. Deduped alerts never reach this
module, and every send carries a stable idempotency key so a retry cannot
create a second SMS.
"""
from __future__ import annotations

import json
import urllib.error
import urllib.request
from typing import Any

from ..config import Settings
from .validation import require_phone, require_text
from .store import Store

SMS_ALERT_LEVELS = {"warn", "crit"}
SMS_STATUSES = {"pending", "scheduled", "sent", "failed", "unconfirmed"}


class SmsError(RuntimeError):
    """A user-facing delivery problem; never contains the API key."""


class OpenSmsClient:
    """Minimal OpenSMS v1 client using only the standard library."""

    def __init__(self, settings: Settings):
        self.api_key = settings.opensms_api_key
        self.base_url = settings.opensms_base_url
        self.timeout = settings.sms_timeout_seconds

    @property
    def configured(self) -> bool:
        return bool(self.api_key)

    def send(self, to: str, message: str, *, idempotency_key: str = "") -> dict[str, str]:
        """Queue one SMS and return its OpenSMS job id and initial status."""
        if not self.configured:
            raise SmsError("SMS is not configured. Ask an administrator to set the OpenSMS API key.")
        phone = require_phone(to, "Phone number")
        text = require_text(message, "Message", 1600)
        payload = json.dumps({"to": phone, "message": text}).encode("utf-8")
        headers = {
            "Authorization": f"Bearer {self.api_key}",
            "Content-Type": "application/json",
            "Accept": "application/json",
            # opensms.dev sits behind Cloudflare, which rejects Python's
            # default urllib User-Agent with 403 (error 1010).
            "User-Agent": "Agri-Atlas/1.0",
        }
        if idempotency_key:
            headers["Idempotency-Key"] = require_text(idempotency_key, "Idempotency key", 120)
        request = urllib.request.Request(
            f"{self.base_url}/api/v1/messages",
            data=payload,
            headers=headers,
            method="POST",
        )
        try:
            with urllib.request.urlopen(request, timeout=self.timeout) as response:
                body = response.read(65_536).decode("utf-8", errors="replace")
        except urllib.error.HTTPError as exc:
            detail = _error_detail(exc)
            raise SmsError(f"OpenSMS rejected the message ({exc.code}): {detail}") from exc
        except urllib.error.URLError as exc:
            raise SmsError("OpenSMS could not be reached. Check the gateway service and try again.") from exc
        except TimeoutError as exc:
            raise SmsError("OpenSMS did not answer in time; the message was not queued.") from exc

        try:
            result = json.loads(body)
        except json.JSONDecodeError as exc:
            raise SmsError("OpenSMS returned an unreadable response.") from exc
        if not isinstance(result, dict):
            raise SmsError("OpenSMS returned an unexpected response.")
        status = str(result.get("status") or "pending")
        if status not in SMS_STATUSES:
            status = "pending"
        return {"id": str(result.get("id") or ""), "status": status}


def _error_detail(error: urllib.error.HTTPError) -> str:
    """Read a short, non-secret reason from an OpenSMS error response."""
    try:
        body = error.read(4096).decode("utf-8", errors="replace")
        data = json.loads(body)
    except (ValueError, OSError):
        return "unknown error"
    if isinstance(data, dict):
        for key in ("error", "message", "detail"):
            value = data.get(key)
            if isinstance(value, str) and value.strip():
                return require_text(value, "Error", 200)
    return "unknown error"


def alert_message(alert: dict[str, Any]) -> str:
    """Short, actionable SMS body for a newly logged alert."""
    level = "critical" if alert.get("level") == "crit" else "warning"
    title = require_text(alert.get("title"), "Title", 160)
    detail = require_text(alert.get("detail"), "Detail", 400, required=False)
    body = f"Agri-Atlas {level}: {title}"
    return f"{body}. {detail}" if detail else f"{body}."


def send_alert_sms(store: Store, client: OpenSmsClient, alert: dict[str, Any]) -> list[dict[str, Any]]:
    """Send one alert to every active recipient; failures stay in the log."""
    if alert.get("level") not in SMS_ALERT_LEVELS or not client.configured:
        return []
    recipients = [row for row in store.sms_recipients(200) if row["active"]]
    if not recipients:
        return []
    message = alert_message(alert)
    sent: list[dict[str, Any]] = []
    for recipient in recipients:
        record = store.add_sms_message(
            {
                "recipient_id": recipient["id"],
                "phone": recipient["phone"],
                "kind": "alert",
                "level": alert["level"],
                "title": alert["title"],
            }
        )
        try:
            result = client.send(
                recipient["phone"],
                message,
                idempotency_key=f"agri-alert-{alert['id']}-{recipient['id']}",
            )
            record = store.update_sms_message(
                record["id"], status=result["status"], provider_id=result["id"]
            )
        except (SmsError, ValueError) as exc:
            record = store.update_sms_message(record["id"], status="failed", error=str(exc))
        sent.append(record)
    return sent


def send_test_sms(store: Store, client: OpenSmsClient, recipient: dict[str, Any]) -> dict[str, Any]:
    """Send a fixed test message to one saved recipient."""
    record = store.add_sms_message(
        {
            "recipient_id": recipient["id"],
            "phone": recipient["phone"],
            "kind": "test",
            "level": "info",
            "title": "OpenSMS test",
        }
    )
    try:
        result = client.send(
            recipient["phone"],
            "Agri-Atlas test SMS: your OpenSMS gateway is working.",
            idempotency_key=f"agri-test-{record['id']}",
        )
        return store.update_sms_message(record["id"], status=result["status"], provider_id=result["id"])
    except (SmsError, ValueError) as exc:
        return store.update_sms_message(record["id"], status="failed", error=str(exc))
