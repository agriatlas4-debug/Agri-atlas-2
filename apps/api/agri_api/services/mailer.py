"""Plain-text transactional email over Resend's HTTPS API or SMTP.

Optional in every deployment: when neither ``AGRI_RESEND_API_KEY`` nor
``AGRI_SMTP_HOST`` is configured the API treats password reset and alert email
as unavailable. Resend takes priority when both are set because it uses HTTPS
port 443, which works on hosted platforms that block outbound SMTP (Railway
Free/Hobby/Trial). Alert email (warn/crit alerts to saved recipients) is
dispatched by ``services/email_alerts.py``.
"""
from __future__ import annotations

import json
import smtplib
import ssl
import urllib.error
import urllib.request
from email.message import EmailMessage
from email.utils import formataddr

from ..config import Settings

SMTP_TIMEOUT_SECONDS = 10
RESEND_API_URL = "https://api.resend.com/emails"


class MailError(Exception):
    """Raised when the mail provider refuses or cannot be reached."""


def email_configured(settings: Settings) -> bool:
    return settings.email_enabled


def _send_resend(settings: Settings, sender: str, to_email: str, subject: str, body: str) -> None:
    payload = json.dumps(
        {
            "from": formataddr(("Agri-Atlas", sender)),
            "to": [to_email],
            "subject": subject,
            "text": body,
        }
    ).encode("utf-8")
    request = urllib.request.Request(
        RESEND_API_URL,
        data=payload,
        method="POST",
        headers={
            "Authorization": f"Bearer {settings.resend_api_key}",
            "Content-Type": "application/json",
            "Accept": "application/json",
        },
    )
    try:
        with urllib.request.urlopen(request, timeout=SMTP_TIMEOUT_SECONDS) as response:
            response.read()
    except urllib.error.HTTPError as exc:
        detail = ""
        try:
            error_body = json.loads(exc.read().decode("utf-8", errors="replace"))
            if isinstance(error_body, dict):
                detail = str(error_body.get("message") or error_body.get("error") or "")
        except (OSError, ValueError):
            detail = ""
        message = f"Resend returned HTTP {exc.code}"
        if detail:
            message += f": {detail[:300]}"
        raise MailError(message) from exc
    except (urllib.error.URLError, OSError, ValueError) as exc:
        reason = getattr(exc, "reason", exc)
        raise MailError(f"Could not reach Resend: {reason}") from exc


def send_email(settings: Settings, to_email: str, subject: str, body: str) -> None:
    """Send one plain-text email. Tests monkeypatch this function."""
    sender = settings.smtp_from or settings.smtp_user
    if settings.resend_api_key:
        _send_resend(settings, sender, to_email, subject, body)
        return

    message = EmailMessage()
    message["From"] = formataddr(("Agri-Atlas", sender))
    message["To"] = to_email
    message["Subject"] = subject
    message.set_content(body)

    try:
        if settings.smtp_security == "ssl":
            with smtplib.SMTP_SSL(
                settings.smtp_host,
                settings.smtp_port,
                timeout=SMTP_TIMEOUT_SECONDS,
                context=ssl.create_default_context(),
            ) as smtp:
                if settings.smtp_user:
                    smtp.login(settings.smtp_user, settings.smtp_password)
                smtp.send_message(message)
        else:
            with smtplib.SMTP(settings.smtp_host, settings.smtp_port, timeout=SMTP_TIMEOUT_SECONDS) as smtp:
                smtp.ehlo()
                if settings.smtp_security != "none":
                    smtp.starttls(context=ssl.create_default_context())
                    smtp.ehlo()
                if settings.smtp_user:
                    smtp.login(settings.smtp_user, settings.smtp_password)
                smtp.send_message(message)
    except (OSError, smtplib.SMTPException) as exc:
        message = str(exc)
        if isinstance(exc, OSError) and getattr(exc, "errno", None) == 101:
            message += " — outbound SMTP is blocked on some hosts; configure AGRI_RESEND_API_KEY to send over HTTPS."
        raise MailError(message) from exc


def send_password_reset(settings: Settings, to_email: str, reset_url: str, minutes: int) -> None:
    body = (
        "Someone asked to reset the password for your Agri-Atlas account.\n\n"
        f"Open this link to choose a new password (valid for {minutes} minutes):\n\n"
        f"{reset_url}\n\n"
        "Your current password stays active and your existing sessions are signed out\n"
        "once the new password is saved.\n\n"
        "If you did not ask for this, you can ignore this email.\n"
    )
    send_email(settings, to_email, "Reset your Agri-Atlas password", body)
