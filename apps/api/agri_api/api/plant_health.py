"""Fused plant-health view: the leaf classifier and the sensor forecaster.

GET /api/plant-health answers with both halves even when one is missing, so the
dashboard can show a partial picture instead of an error:

- ``vision``  the newest photo classification the Pi posted, and
- ``risk``    late-blight risk from the 1 h / 3 h humidity and temperature
              forecast, worst horizon summarised in ``risk.level``.

The fusion itself lives in ``services.disease`` (pure, unit-tested); this
module only gathers inputs and shapes the response.
"""
from __future__ import annotations

from typing import Any

from flask import Blueprint, jsonify

from ..context import get_runtime
from ..services.disease import combine

bp = Blueprint("plant_health", __name__, url_prefix="/api")


@bp.get("/plant-health")
def plant_health() -> Any:
    runtime = get_runtime()
    forecast: dict[str, Any] | None = None
    forecast_error: str | None = None
    try:
        history = runtime.forecast_history()
        if len(history) < 13:
            forecast_error = (
                f"Not enough real sensor history yet: {len(history)} of 13 required samples."
            )
        else:
            result = runtime.models.forecaster().run(history)
            if result.get("ok"):
                forecast = result
            else:
                forecast_error = str(result.get("error") or "forecast unavailable")
    except Exception as exc:  # noqa: BLE001 - reported to the dashboard
        print(f"[plant-health] {exc}")
        forecast_error = f"Forecast unavailable: {exc}"

    vision = runtime.latest_vision()

    if forecast is None and not vision:
        return (
            jsonify(
                {
                    "ok": False,
                    "error": "No plant-health inputs yet: "
                    + (forecast_error or "no leaf photo received from the board"),
                    "forecast": {"available": False, "error": forecast_error},
                    "vision": None,
                }
            ),
            503,
        )

    fused = combine(vision, forecast)
    return jsonify(
        {
            "ok": True,
            "stage": (forecast or {}).get("stage"),
            "forecast": {
                "available": forecast is not None,
                "error": forecast_error,
                "warnings": (forecast or {}).get("warnings", []),
                "sensor_faults": (forecast or {}).get("sensor_faults", []),
                "method": (forecast or {}).get("method", "model" if forecast is not None else None),
                "limited_history": bool((forecast or {}).get("limited_history", False)),
            },
            "vision": None
            if not vision
            else {
                "available": True,
                "label": vision.get("label"),
                "top": fused["classification"].get("top"),
                "confidence": vision.get("confidence"),
                "condition": fused["classification"].get("condition"),
                "low_confidence": bool(fused["classification"].get("low_confidence")),
                "t": vision.get("t"),
                "detected": fused["detected"],
                "has_frame": bool(vision.get("has_frame")),
            },
            **fused,
        }
    )
