"""Actuator state and manual overrides.

Manual control is authorized by the signed-in dashboard session. The auth guard
requires a logged-in user, a valid CSRF token for mutating requests, and blocks
Viewer-role accounts from making changes.
"""
from __future__ import annotations

from typing import Any

from flask import Blueprint, jsonify, request

from ..context import get_runtime
from ..services import rules

bp = Blueprint("actuators", __name__, url_prefix="/api")


@bp.get("/actuators")
def actuators() -> Any:
    runtime = get_runtime()
    if not runtime.readings:
        runtime.actuators = rules.blank()
    with runtime.lock:
        return jsonify(runtime.actuators)


@bp.post("/actuators")
def set_actuator() -> Any:
    runtime = get_runtime()

    payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        return jsonify({"ok": False, "error": "Actuator command must be a JSON object."}), 400
    actuator = payload.get("actuator")
    mode = payload.get("mode")
    if actuator not in rules.ACTUATORS or mode not in ("auto", "on", "off"):
        return jsonify({"ok": False, "error": "Unknown actuator or mode."}), 400
    try:
        states = runtime.set_override(actuator, mode)
    except ValueError as exc:
        return jsonify({"ok": False, "error": str(exc)}), 400
    return jsonify({"ok": True, "actuators": states})
