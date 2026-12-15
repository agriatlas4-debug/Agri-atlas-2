"""Leaf-photo classification.

The camera lives on the Pi, so the API never opens one:

    POST /api/vision          a photo uploaded from the dashboard is classified
                              here (onnxruntime, model in models/vision).
    POST /api/vision/result   the Pi posts the label it computed, with the JPEG
                              it came from (multipart/form-data).
    GET  /api/vision/latest   the newest classification the Pi posted.
    GET  /api/vision/frame    the newest JPEG snapshot (empty 204 before the
                              first one).
    POST /api/vision/request  ask the Pi for a fresh check.
    GET  /api/vision/request/pending?wait=25
                              Pi long-poll: blocks until a check is requested
                              (device token), so photos respond in ~seconds
                              instead of waiting for the next ingest.
"""
from __future__ import annotations

import datetime as dt
import io
import json
from pathlib import Path
from typing import Any

from flask import Blueprint, Response, jsonify, request

from ..context import get_auth, get_cloudinary, get_runtime, get_store
from ..services.validation import parse_query_int, require_text, validate_confidence, validate_probs

bp = Blueprint("vision", __name__, url_prefix="/api/vision")

_EXTRA_LABELS = {"uncertain", "early_stress", "advanced_stress"}
_IMAGE_SUFFIXES = {".jpg", ".jpeg", ".png", ".webp"}


def _known_labels() -> set[str]:
    return set(get_runtime().models.vision_classes()) | _EXTRA_LABELS


@bp.post("")
def classify_upload() -> Any:
    size = request.content_length or 0
    if not size or size > 15_000_000:
        return jsonify({"ok": False, "error": "send one image, under 15 MB"}), 400
    mimetype = (request.mimetype or "").lower()
    if mimetype and not mimetype.startswith("image/"):
        return jsonify({"ok": False, "error": "send an image file"}), 400
    try:
        data = request.get_data(cache=False)
        if not data or len(data) > 15_000_000:
            return jsonify({"ok": False, "error": "send one image, under 15 MB"}), 400
        result = get_runtime().models.classifier().predict(io.BytesIO(data))

        # Keep uploaded images for later model retraining (optional Cloudinary).
        cloud = get_cloudinary()
        if cloud.enabled and isinstance(result, dict) and result.get("label"):
            uploaded = cloud.upload_image(
                data,
                filename=f"dashboard-{dt.datetime.now().strftime('%Y%m%d-%H%M%S')}",
                context={
                    "source": "dashboard",
                    "label": str(result.get("label") or ""),
                    "confidence": str(result.get("confidence") or ""),
                },
                tags=["agri-atlas", "vision", "dashboard", str(result.get("label") or "unknown")],
            )
            if uploaded and uploaded.get("url"):
                get_store().insert_vision_training_image(
                    {
                        "created_at": dt.datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
                        "source": "dashboard",
                        "device": "dashboard-upload",
                        "label": str(result.get("label") or ""),
                        "confidence": result.get("confidence"),
                        "image_url": uploaded.get("url") or "",
                        "public_id": uploaded.get("public_id") or "",
                        "payload": {
                            "top": result.get("top"),
                            "probs": result.get("probs") or {},
                            "cloudinary": {k: v for k, v in uploaded.items() if k != "url"},
                        },
                    }
                )
                result["image_url"] = uploaded.get("url")
        return jsonify(result)
    except Exception as exc:  # noqa: BLE001 - reported to the dashboard
        message = str(exc)
        if type(exc).__name__ in {"UnidentifiedImageError", "InvalidImageError"} or "cannot identify image" in message.lower():
            return jsonify({"ok": False, "error": "send a valid image file"}), 400
        return jsonify({"ok": False, "error": message}), 500


@bp.post("/result")
def post_result() -> Any:
    """The Pi ran the model and sends the answer plus the frame it used."""
    if not get_auth().device_authorized():
        return jsonify({"ok": False, "error": "invalid or missing device token"}), 401
    form = request.form if request.form else {}
    payload: dict[str, Any] = dict(form)
    if not payload:
        body = request.get_json(silent=True)
        if isinstance(body, dict):
            payload = body
    try:
        label = require_text(payload.get("label"), "Label", 120)
        if label not in _known_labels():
            return jsonify({"ok": False, "error": "unknown leaf label"}), 400
        if "top" in payload and payload.get("top") not in (None, ""):
            require_text(payload.get("top"), "Top label", 120)

        raw_probs = payload.get("probs")
        if isinstance(raw_probs, str):
            try:
                raw_probs = json.loads(raw_probs)
            except ValueError:
                return jsonify({"ok": False, "error": "probs must be a JSON object"}), 400
        probs = validate_probs(raw_probs)
        confidence = validate_confidence(payload.get("confidence"))
        advice = require_text(payload.get("advice"), "Advice", 2000, required=False)
        device = require_text(payload.get("device"), "Device", 120, required=False, default="pi")
    except ValueError as exc:
        return jsonify({"ok": False, "error": str(exc)}), 400

    jpeg: bytes | None = None
    upload = request.files.get("image")
    if upload is not None:
        suffix = Path(upload.filename or "").suffix.lower()
        mimetype = (getattr(upload, "mimetype", "") or "").lower()
        if suffix not in _IMAGE_SUFFIXES and not mimetype.startswith("image/"):
            return jsonify({"ok": False, "error": "image must be JPEG or PNG"}), 400
        jpeg = upload.read()
        if not jpeg:
            return jsonify({"ok": False, "error": "image is empty"}), 400
        if len(jpeg) > 15_000_000:
            return jsonify({"ok": False, "error": "image too large (15 MB limit)"}), 413

    record = get_runtime().store_vision(
        {"label": label, "confidence": confidence, "advice": advice, "probs": probs},
        jpeg,
    )

    cloud = get_cloudinary()
    if cloud.enabled and jpeg:
        uploaded = cloud.upload_image(
            jpeg,
            filename=f"pi-{dt.datetime.now().strftime('%Y%m%d-%H%M%S')}",
            context={
                "source": "pi",
                "device": device,
                "label": label,
                "confidence": str(confidence if confidence is not None else ""),
            },
            tags=["agri-atlas", "vision", "pi", label],
        )
        if uploaded and uploaded.get("url"):
            get_store().insert_vision_training_image(
                {
                    "created_at": dt.datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
                    "source": "pi",
                    "device": device,
                    "label": label,
                    "confidence": confidence,
                    "image_url": uploaded.get("url") or "",
                    "public_id": uploaded.get("public_id") or "",
                    "payload": {
                        "advice": advice,
                        "probs": probs,
                        "cloudinary": {k: v for k, v in uploaded.items() if k != "url"},
                    },
                }
            )
            record["image_url"] = uploaded.get("url")

    return jsonify({"ok": True, "result": record, "history_rows": get_store().reading_count()})


@bp.get("/latest")
def latest() -> Any:
    record = get_runtime().latest_vision()
    if not record:
        return jsonify({"ok": False, "error": "no photo check received yet"}), 404
    return jsonify(record)


@bp.get("/frame")
def frame() -> Response:
    jpeg = get_runtime().latest_frame()
    if not jpeg:
        return Response(status=204)
    return Response(jpeg, mimetype="image/jpeg", headers={"Cache-Control": "no-store"})


@bp.post("/request")
def request_check() -> Any:
    get_runtime().request_vision()
    return jsonify({"ok": True, "queued": True})


@bp.get("/request/pending")
def request_pending() -> Any:
    """Long-poll (device token): hold up to ?wait= seconds for a photo request."""
    if not get_auth().device_authorized():
        return jsonify({"ok": False, "error": "invalid or missing device token"}), 401
    try:
        wait = parse_query_int(request.args.get("wait"), "Wait", minimum=0, maximum=30, default=25)
    except ValueError as exc:
        return jsonify({"ok": False, "error": str(exc)}), 400
    requested = get_runtime().wait_vision_request(float(wait))
    return jsonify({"ok": True, "requested": requested})
