"""Development/production entry point.

    python apps/api/run.py

Serves the API (and the exported dashboard, when apps/api/static_build exists).
Serves with waitress by default. With AGRI_WS=1 the WebSocket feed (/api/ws) is
enabled and the app runs on Werkzeug's threaded server instead, since waitress
cannot upgrade connections. Env vars match the previous Pi server: AGRI_PORT,
AGRI_PLANTING, AGRI_SEASON, AGRI_LOG_SECONDS, AGRI_STREAM_SECONDS,
AGRI_CONTROL_TOKEN, AGRI_DATABASE_URL.
"""
from __future__ import annotations

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from agri_api import create_app  # noqa: E402


def main() -> None:
    app = create_app()
    settings = app.extensions["agri_settings"]
    # Railway/Fly inject PORT; the Pi keeps using AGRI_PORT via Settings.
    port = int(os.environ.get("PORT") or settings.port)
    store = app.extensions["agri_store"]
    where = store.describe()
    print(f"Agri-Atlas API on http://0.0.0.0:{port} ({where['backend']})")
    if where.get("fallback_reason"):
        print(f"[db] AGRI_DATABASE_URL is set but unusable ({where['fallback_reason']})")
        print(f"[db] falling back to SQLite at {where['path']} - data is local to this machine")

    # waitress is a plain WSGI server and cannot upgrade WebSocket connections.
    # /api/ws is opt-in (AGRI_WS=1); only then does the server change.
    if app.extensions.get("agri_ws"):
        print("[ws] AGRI_WS=1: serving /api/ws with threaded Werkzeug")
        print("[ws] keep waitress for production by leaving AGRI_WS unset; SSE carries the same frames")
        app.run(host="0.0.0.0", port=port, threaded=True)
        return

    try:
        from waitress import serve
    except ImportError:
        app.run(host="0.0.0.0", port=port, threaded=True)
        return
    serve(app, host="0.0.0.0", port=port, threads=16, channel_timeout=900)


if __name__ == "__main__":
    main()
