"""Plain-text transactional email over SMTP.

Optional in every deployment: when ``AGRI_SMTP_HOST`` is empty the API treats
password reset and alert email as unavailable. Alert email (warn/crit alerts to
saved recipients) is dispatched by ``services/email_alerts.py``.
"""
from __future__ import annotations

import smtplib
import ssl
from email.message import EmailMessage
from email.utils import formataddr

from ..config import Settings

SMTP_TIMEOUT_SECONDS = 10


class MailError(Exception):
    """Raised when the SMTP server refuses or cannot be reached."""


def email_configured(settings: Settings) -> bool:
    return bool(settings.smtp_host and (settings.smtp_from or settings.smtp_user))


def send_email(settings: Settings, to_email: str, subject: str, body: str) -> None:
    """Send one plain-text email. Tests monkeypatch this function."""
    sender = settings.smtp_from or settings.smtp_user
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
        raise MailError(str(exc)) from exc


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
