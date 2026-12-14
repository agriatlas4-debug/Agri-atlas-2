"""Readings, live stream and history."""
from __future__ import annotations

import datetime as dt
import json
import queue
from collections.abc import Iterator
from typing import Any

from flask import Blueprint, Response, current_app, jsonify, request, stream_with_context

from ..context import get_runtime, get_settings, get_store

bp = Blueprint("readings", __name__, url_prefix="/api")


@bp.get("/readings")
def readings() -> Any:
    runtime = get_runtime()
    return jsonify(runtime.snapshot())


@bp.get("/stream")
def stream() -> Response:
    """Server-sent events: one `readings` event per sample tick."""
    hub = current_app.extensions["agri_hub"]

    def generate() -> Iterator[str]:
        channel = hub.subscribe()
        try:
            yield "retry: 3000\n\n"
            while True:
                try:
                    frame = channel.get(timeout=15)
                except queue.Empty:
                    yield ": keep-alive\n\n"
                    continue
                payload = json.dumps(frame, ensure_ascii=False, separators=(",", ":"))
                yield f"event: readings\ndata: {payload}\n\n"
        finally:
            hub.unsubscribe(channel)

    return Response(
        stream_with_context(generate()),
        mimetype="text/event-stream",
        headers={
            "Cache-Control": "no-store",
            "X-Accel-Buffering": "no",
        },
    )


@bp.get("/history")
def history() -> Any:
    """Persisted readings for the Analytics page."""
    settings = get_settings()
    try:
        hours = max(1.0, min(float(request.args.get("hours", "24")), 24 * 30))
    except ValueError:
        hours = 24.0
    since = (dt.datetime.now() - dt.timedelta(hours=hours)).strftime("%Y-%m-%d %H:%M:%S")
    rows = get_store().readings_since(settings.season, since)
    return jsonify({"ok": True, "hours": hours, "since": since, "rows": rows})
