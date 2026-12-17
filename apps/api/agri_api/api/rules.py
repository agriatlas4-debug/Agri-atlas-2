"""Crop rule profiles: read, save, switch crop and reset to defaults.

All routes sit under the authenticated /api guard: any signed-in operator may
read them, while mutations are CSRF-checked and blocked for Viewer accounts.
The runtime re-evaluates immediately after a change and on every ingest.
"""
from __future__ import annotations

from typing import Any

from flask import Blueprint, jsonify, request

from ..context import get_runtime, get_store
from ..services import rules as rule_engine

bp = Blueprint("rules", __name__, url_prefix="/api")


def _bad(message: str) -> tuple[Any, int]:
    return jsonify({"ok": False, "error": message}), 400


def _overview() -> dict[str, Any]:
    store = get_store()
    runtime = get_runtime()
    crop = store.active_rule_crop()
    profile = store.rule_profile(crop)
    return {
        "ok": True,
        "crop": crop,
        "crops": list(rule_engine.CROPS),
        "rules": profile["rules"],
        "is_default": profile["is_default"],
        "updated_at": profile["updated_at"],
        "actuators": runtime.actuators_snapshot(),
    }


@bp.get("/rules")
def get_rules() -> Any:
    return jsonify(_overview())


@bp.put("/rules")
def put_rules() -> Any:
    payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        return _bad("Rules payload must be a JSON object.")
    unknown = sorted(set(payload) - {"rules"})
    if unknown:
        return _bad(f"Unknown field(s): {', '.join(unknown)}.")
    if "rules" not in payload:
        return _bad("rules is required.")
    store = get_store()
    crop = store.active_rule_crop()
    try:
        store.save_rule_profile(crop, payload["rules"])
    except (ValueError, TypeError) as exc:
        return _bad(str(exc))
    get_runtime().reevaluate_rules()
    return jsonify(_overview())


@bp.post("/rules/crop")
def set_rule_crop() -> Any:
    payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        return _bad("Crop payload must be a JSON object.")
    unknown = sorted(set(payload) - {"crop"})
    if unknown:
        return _bad(f"Unknown field(s): {', '.join(unknown)}.")
    if "crop" not in payload:
        return _bad("crop is required.")
    store = get_store()
    try:
        crop = rule_engine.validate_crop(payload["crop"])
        store.set_active_rule_crop(crop)
    except (ValueError, TypeError) as exc:
        return _bad(str(exc))
    get_runtime().reevaluate_rules()
    return jsonify(_overview())


@bp.post("/rules/reset")
def reset_rules() -> Any:
    payload = request.get_json(silent=True)
    if payload is not None and not isinstance(payload, dict):
        return _bad("Reset rules takes no fields.")
    if isinstance(payload, dict) and payload:
        return _bad("Reset rules takes no fields.")
    store = get_store()
    store.reset_rule_profile(store.active_rule_crop())
    get_runtime().reevaluate_rules()
    return jsonify(_overview())
