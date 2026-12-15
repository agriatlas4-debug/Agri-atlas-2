"""Validation for device-submitted telemetry.

The Pi may send a frame while a sensor is warming up, unplugged or miswired.
Bad values are never guessed or replaced: they become `null`, and the channel
is listed in `_meta.invalid_channels` so the dashboard can show "no data"
instead of a plausible-looking fake number.

Structural problems (bad JSON shape, bad timestamp, bad device name, bad queue
count) are rejected by the ingest endpoint before the runtime sees them.
"""
from __future__ import annotations

import datetime as dt
import math
from typing import Any

from ..config import SENSOR_CHANNELS

MAX_DEVICE_LEN = 64
MAX_META_ITEMS = 32
MAX_TEXT_LEN = 160

_TS_FORMATS = ("%Y-%m-%d %H:%M:%S", "%Y-%m-%dT%H:%M:%S", "%Y-%m-%dT%H:%M:%S.%f", "%Y-%m-%dT%H:%M:%SZ")

# Plausible physical bounds. These are deliberately generous: the job here is
# to catch NaN, sensor faults and decimal-point mistakes, not to second-guess a
# calibrated reading.
SENSOR_LIMITS: dict[str, tuple[float, float]] = {
    "airTemp": (-40.0, 70.0),
    "rh": (0.0, 100.0),
    "co2": (0.0, 10000.0),
    "o2": (0.0, 30.0),
    "nh3": (0.0, 500.0),
    "gas": (0.0, 20000.0),
    "soilTemp": (-20.0, 80.0),
    "moist": (0.0, 100.0),
    "ph": (0.0, 14.0),
    "ec": (0.0, 100.0),
    "soilO2": (0.0, 30.0),
    "n": (0.0, 10000.0),
    "p": (0.0, 10000.0),
    "k": (0.0, 10000.0),
    "airPpm": (0.0, 20000.0),
}


def parse_timestamp(value: Any) -> str | None:
    """Return `YYYY-MM-DD HH:MM:SS`, or None when the timestamp is unusable."""
    if not isinstance(value, str) or not value.strip():
        return None
    text = value.strip()
    for fmt in _TS_FORMATS:
        try:
            return dt.datetime.strptime(text, fmt).strftime("%Y-%m-%d %H:%M:%S")
        except ValueError:
            continue
    try:
        return dt.datetime.fromisoformat(text.replace("Z", "+00:00")).strftime("%Y-%m-%d %H:%M:%S")
    except ValueError:
        return None


def _finite(value: Any) -> float | None:
    if value is None or isinstance(value, bool):
        return None
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    return number if math.isfinite(number) else None


def _in_range(key: str, number: float) -> bool:
    low, high = SENSOR_LIMITS.get(key, (-1e12, 1e12))
    return low <= number <= high


def _clean_text(value: Any) -> str:
    return str(value or "").strip()[:MAX_TEXT_LEN]


def sanitize_meta(raw: Any) -> dict[str, Any]:
    """Keep only known metadata fields, with bounded values."""
    out: dict[str, Any] = {}
    if not isinstance(raw, dict):
        return out

    for key in ("missing_channels", "not_measured_channels"):
        value = raw.get(key)
        if isinstance(value, (list, tuple, set)):
            items = [_clean_text(item) for item in value]
            out[key] = [item for item in items if item][:MAX_META_ITEMS]

    for key in ("soil_probe_connected", "dht11_connected", "mq135_analog_connected"):
        value = raw.get(key)
        if isinstance(value, bool):
            out[key] = value

    for key in ("device", "last_seen"):
        value = raw.get(key)
        if isinstance(value, str) and value.strip():
            out[key] = _clean_text(value)

    return out


def normalize_readings(raw: Any) -> tuple[dict[str, Any], list[str], list[str], dict[str, Any]]:
    """Normalize one readings object.

    Returns `(readings, invalid_channels, ignored_channels, sanitized_meta)`.
    Unknown keys are dropped; unparsable or out-of-range values become None.
    """
    readings: dict[str, Any] = {key: None for key in SENSOR_CHANNELS}
    invalid: list[str] = []
    ignored: list[str] = []
    if not isinstance(raw, dict):
        return readings, invalid, ignored, {}

    for key, value in raw.items():
        if key == "_meta":
            continue
        if key not in SENSOR_CHANNELS and key not in {"airPpm", "airAlert"}:
            ignored.append(_clean_text(key))
            continue
        if key == "airAlert":
            readings[key] = _clean_text(value)
            continue

        number = _finite(value)
        if number is None or not _in_range(key, number):
            invalid.append(key)
            continue
        readings[key] = number

    meta = sanitize_meta(raw.get("_meta"))
    meta["invalid_channels"] = invalid
    if ignored:
        meta["ignored_channels"] = ignored
    return readings, invalid, ignored, meta


def validate_device(value: Any) -> str | None:
    """Return a clean device name, or None when it is invalid."""
    if value is None:
        return "pi-unknown"
    if not isinstance(value, str):
        return None
    name = value.strip()
    if not name or len(name) > MAX_DEVICE_LEN:
        return None
    return name


def validate_queue_count(value: Any) -> int | None:
    """Return a non-negative queue count, or None when it is invalid."""
    if value is None:
        return 0
    if isinstance(value, bool):
        return None
    if isinstance(value, float) and not value.is_integer():
        return None
    try:
        count = int(value)
    except (TypeError, ValueError):
        return None
    return count if count >= 0 and count < 1_000_000 else None
