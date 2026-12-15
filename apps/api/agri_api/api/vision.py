"""Leaf-photo classification.

The camera lives on the Pi, so the API never opens one:

    POST /api/vision          a photo uploaded from the dashboard is classified
                              here (onnxruntime, model in models/vision).
    POST /api/vision/result   the Pi posts the label it computed, with the JPEG
                              it came from (multipart/form-data).
    GET  /api/vision/latest   the newest classification the Pi posted.
    GET  /api/vision/frame    the newest JPEG snapshot (empty 204 before the
                              first one).
    POST /api/vision/request  ask the Pi for a fresh check on its next ingest.
"""
from __future__ import annotations

import datetime as dt
import io
import json
from typing import Any

from flask import Blueprint, Response, jsonify, request

from ..context import get_auth, get_cloudinary, get_runtime, get_store

bp = Blueprint("vision", __name__, url_prefix="/api/vision")


@bp.post("")
def classify_upload() -> Any:
    size = request.content_length or 0
    if not size or size > 15_000_000:
        return jsonify({"ok": False, "error": "send one image, under 15 MB"}), 400
    try:
        data = request.get_data(cache=False)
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
        return jsonify({"ok": False, "error": str(exc)}), 500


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
    label = str(payload.get("label") or "").strip()
    if not label:
        return jsonify({"ok": False, "error": "result needs a label"}), 400

    probs = payload.get("probs")
    if isinstance(probs, str):
        try:
            probs = json.loads(probs)
        except ValueError:
            probs = {}
    try:
        confidence = float(payload.get("confidence")) if payload.get("confidence") not in (None, "") else None
    except (TypeError, ValueError):
        confidence = None

    jpeg: bytes | None = None
    upload = request.files.get("image")
    if upload is not None:
        jpeg = upload.read()
        if len(jpeg) > 15_000_000:
            return jsonify({"ok": False, "error": "image too large (15 MB limit)"}), 413

    record = get_runtime().store_vision(
        {
            "label": label,
            "confidence": confidence,
            "advice": payload.get("advice") or "",
            "probs": probs if isinstance(probs, dict) else {},
        },
        jpeg,
    )

    cloud = get_cloudinary()
    if cloud.enabled and jpeg:
        device = str(payload.get("device") or "pi").strip()[:120] or "pi"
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
                        "advice": payload.get("advice") or "",
                        "probs": probs if isinstance(probs, dict) else {},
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
