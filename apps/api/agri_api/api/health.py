"""Service health for operators and the dashboard footer."""
from __future__ import annotations

from typing import Any

from flask import Blueprint, current_app, jsonify

from ..context import get_runtime, get_settings, get_sms
from ..services.mailer import email_configured

bp = Blueprint("health", __name__, url_prefix="/api")


@bp.get("/health")
def health() -> Any:
    payload = get_runtime().health_payload()
    # Lets the dashboard skip doomed WebSocket handshakes when /api/ws is off.
    payload["live"] = {
        "websocket": bool(current_app.extensions.get("agri_ws")),
        "sse": True,
    }
    settings = get_settings()
    payload["sms_enabled"] = get_sms().configured
    payload["email_enabled"] = email_configured(settings)
    payload["email_provider"] = settings.email_provider
    return jsonify(payload)
