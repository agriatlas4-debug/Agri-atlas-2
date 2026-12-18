"""Alert delivery by email over the existing SMTP settings.

Email is the channel for farmers with a smartphone who can read a fuller
message than an SMS. It reuses ``AGRI_SMTP_*`` (the same SMTP server used for
password resets), so an empty ``AGRI_SMTP_HOST`` simply disables the channel.

Only ``warn`` and ``crit`` alerts are emailed. Deduped alerts never reach this
module, so one alert produces at most one email per active recipient. Every
attempt is logged in ``email_messages`` and SMTP failures never fail the alert
POST that triggered them.
"""
from __future__ import annotations

from typing import Any

from ..config import Settings
from . import mailer
from .mailer import MailError, email_configured
from .store import Store
from .validation import require_text

EMAIL_ALERT_LEVELS = {"warn", "crit"}
EMAIL_STATUSES = {"pending", "sent", "failed"}


def alert_email(alert: dict[str, Any]) -> tuple[str, str]:
    """Return the (subject, body) pair for a newly logged alert."""
    level_word = "Critical" if alert.get("level") == "crit" else "Warning"
    title = require_text(alert.get("title"), "Title", 160)
    detail = require_text(alert.get("detail"), "Detail", 400, required=False)
    subject = f"Agri-Atlas {level_word}: {title}"
    lines = [f"Agri-Atlas {level_word.lower()} alert: {title}"]
    if detail:
        lines.extend(["", detail])
    lines.extend(["", "Sign in to the Agri-Atlas dashboard to review or acknowledge this alert."])
    return subject, "\n".join(lines) + "\n"


def send_alert_email(store: Store, settings: Settings, alert: dict[str, Any]) -> list[dict[str, Any]]:
    """Email one alert to every active recipient; failures stay in the log."""
    if alert.get("level") not in EMAIL_ALERT_LEVELS or not email_configured(settings):
        return []
    recipients = [row for row in store.email_recipients(200) if row["active"]]
    if not recipients:
        return []
    subject, body = alert_email(alert)
    sent: list[dict[str, Any]] = []
    for recipient in recipients:
        record = store.add_email_message(
            {
                "recipient_id": recipient["id"],
                "email": recipient["email"],
                "kind": "alert",
                "level": alert["level"],
                "title": alert["title"],
            }
        )
        try:
            mailer.send_email(settings, recipient["email"], subject, body)
            record = store.update_email_message(
                record["id"], status="sent", provider_id=f"alert-{alert['id']}"
            )
        except (MailError, ValueError) as exc:
            record = store.update_email_message(record["id"], status="failed", error=str(exc))
        sent.append(record)
    return sent


def send_test_email(store: Store, settings: Settings, recipient: dict[str, Any]) -> dict[str, Any]:
    """Send a fixed test message to one saved recipient."""
    record = store.add_email_message(
        {
            "recipient_id": recipient["id"],
            "email": recipient["email"],
            "kind": "test",
            "level": "info",
            "title": "Email test",
        }
    )
    if not email_configured(settings):
        return store.update_email_message(
            record["id"],
            status="failed",
            error="Email is not configured. Ask an administrator to set up Resend or SMTP.",
        )
    try:
        mailer.send_email(
            settings,
            recipient["email"],
            "Agri-Atlas test email",
            "Agri-Atlas test email: warning and critical alerts will reach this address.\n",
        )
        return store.update_email_message(record["id"], status="sent", provider_id="test")
    except (MailError, ValueError) as exc:
        return store.update_email_message(record["id"], status="failed", error=str(exc))
