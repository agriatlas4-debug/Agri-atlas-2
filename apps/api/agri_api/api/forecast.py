"""1 h / 3 h forecast, early warnings and sensor-fault detection."""
from __future__ import annotations

from typing import Any

from flask import Blueprint, jsonify

from ..context import get_runtime

bp = Blueprint("forecast", __name__, url_prefix="/api")


@bp.get("/forecast")
def forecast() -> Any:
    runtime = get_runtime()
    try:
        history = runtime.forecast_history()
        if len(history) < 13:
            return (
                jsonify(
                    {
                        "ok": False,
                        "error": (
                            f"Not enough real sensor history yet: {len(history)} of 13 required samples. "
                            "Waiting for airTemp, rh, co2, soilTemp and moisture to report."
                        ),
                    }
                ),
                503,
            )
        return jsonify(runtime.models.forecaster().run(history))
    except Exception as exc:  # noqa: BLE001 - reported to the dashboard
        print(f"[forecast] {exc}")
        return jsonify({"ok": False, "error": f"Forecast unavailable: {exc}"}), 503
