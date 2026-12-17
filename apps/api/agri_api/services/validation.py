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
import re
from typing import Any, Iterable

from ..config import SENSOR_CHANNELS

MAX_DEVICE_LEN = 64
MAX_META_ITEMS = 32
MAX_TEXT_LEN = 160
MAX_EMAIL_LEN = 190
MAX_PHONE_LEN = 20
_EMAIL_RE = re.compile(r"^[^@\s]{1,128}@[^@\s]{1,190}\.[^@\s]{2,63}$")
# OpenSMS expects E.164: a leading +, no spaces, 7–15 digits total.
_PHONE_RE = re.compile(r"^\+[1-9]\d{6,14}$")
_ISO_DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
_QUERY_INT_RE = re.compile(r"^-?\d+$")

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


# ---------------------------------------------------------------------------
# General input validation (non-telemetry endpoints/records)
#
# These raise ValueError with a user-facing message. Handlers turn that into
# HTTP 400; nothing here coerces a bad value to a plausible default.
# ---------------------------------------------------------------------------


def require_text(
    value: Any,
    label: str,
    max_len: int,
    *,
    required: bool = True,
    default: str = "",
) -> str:
    if value is None:
        if required:
            raise ValueError(f"{label} is required.")
        return default
    if not isinstance(value, str):
        raise ValueError(f"{label} must be text.")
    clean = value.strip()
    if required and not clean:
        raise ValueError(f"{label} is required.")
    if len(clean) > max_len:
        raise ValueError(f"{label} must be {max_len} characters or fewer.")
    return clean or default


def require_number(
    value: Any,
    label: str,
    *,
    minimum: float | None = None,
    maximum: float | None = None,
    integer: bool = False,
) -> float | int:
    number = _finite(value)
    if number is None:
        raise ValueError(f"{label} must be a finite number.")
    if integer and not number.is_integer():
        raise ValueError(f"{label} must be a whole number.")
    if minimum is not None and number < minimum:
        raise ValueError(f"{label} must be at least {minimum:g}.")
    if maximum is not None and number > maximum:
        raise ValueError(f"{label} must be {maximum:g} or less.")
    return int(number) if integer else number


def require_enum(value: Any, label: str, allowed: Iterable[str], *, default: str | None = None) -> str:
    options = set(allowed)
    if value is None and default is not None:
        return default
    if not isinstance(value, str) or value not in options:
        raise ValueError(f"{label} must be one of: {', '.join(sorted(options))}.")
    return value


def require_bool(value: Any, label: str) -> bool:
    if not isinstance(value, bool):
        raise ValueError(f"{label} must be true or false.")
    return value


def require_email(value: Any, label: str = "Email") -> str:
    clean = require_text(value, label, MAX_EMAIL_LEN).lower()
    if not _EMAIL_RE.fullmatch(clean):
        raise ValueError(f"{label} must be a valid email address.")
    return clean


def require_phone(value: Any, label: str = "Phone number") -> str:
    """Return a normalised E.164 number, or raise a user-facing error."""
    clean = require_text(value, label, MAX_PHONE_LEN)
    if not _PHONE_RE.fullmatch(clean):
        raise ValueError(f"{label} must be in international format, e.g. +250788123456.")
    return clean


def require_iso_date(value: Any, label: str = "Date") -> str:
    if not isinstance(value, str) or not _ISO_DATE_RE.fullmatch(value.strip()):
        raise ValueError(f"{label} must use YYYY-MM-DD.")
    clean = value.strip()
    try:
        dt.date.fromisoformat(clean)
    except ValueError as exc:
        raise ValueError(f"{label} must be a valid calendar date.") from exc
    return clean


def parse_query_float(
    value: Any,
    label: str,
    *,
    minimum: float,
    maximum: float,
    default: float,
) -> float:
    if value is None:
        return default
    if isinstance(value, bool):
        raise ValueError(f"{label} must be a number.")
    try:
        number = float(str(value).strip())
    except (TypeError, ValueError) as exc:
        raise ValueError(f"{label} must be a number.") from exc
    if not math.isfinite(number) or number < minimum or number > maximum:
        raise ValueError(f"{label} must be from {minimum:g} to {maximum:g}.")
    return number


def parse_query_int(
    value: Any,
    label: str,
    *,
    minimum: int,
    maximum: int,
    default: int,
) -> int:
    if value is None:
        return default
    if isinstance(value, bool):
        raise ValueError(f"{label} must be a whole number.")
    raw = str(value).strip()
    if not _QUERY_INT_RE.fullmatch(raw):
        raise ValueError(f"{label} must be a whole number.")
    number = int(raw)
    if number < minimum or number > maximum:
        raise ValueError(f"{label} must be from {minimum} to {maximum}.")
    return number


def validate_confidence(value: Any) -> float | None:
    """Classifier confidence: absent is allowed, present must be 0..1."""
    if value is None or value == "":
        return None
    return float(require_number(value, "Confidence", minimum=0, maximum=1))


def validate_probs(value: Any) -> dict[str, float]:
    """Class probabilities: a bounded dict of finite 0..1 values."""
    if value is None:
        return {}
    if not isinstance(value, dict):
        raise ValueError("Probs must be an object.")
    if len(value) > 32:
        raise ValueError("Probs has too many classes.")
    out: dict[str, float] = {}
    for key, item in value.items():
        label = require_text(key, "Prob class", 120)
        out[label] = float(require_number(item, f"Prob for {label}", minimum=0, maximum=1))
    return out
