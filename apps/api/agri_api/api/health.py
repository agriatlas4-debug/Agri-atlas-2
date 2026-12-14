"""Service health for operators and the dashboard footer."""
from __future__ import annotations

from typing import Any

from flask import Blueprint, jsonify

from ..context import get_runtime

bp = Blueprint("health", __name__, url_prefix="/api")


@bp.get("/health")
def health() -> Any:
    return jsonify(get_runtime().health_payload())
