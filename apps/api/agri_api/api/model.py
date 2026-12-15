"""Model capability and retraining-readiness endpoints.

    GET /api/model                 deployed vision/forecast model capabilities
    GET /api/model/status          same payload, explicit name
    GET /api/model/training-data   weak-labelled Cloudinary image counts/readiness
    GET /api/model/training-data/images
                                   newest stored training rows for curation/export

The same routes are also mounted under `/api/v1/model` as a versioned alias.
"""
from __future__ import annotations

from typing import Any

from flask import Blueprint, jsonify, request

from ..context import get_runtime, get_store
from ..services.validation import parse_query_int
from ..services.vision_dataset import DEFAULT_MIN_PER_CLASS, readiness_from_counts


def _min_per_class() -> int | None:
    raw = request.args.get("min_per_class", str(DEFAULT_MIN_PER_CLASS))
    try:
        value = int(raw)
    except (TypeError, ValueError):
        return None
    if value < 1 or value > 10000:
        return None
    return value


def _status_payload() -> dict[str, Any]:
    runtime = get_runtime()
    models = runtime.models
    status = models.status()
    readiness = readiness_from_counts(get_store().vision_training_image_counts())
    return {
        "ok": True,
        "model_api_version": 1,
        "models": status,
        "forecast": {
            "available": status["forecast"],
            "bundle": "models/forecast/forecast_bundle.joblib",
            "targets": ["moist", "soilTemp", "airTemp", "rh"],
            "horizons": ["1h", "3h"],
            "endpoint": "/api/forecast",
        },
        "vision": {
            "available": status["vision"],
            "classes": models.vision_classes(),
            "confidence_threshold": 0.6,
            "endpoint": "/api/vision",
            "pi_result_endpoint": "/api/vision/result",
        },
        "suggestions": {
            "plant_health_endpoint": "/api/plant-health",
            "mode": "rule_based_from_model_outputs",
            "disease_risk": "heuristic",
        },
        "training_data": readiness,
    }


def _training_data_payload() -> tuple[dict[str, Any], int]:
    minimum = _min_per_class()
    if minimum is None:
        return {"ok": False, "error": "min_per_class must be an integer from 1 to 10000"}, 400
    readiness = readiness_from_counts(
        get_store().vision_training_image_counts(), min_per_class=minimum
    )
    return {"ok": True, **readiness}, 200


def _training_images_payload() -> tuple[dict[str, Any], int]:
    label = (request.args.get("label") or "").strip() or None
    if label is not None and len(label) > 120:
        return {"ok": False, "error": "Label must be 120 characters or fewer."}, 400
    try:
        limit = parse_query_int(request.args.get("limit"), "Limit", minimum=1, maximum=5000, default=500)
    except ValueError as exc:
        return {"ok": False, "error": str(exc)}, 400
    rows = get_store().list_vision_training_images(label=label, limit=limit)
    images: list[dict[str, Any]] = []
    for row in rows:
        payload = row.get("payload") if isinstance(row.get("payload"), dict) else {}
        images.append(
            {
                "id": row.get("id"),
                "created_at": row.get("created_at"),
                "source": row.get("source"),
                "device": row.get("device"),
                "label": row.get("label"),
                "confidence": row.get("confidence"),
                "image_url": row.get("image_url"),
                "public_id": row.get("public_id"),
                "payload": {key: payload[key] for key in ("top", "probs") if key in payload},
            }
        )
    return {"ok": True, "weak_labels": True, "images": images}, 200


def _make_blueprint(name: str, prefix: str) -> Blueprint:
    bp = Blueprint(name, __name__, url_prefix=prefix)

    @bp.get("")
    def status_root() -> Any:
        return jsonify(_status_payload())

    @bp.get("/status")
    def status() -> Any:
        return jsonify(_status_payload())

    @bp.get("/training-data")
    def training_data() -> Any:
        payload, status_code = _training_data_payload()
        return jsonify(payload), status_code

    @bp.get("/training-data/images")
    def training_images() -> Any:
        payload, status_code = _training_images_payload()
        return jsonify(payload), status_code

    return bp


bp = _make_blueprint("model", "/api/model")
bp_v1 = _make_blueprint("model_v1", "/api/v1/model")
