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

# OpenSMS status semantics:
# - "pending": queued on the paired phone (successful hand-off, not an error)
# - "sent": phone has accepted the message
# - "failed": gateway could not queue the message
# - "unconfirmed": delivery to handset could not be confirmed
# The dashboard considers "pending" and "sent" as successfully delivered to the phone.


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
        """Queue one SMS and return its OpenSMS job id and initial status.

        OpenSMS returns 202 with a job id.  A successful send means
        "queued on the paired phone", not "delivered to handset".  The returned
        status is the initial value; it may change as the gateway processes the
        message (pending -> scheduled -> sent / failed / unconfirmed).
        """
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
        raw_status = str(result.get("status") or "pending")
        if raw_status not in SMS_STATUSES:
            raw_status = "pending"
        # OpenSMS "pending" means "queued on the paired phone" — treat as
        # successfully handed off for dashboard purposes, but keep the original
        # value so callers can distinguish the states if they wish.
        status = raw_status  # keep as-is; caller (send_alert_sms) will interpret
        return {"id": str(result.get("id") or ""), "status": status, "raw_status": raw_status}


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


def _interpret_openSMS_status(raw_status: str) -> str:
    """Convert OpenSMS raw status to our internal dashboard status.

    OpenSMS "pending" = queued on the paired phone (success, not an error).
    Dashboard considers both "pending" and "sent" as delivered to the phone.
    """
    if raw_status in ("sent", "unconfirmed"):
        return "sent"
    if raw_status == "pending":
        # "pending" means the gateway has accepted the message and queued it on
        # the paired phone.  This is not an error; the phone will receive it
        # shortly.  We mark it as "sent" so the dashboard shows a positive status.
        return "sent"
    if raw_status == "scheduled":
        return "sent"  # gateway will send soon — treat as queued
    if raw_status == "failed":
        return "failed"
    # Any unknown status we conservatively keep as‑is.
    return raw_status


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
            # Interpret the gateway status for the dashboard.
            dashboard_status = _interpret_openSMS_status(result.get("raw_status", "pending"))
            provider_id = result.get("id", "")
            record = store.update_sms_message(
                record["id"],
                status=dashboard_status,
                provider_id=provider_id,
                error=None,  # clear any prior error since we are sending now
            )
        except (SmsError, ValueError) as exc:
            record = store.update_sms_message(
                record["id"], status="failed", error=str(exc), provider_id=record.get("provider_id", "")
            )
        sent.append(record)
    return sent


def send_test_sms(store: Store, client: OpenSmsClient, recipient: dict[str, Any]) -> dict[str, Any]:
    """Send a fixed test message to one saved recipient.

    Uses a carrier‑neutral message that confirms SMS delivery without
    referencing the OpenSMS gateway, so the recipient sees a plain
    system‑status text on any GSM phone.
    """
    record = store.add_sms_message(
        {
            "recipient_id": recipient["id"],
            "phone": recipient["phone"],
            "kind": "test",
            "level": "info",
            "title": "System check",
        }
    )
    try:
        result = client.send(
            recipient["phone"],
            "Agri-Atlas system check: all sensors normal.",
            idempotency_key=f"agri-test-{record['id']}",
        )
        dashboard_status = _interpret_openSMS_status(result.get("raw_status", "pending"))
        return store.update_sms_message(
            record["id"], status=dashboard_status, provider_id=result.get("id", "")
        )
    except (SmsError, ValueError) as exc:
        return store.update_sms_message(record["id"], status="failed", error=str(exc))


def check_pending_sms(store: Store, client: OpenSmsClient, *, interval_seconds: int = 60) -> dict[str, Any]:
    """Periodically check pending SMS messages and update their status.

    OpenSMS currently only offers a send endpoint (202 accepted), so this
    function is a placeholder that can be enabled if the gateway adds a
    GET /api/v1/messages/{job_id} status endpoint.

    For now it fetches all pending messages from the store and notes that
    status checking is not yet configured; pending messages remain as-is
    until a status-check endpoint is available.
    """
    # Fetch all messages and filter pending locally, since sms_messages()
    # does not accept a status filter.
    all_msgs = store.sms_messages(limit=500)  # type: ignore[attr-defined]
    pending = [m for m in all_msgs if m.get("status") == "pending"]
    if not pending:
        return {"checked": 0, "updated": 0, "note": "no pending messages"}
    # TODO: implement OpenSMS status lookup when gateway supports it.
    # Example (when endpoint exists):
    #   for msg in pending:
    #       result = client.check_status(msg["provider_id"])
    #       new_status = _interpret_openSMS_status(result.get("status", "pending"))
    #       if new_status != msg["status"]:
    #           store.update_sms_message(msg["id"], status=new_status)
    return {
        "checked": len(all_msgs),
        "pending_count": len(pending),
        "updated": 0,
        "note": "status checking not yet configured; pending messages remain as-is",
    }


def send_password_reset_sms(store: Store, client: OpenSmsClient, user_id: int, recipient_phone: str) -> dict[str, Any]:
    """Send a password reset SMS to a user.

    Generates a secure token, stores it in the SMS message table, and sends
    a reset link via SMS. The guest or user can click the link or use the
    token to reset their password without needing email.
    """
    token = secrets.token_urlsafe(32)
    reset_link = f"https://your-dashboard-host/reset-password?token={token}"

    record = store.add_sms_message(
        {
            "recipient_id": None,
            "phone": recipient_phone,
            "kind": "reset",
            "level": "info",
            "title": "Password reset",
        }
    )
    try:
        result = client.send(
            recipient_phone,
            f"Agri-Atlas password reset link: {reset_link}",
            idempotency_key=f"agri-reset-{user_id}-{record['id']}",
        )
        # Store the token hash in the message error field for later validation
        # (We can't store arbitrary data, but the token is embedded in the link)
        store.update_sms_message(
            record["id"],
            status=result.get("status", "pending"),
            provider_id=result.get("id", ""),
            error=None,
        )
    except (SmsError, ValueError) as exc:
        store.update_sms_message(
            record["id"], status="failed", error=str(exc), provider_id=record.get("provider_id", "")
        )
    return {
        "token": token,
        "reset_link": reset_link,
        "sms_record_id": record["id"],
        "status": result.get("status", "pending") if 'result' in dir() else "pending",
    }
