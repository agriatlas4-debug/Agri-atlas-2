"""Email recipient management and alert email delivery status.

Browser routes are session/CSRF protected by the global auth guard. Viewers can
read the list but mutations return 403 there; the dashboard disables the same
actions. SMTP credentials stay on the server and are never echoed back.
"""
from __future__ import annotations

from typing import Any

from flask import Blueprint, abort, jsonify, request

from ..context import get_settings, get_store
from ..services.db import INTEGRITY_ERROR
from ..services.email_alerts import send_test_email
from ..services.mailer import MailError, email_configured
from ..services.validation import parse_query_int, require_number

bp = Blueprint("email", __name__, url_prefix="/api")


def _body() -> dict[str, Any]:
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        abort(400, description="expected a JSON object body")
    return data


@bp.get("/email")
def email_overview() -> Any:
    try:
        limit = parse_query_int(request.args.get("limit"), "Limit", minimum=1, maximum=100, default=20)
    except ValueError as exc:
        return jsonify({"ok": False, "error": str(exc)}), 400
    return jsonify(
        {
            "configured": email_configured(get_settings()),
            "recipients": get_store().email_recipients(),
            "messages": get_store().email_messages(limit),
        }
    )


@bp.post("/email/recipients")
def add_recipient() -> Any:
    try:
        recipient = get_store().add_email_recipient(_body())
    except INTEGRITY_ERROR:
        return jsonify({"ok": False, "error": "That email address is already saved."}), 409
    except (ValueError, TypeError) as exc:
        return jsonify({"ok": False, "error": str(exc)}), 400
    return jsonify(recipient), 201


@bp.patch("/email/recipients/<int:recipient_id>")
def patch_recipient(recipient_id: int) -> Any:
    try:
        recipient = get_store().update_email_recipient(recipient_id, _body())
    except KeyError:
        return jsonify({"ok": False, "error": "recipient not found"}), 404
    except INTEGRITY_ERROR:
        return jsonify({"ok": False, "error": "That email address is already saved."}), 409
    except (ValueError, TypeError) as exc:
        return jsonify({"ok": False, "error": str(exc)}), 400
    return jsonify(recipient)


@bp.delete("/email/recipients/<int:recipient_id>")
def delete_recipient(recipient_id: int) -> Any:
    if not get_store().delete_email_recipient(recipient_id):
        return jsonify({"ok": False, "error": "recipient not found"}), 404
    return jsonify({"ok": True, "id": recipient_id})


@bp.post("/email/test")
def test_email() -> Any:
    data = _body()
    recipient_id = data.get("recipient_id")
    try:
        recipient_id = require_number(recipient_id, "Recipient", minimum=1, integer=True)
        recipient = get_store().email_recipient(int(recipient_id))
    except KeyError:
        return jsonify({"ok": False, "error": "recipient not found"}), 404
    except (ValueError, TypeError) as exc:
        return jsonify({"ok": False, "error": str(exc)}), 400
    try:
        message = send_test_email(get_store(), get_settings(), recipient)
    except (MailError, ValueError) as exc:
        # A failed send is recorded by send_test_email; this is only for a bug
        # before the record exists (e.g. a bad stored address from an old DB).
        return jsonify({"ok": False, "error": str(exc)}), 400
    return jsonify({"ok": message["status"] != "failed", "message": message})
