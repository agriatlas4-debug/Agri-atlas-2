"""Readings, live feed (SSE/WebSocket) and history."""
from __future__ import annotations

import datetime as dt
import json
import queue
from collections.abc import Iterator
from typing import Any

from flask import Blueprint, Response, current_app, jsonify, request, stream_with_context

from ..context import get_runtime, get_settings, get_store
from ..services.validation import parse_query_float, parse_timestamp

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
    """Persisted readings for the Analytics page.

    The window is anchored to the newest stored row instead of the server
    clock, so sensor timestamps from another timezone and an offline Pi do not
    shift the range.
    """
    settings = get_settings()
    try:
        hours = parse_query_float(request.args.get("hours"), "Hours", minimum=1, maximum=24 * 30, default=24.0)
    except ValueError as exc:
        return jsonify({"ok": False, "error": str(exc)}), 400
    store = get_store()
    end = dt.datetime.now()
    latest = parse_timestamp(store.latest_reading_ts(settings.season))
    if latest:
        try:
            end = dt.datetime.strptime(latest, "%Y-%m-%d %H:%M:%S")
        except ValueError:
            pass
    since = (end - dt.timedelta(hours=hours)).strftime("%Y-%m-%d %H:%M:%S")
    rows = store.readings_since(settings.season, since)
    return jsonify({"ok": True, "hours": hours, "since": since, "rows": rows})


def register_ws(sock: Any) -> None:
    """WebSocket: push the same `readings` frames as the SSE stream.

    One thread per connection (simple-websocket). Frames come from the same hub
    queue as SSE, so both transports carry identical data.
    """

    @sock.route("/api/ws")
    def readings_ws(ws: Any) -> None:
        hub = current_app.extensions["agri_hub"]
        channel = hub.subscribe()
        try:
            while True:
                try:
                    frame = channel.get(timeout=15)
                except queue.Empty:
                    try:
                        ws.send('{"type":"ping"}')
                    except Exception:
                        break
                    continue
                try:
                    ws.send(json.dumps(frame, ensure_ascii=False, separators=(",", ":")))
                except Exception:
                    break
        finally:
            hub.unsubscribe(channel)
