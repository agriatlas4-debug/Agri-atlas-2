"""Flask application factory for the Agri-Atlas API.

    from agri_api import create_app
    app = create_app()

The API runs off the Pi: the Pi agent posts sensor frames to /api/ingest and the
API answers with actuator commands. Nothing here opens a serial port or a GPIO.

Env vars (all optional): AGRI_PLANTING, AGRI_SEASON, AGRI_PORT, AGRI_LOG_SECONDS,
AGRI_STREAM_SECONDS, AGRI_WS, AGRI_CONTROL_TOKEN, AGRI_INGEST_TOKEN,
AGRI_STALE_SECONDS, AGRI_CORS_ORIGINS, AGRI_START_WORKERS, AGRI_DATABASE_URL (set
it to use PostgreSQL instead of the bundled SQLite file), AGRI_AUTH_RATE_LIMIT,
AGRI_AUTH_RATE_WINDOW_SECONDS and AGRI_PROXY_DEPTH.
"""
from __future__ import annotations

import logging
from typing import Any

from flask import Flask, jsonify, request
from werkzeug.middleware.proxy_fix import ProxyFix

from .api import register_blueprints
from .config import Settings
from .context import get_hub, get_runtime, get_settings, get_store
from .live import LiveHub
from .services.auth import AuthService, register_auth_guards
from .services.cloudinary_store import CloudinaryStore
from .services.sampling import Runtime
from .services.sms import OpenSmsClient
from .services.store import Store
from .web import register_static

__all__ = [
    "create_app",
    "Settings",
    "get_hub",
    "get_runtime",
    "get_settings",
    "get_store",
]


def create_app(settings: Settings | None = None, *, start_workers: bool | None = None) -> Flask:
    settings = settings or Settings()
    settings.ensure_dirs()

    store = Store(
        settings.db_path,
        settings.planting,
        database_url=settings.database_url,
        allow_fallback=settings.db_fallback,
    )

    store.migrate()
    store.seed()

    runtime = Runtime(settings, store)
    hub = LiveHub(runtime, settings.stream_seconds)
    cloudinary = CloudinaryStore(settings)

    app = Flask(__name__, static_folder=None)
    if settings.proxy_depth:
        app.wsgi_app = ProxyFix(
            app.wsgi_app,
            x_for=settings.proxy_depth,
            x_proto=settings.proxy_depth,
            x_host=settings.proxy_depth,
            x_port=settings.proxy_depth,
        )
    app.config["JSON_SORT_KEYS"] = False
    app.config["MAX_CONTENT_LENGTH"] = 16 * 1024 * 1024
    app.json.ensure_ascii = False
    app.extensions["agri_settings"] = settings
    app.extensions["agri_store"] = store
    app.extensions["agri_runtime"] = runtime
    app.extensions["agri_hub"] = hub
    app.extensions["agri_auth"] = AuthService(store, settings)
    app.extensions["agri_cloudinary"] = cloudinary
    app.extensions["agri_sms"] = OpenSmsClient(settings)

    register_blueprints(app)
    register_static(app)

    # WebSocket live feed (/api/ws). Opt-in (AGRI_WS=1): waitress cannot upgrade
    # connections, so enabling it also makes run.py serve with threaded Werkzeug.
    # Off by default, so installing flask-sock never changes the production server.
    app.extensions["agri_ws"] = False
    if settings.ws_enabled:
        try:
            from flask_sock import Sock

            from .api.readings import register_ws

            sock = Sock()
            sock.init_app(app)
            register_ws(sock)
            app.extensions["agri_ws"] = True
        except Exception as exc:  # pragma: no cover - optional dep / server support
            logging.getLogger(__name__).warning(
                "AGRI_WS=1 but WebSocket is unavailable (%s); the dashboard uses SSE", exc
            )

    register_auth_guards(app)

    @app.after_request
    def _cors(response: Any) -> Any:
        origin = request.headers.get("Origin", "")
        if origin and origin in settings.cors_origins:
            response.headers["Access-Control-Allow-Origin"] = origin
            response.headers["Access-Control-Allow-Credentials"] = "true"
            response.headers["Vary"] = "Origin"
            response.headers["Access-Control-Allow-Methods"] = "GET, POST, PATCH, PUT, DELETE, OPTIONS"
            response.headers["Access-Control-Allow-Headers"] = (
                "Content-Type, X-Agri-Control-Token, X-Agri-Device-Token, X-Agri-CSRF-Token"
            )
        response.headers.setdefault("X-Content-Type-Options", "nosniff")
        return response

    from werkzeug.exceptions import HTTPException

    @app.errorhandler(HTTPException)
    def _http_error(error: HTTPException) -> Any:
        return jsonify({"ok": False, "error": error.description}), error.code or 500

    @app.errorhandler(404)
    def _not_found(_error: Any) -> Any:
        return jsonify({"ok": False, "error": "not found"}), 404

    @app.errorhandler(413)
    def _too_large(_error: Any) -> Any:
        return jsonify({"ok": False, "error": "payload too large (16 MB limit)"}), 413

    @app.errorhandler(500)
    def _server_error(error: Any) -> Any:
        logging.exception("unhandled API error", exc_info=error)
        return jsonify({"ok": False, "error": "internal server error"}), 500

    workers = settings.start_workers if start_workers is None else start_workers
    if workers:
        # No sampling loop: every frame arrives on POST /api/ingest. The hub only
        # re-broadcasts the last ingested frame so SSE clients stay warm.
        hub.start()

    return app
