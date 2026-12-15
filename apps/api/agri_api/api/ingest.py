"""Telemetry from the Pi.

    POST /api/ingest   one sensor frame; the response carries the actuator
                       states the Pi must apply, plus the next interval.
    GET  /api/device   device freshness for the dashboard (same data as
                       `/api/health` exposes under `device`).

Auth: the Pi sends `X-Agri-Device-Token: <device ingest token>`. The token is
configured by the server admin (DB) or via AGRI_INGEST_TOKEN env fallback. When
no token is configured the endpoint only accepts loopback callers, so a cloud
instance can never be written to anonymously by accident.
"""
from __future__ import annotations

import hmac
from typing import Any

from flask import Blueprint, jsonify, request

from ..context import get_runtime, get_settings, get_store
from ..services.validation import parse_timestamp, validate_device, validate_queue_count

bp = Blueprint("ingest", __name__, url_prefix="/api")

_LOOPBACK = {"127.0.0.1", "::1", "localhost"}


def _authorized() -> bool:
    settings = get_settings()
    token = get_store().configured_ingest_token(settings.ingest_token)
    if token:
        supplied = request.headers.get("X-Agri-Device-Token", "")
        return hmac.compare_digest(supplied, token)
    return (request.remote_addr or "") in _LOOPBACK


@bp.post("/ingest")
def ingest() -> Any:
    if not _authorized():
        return jsonify({"ok": False, "error": "invalid or missing device token"}), 401

    payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        return jsonify({"ok": False, "error": "ingest expects a JSON object"}), 400
    readings = payload.get("readings")
    if not isinstance(readings, dict) or not readings:
        return jsonify({"ok": False, "error": "readings must be a non-empty object"}), 400

    device = validate_device(payload.get("device"))
    if device is None:
        return jsonify({"ok": False, "error": "device name must be 1-64 characters"}), 400

    if parse_timestamp(payload.get("ts")) is None:
        return jsonify({"ok": False, "error": "ts must be a valid timestamp"}), 400

    queued = validate_queue_count(payload.get("queued"))
    if queued is None:
        return jsonify({"ok": False, "error": "queued must be a non-negative integer"}), 400

    result = get_runtime().ingest(payload)
    return jsonify(result)


@bp.get("/device")
def device() -> Any:
    return jsonify(get_runtime().device_status())
