"""Static hosting for the exported Next.js dashboard.

`pnpm build` writes apps/web/out; the deployment copies it to
apps/api/static_build. Flask serves those files on the same port as the API so
the Pi keeps one service, one port and no Node runtime.

Next is exported with `trailingSlash: true`, so `/monitoring` maps to
`monitoring/index.html`; both forms are served directly.
"""
from __future__ import annotations

import mimetypes
from pathlib import Path
from typing import Any

from flask import Flask, Response, jsonify, redirect, send_from_directory

from .context import get_settings

# Keep in sync with @agri/contracts PAGES.
CLEAN_URLS = {
    "overview",
    "landing",
    "monitoring",
    "controls",
    "health",
    "stock",
    "alerts",
    "analytics",
    "users",
    "settings",
}


def register_static(app: Flask) -> None:
    mimetypes.add_type("text/javascript", ".js")
    mimetypes.add_type("text/javascript", ".mjs")
    mimetypes.add_type("image/svg+xml", ".svg")
    mimetypes.add_type("application/json", ".json")

    def _base() -> Path | None:
        base = get_settings(app).static_dir
        return base if base.is_dir() else None

    def _send(root: Path, relative: str) -> Response:
        response = send_from_directory(root, relative, conditional=True)
        if relative.endswith(".html"):
            response.headers["Cache-Control"] = "no-cache"
        else:
            response.headers["Cache-Control"] = "public, max-age=31536000, immutable"
        return response

    @app.get("/")
    def index() -> Any:
        root = _base()
        if root is None:
            return _not_built()
        return _send(root, "index.html")

    @app.get("/<path:path>")
    def static_or_page(path: str) -> Any:
        root = _base()
        if path.startswith("api/"):
            return jsonify({"ok": False, "error": "not found"}), 404

        # Legacy links from the pre-Next dashboard.
        if path in {"agri-atlas.html", "index.html"}:
            return Response(status=302, headers={"Location": "/"})
        if path.endswith(".html") and path[:-5] in CLEAN_URLS:
            return Response(status=302, headers={"Location": "/" + path[:-5]})

        if root is None:
            return _not_built()

        if path.startswith("_next/"):
            target = root / path
            if target.is_file():
                return _send(root, path)
            return jsonify({"ok": False, "error": "not found"}), 404

        direct = root / path
        if direct.is_file():
            return _send(root, path)

        # Clean URL -> exported directory index (trailingSlash export).
        page = root / path / "index.html"
        if page.is_file():
            return _send(root, f"{path}/index.html")

        not_found = root / "404.html"
        if not_found.is_file():
            return _send(root, "404.html"), 404
        return jsonify({"ok": False, "error": "not found"}), 404

    def _not_built() -> Any:
        # A hosted API (Railway) has no dashboard of its own: send browsers to
        # the separately deployed one when its URL is known.
        target = get_settings(app).dashboard_url
        if target:
            return redirect(target, code=302)
        return (
            jsonify(
                {
                    "ok": False,
                    "error": (
                        "This host serves the Agri-Atlas API only; the dashboard is deployed separately. "
                        "For a local copy, run `pnpm build:web:static` and copy apps/web/out to apps/api/static_build."
                    ),
                }
            ),
            404,
        )
