"""Farm records: settings, stock, users, alerts and field inspections.

These used to live in the dashboard's localStorage. They now persist in SQLite
so every device sees the same farm state.
"""
from __future__ import annotations

import datetime as dt
import sqlite3
from typing import Any

from flask import Blueprint, abort, jsonify, request

from ..context import get_auth, get_runtime, get_settings as get_app_settings, get_sms, get_store
from ..services.auth import VALID_ROLES
from ..services.email_alerts import send_alert_email
from ..services.sms import send_alert_sms
from ..services.store import LEVELS
from ..services.validation import parse_query_int, require_enum, require_text

bp = Blueprint("farm", __name__, url_prefix="/api")


def _body() -> dict[str, Any]:
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        abort(400, description="expected a JSON object body")
    return data


# ------------------------------------------------------------------- settings


@bp.get("/settings")
def get_settings() -> Any:
    return jsonify(get_store().settings())


@bp.put("/settings")
def put_settings() -> Any:
    data = _body()
    try:
        updated = get_store().update_settings(data)
    except (ValueError, TypeError) as exc:
        return jsonify({"ok": False, "error": f"Invalid settings: {exc}"}), 400
    if "planting" in data:
        try:
            get_runtime().planting_date = dt.date.fromisoformat(str(updated["planting"]))
        except ValueError:
            pass
    return jsonify(updated)


# ---------------------------------------------------------------------- stock


@bp.get("/stock")
def list_stock() -> Any:
    return jsonify(get_store().stock())


@bp.post("/stock")
def add_stock() -> Any:
    try:
        item = get_store().add_stock(_body())
    except (ValueError, TypeError) as exc:
        return jsonify({"ok": False, "error": str(exc)}), 400
    return jsonify(item), 201


@bp.patch("/stock/<int:item_id>")
def patch_stock(item_id: int) -> Any:
    try:
        item = get_store().update_stock(item_id, _body())
    except KeyError:
        return jsonify({"ok": False, "error": "stock item not found"}), 404
    except (ValueError, TypeError) as exc:
        return jsonify({"ok": False, "error": f"Invalid stock update: {exc}"}), 400
    return jsonify(item)


@bp.delete("/stock/<int:item_id>")
def delete_stock(item_id: int) -> Any:
    if not get_store().delete_stock(item_id):
        return jsonify({"ok": False, "error": "stock item not found"}), 404
    return jsonify({"ok": True, "id": item_id})


# ---------------------------------------------------------------------- users


@bp.get("/users")
def list_users() -> Any:
    return jsonify(get_store().users())


@bp.post("/users")
def add_user() -> Any:
    payload = _body()
    if str(payload.get("role", "Viewer")) not in VALID_ROLES:
        return jsonify({"ok": False, "error": "Unknown user role."}), 400
    try:
        user = get_store().add_user(payload)
    except (ValueError, TypeError) as exc:
        return jsonify({"ok": False, "error": str(exc)}), 400
    return jsonify(user), 201


@bp.patch("/users/<int:user_id>")
def patch_user(user_id: int) -> Any:
    payload = _body()
    if "role" in payload and str(payload["role"]) not in VALID_ROLES:
        return jsonify({"ok": False, "error": "Unknown user role."}), 400
    try:
        if get_auth().is_last_admin(user_id) and (
            payload.get("active") is False or payload.get("role", "Admin") != "Admin"
        ):
            return jsonify({"ok": False, "error": "The last active administrator cannot be disabled or demoted."}), 409
        user = get_store().update_user(user_id, payload)
    except KeyError:
        return jsonify({"ok": False, "error": "user not found"}), 404
    except (ValueError, TypeError) as exc:
        return jsonify({"ok": False, "error": str(exc)}), 400
    except sqlite3.IntegrityError:
        return jsonify({"ok": False, "error": "That email address already has an account."}), 409
    return jsonify(user)


@bp.delete("/users/<int:user_id>")
def delete_user(user_id: int) -> Any:
    if get_auth().is_last_admin(user_id):
        return jsonify({"ok": False, "error": "The last active administrator cannot be removed."}), 409
    if not get_store().delete_user(user_id):
        return jsonify({"ok": False, "error": "user not found"}), 404
    return jsonify({"ok": True, "id": user_id})


# --------------------------------------------------------------------- alerts


@bp.get("/alerts")
def list_alerts() -> Any:
    try:
        limit = parse_query_int(request.args.get("limit"), "Limit", minimum=1, maximum=500, default=100)
    except ValueError as exc:
        return jsonify({"ok": False, "error": str(exc)}), 400
    return jsonify(get_store().alerts(limit))


@bp.post("/alerts")
def add_alert() -> Any:
    data = _body()
    try:
        level = require_enum(data.get("level"), "Level", LEVELS, default="info")
        title = require_text(data.get("title"), "Title", 160)
        detail = require_text(data.get("detail"), "Detail", 400, required=False)
        key = require_text(data.get("key"), "Key", 80, required=False)
    except ValueError as exc:
        return jsonify({"ok": False, "error": str(exc)}), 400
    alert = get_store().add_alert(level=level, title=title, detail=detail, key=key)
    sent: list[dict[str, Any]] = []
    emailed: list[dict[str, Any]] = []
    if alert is not None:
        # Warning and critical alerts also reach the configured SMS and email
        # recipients. Delivery errors are logged by the services and never fail
        # the alert POST.
        sent = send_alert_sms(get_store(), get_sms(), alert)
        emailed = send_alert_email(get_store(), get_app_settings(), alert)
    # A deduplicated alert is not an error: the client only needs to know it exists.
    return (
        jsonify({"ok": True, "deduped": alert is None, "alert": alert, "sms": sent, "email": emailed}),
        200 if alert is None else 201,
    )


@bp.patch("/alerts/<int:alert_id>")
def patch_alert(alert_id: int) -> Any:
    try:
        return jsonify(get_store().ack_alert(alert_id))
    except KeyError:
        return jsonify({"ok": False, "error": "alert not found"}), 404


@bp.post("/alerts/ack-all")
def ack_all_alerts() -> Any:
    return jsonify({"ok": True, "acknowledged": get_store().ack_all_alerts()})


@bp.delete("/alerts")
def clear_alerts() -> Any:
    return jsonify({"ok": True, "deleted": get_store().clear_alerts()})


# ---------------------------------------------------------------- inspections


@bp.get("/inspections")
def list_inspections() -> Any:
    return jsonify(get_store().inspections())


@bp.post("/inspections")
def add_inspection() -> Any:
    try:
        return jsonify(get_store().add_inspection(_body())), 201
    except (ValueError, TypeError) as exc:
        return jsonify({"ok": False, "error": str(exc)}), 400


# ---------------------------------------------------------------------- reset


@bp.post("/reset")
def reset() -> Any:
    """Clear farm records and reseed defaults. Sensor history is kept."""
    get_store().reset_farm_data()
    return jsonify({"ok": True})
