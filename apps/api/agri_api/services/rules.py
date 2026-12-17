"""Crop rule profiles with the built-in control rules R1-R7 + irrigation.

The API owns every decision: it stores one rule profile per crop, validates
every profile strictly and evaluates the active crop's profile on the last
reading the Pi sent. Nothing here knows about GPIO - `pi/agent.py` applies
`on` to the relays.

Kept free of Flask and hardware imports so it can be unit-tested on any machine.
"""
from __future__ import annotations

import copy
import math
import re
from typing import Any

from .validation import (
    SENSOR_LIMITS,
    require_bool,
    require_enum,
    require_number,
    require_text,
)

ACTUATORS = ["fans", "dehum", "shade", "mist", "irrig", "drain", "rootcool", "acid", "alkali"]
CROPS = ("Potato", "Maize", "Beans", "Tomato")
BUILTIN_IDS = ("R1", "R2", "R3", "R4", "R5", "R6", "R7", "IRR")
SENSORS = ("airTemp", "rh", "soilTemp", "moist", "ph", "soilO2")
OPERATORS = ("gt", "gte", "lt", "lte")
LEVELS = ("info", "warn", "crit")

# Sensors this deployment cannot measure. Rules that depend on them stay in the
# catalogue (R5) but are never evaluated, so a missing probe can never drive an
# actuator or show up as "firing now".
UNFITTED_SENSORS = frozenset({"soilO2"})

MAX_RULES = 40
MAX_ALERT_LEN = 160
_CUSTOM_ID_RE = re.compile(r"^R(?:[89]|[1-9][0-9]{1,2})$")
_THRESHOLD_KEYS = ("1", "2", "3", "4")
_RULE_FIELDS = {
    "id",
    "builtin",
    "enabled",
    "sensor",
    "operator",
    "thresholds",
    "stages",
    "actuators",
    "level",
    "alert",
}
_RULE_REQUIRED = {"id", "builtin", "enabled", "sensor", "operator", "thresholds", "stages", "actuators", "level"}

_SENSOR_REASON = {
    "airTemp": ("air", " °C"),
    "rh": ("RH", "%"),
    "soilTemp": ("soil", " °C"),
    "moist": ("moisture", "% FC"),
    "ph": ("pH", ""),
    "soilO2": ("soil O₂", "%"),
}
_OPERATOR_SYMBOL = {"gt": ">", "gte": ">=", "lt": "<", "lte": "<="}


def _rule(
    rid: str,
    sensor: str,
    operator: str,
    thresholds: float | dict[str, float],
    stages: list[int],
    actuators: list[str],
    level: str,
    alert: str = "",
) -> dict[str, Any]:
    if isinstance(thresholds, dict):
        per_stage = {key: float(thresholds[key]) for key in _THRESHOLD_KEYS}
    else:
        per_stage = {key: float(thresholds) for key in _THRESHOLD_KEYS}
    return {
        "id": rid,
        "builtin": True,
        "enabled": True,
        "sensor": sensor,
        "operator": operator,
        "thresholds": per_stage,
        "stages": list(stages),
        "actuators": list(actuators),
        "level": level,
        "alert": alert,
    }


def _profiles() -> dict[str, list[dict[str, Any]]]:
    all_stages = [1, 2, 3, 4]
    return {
        "Potato": [
            _rule("R1", "rh", "gt", 85, all_stages, ["fans", "dehum"], "crit", "late-blight alert"),
            _rule("R2", "airTemp", "gt", 22, [3], ["shade", "mist"], "crit", "tuber-set alert"),
            _rule("R3", "rh", "gt", 65, [4], ["fans"], "warn"),
            _rule("R4", "soilTemp", "gt", 21, [3], ["rootcool", "shade"], "crit"),
            _rule("R5", "soilO2", "lt", 8, all_stages, ["drain"], "warn"),
            _rule("R6", "ph", "lt", 5.0, all_stages, ["alkali"], "crit"),
            _rule("R7", "ph", "gt", 6.8, all_stages, ["acid"], "crit"),
            _rule("IRR", "moist", "lt", {"1": 60, "2": 70, "3": 75, "4": 75}, all_stages, ["irrig"], "warn"),
        ],
        "Maize": [
            _rule("R1", "rh", "gt", 85, all_stages, ["fans", "dehum"], "crit", "maize foliar disease alert"),
            _rule(
                "R2",
                "airTemp",
                "gt",
                {"1": 32, "2": 32, "3": 30, "4": 30},
                [2, 3],
                ["shade", "mist"],
                "crit",
                "heat stress alert",
            ),
            _rule("R3", "rh", "gt", {"1": 75, "2": 75, "3": 75, "4": 70}, [3, 4], ["fans"], "warn"),
            _rule("R4", "soilTemp", "gt", {"1": 25, "2": 25, "3": 24, "4": 24}, [2, 3], ["rootcool", "shade"], "warn"),
            _rule("R5", "soilO2", "lt", 8, all_stages, ["drain"], "warn"),
            _rule("R6", "ph", "lt", 5.5, all_stages, ["alkali"], "crit", "soil acidity alert"),
            _rule("R7", "ph", "gt", 6.8, all_stages, ["acid"], "crit", "soil alkalinity alert"),
            _rule("IRR", "moist", "lt", {"1": 55, "2": 60, "3": 65, "4": 60}, all_stages, ["irrig"], "warn"),
        ],
        "Beans": [
            _rule("R1", "rh", "gt", 80, all_stages, ["fans", "dehum"], "crit", "bean rust risk alert"),
            _rule("R2", "airTemp", "gt", 30, [2, 3], ["shade", "mist"], "crit", "heat stress alert"),
            _rule("R3", "rh", "gt", 70, [3, 4], ["fans"], "warn"),
            _rule("R4", "soilTemp", "gt", 24, [2, 3], ["rootcool", "shade"], "warn"),
            _rule("R5", "soilO2", "lt", 8, all_stages, ["drain"], "warn"),
            _rule("R6", "ph", "lt", 5.5, all_stages, ["alkali"], "crit", "soil acidity alert"),
            _rule("R7", "ph", "gt", 6.8, all_stages, ["acid"], "crit", "soil alkalinity alert"),
            _rule("IRR", "moist", "lt", {"1": 55, "2": 60, "3": 65, "4": 65}, all_stages, ["irrig"], "warn"),
        ],
        "Tomato": [
            _rule("R1", "rh", "gt", 85, all_stages, ["fans", "dehum"], "crit", "late-blight alert"),
            _rule("R2", "airTemp", "gt", 30, [2, 3, 4], ["shade", "mist"], "crit", "heat stress alert"),
            _rule("R3", "rh", "gt", 75, [3, 4], ["fans"], "warn"),
            _rule("R4", "soilTemp", "gt", 24, [2, 3], ["rootcool", "shade"], "warn"),
            _rule("R5", "soilO2", "lt", 8, all_stages, ["drain"], "warn"),
            _rule("R6", "ph", "lt", 5.5, all_stages, ["alkali"], "crit", "soil acidity alert"),
            _rule("R7", "ph", "gt", 6.8, all_stages, ["acid"], "crit", "soil alkalinity alert"),
            _rule("IRR", "moist", "lt", {"1": 60, "2": 65, "3": 70, "4": 70}, all_stages, ["irrig"], "warn"),
        ],
    }


_DEFAULT_PROFILES = _profiles()


def default_rules(crop: str = "Potato") -> list[dict[str, Any]]:
    """Fresh copy of the built-in rule set for one crop."""
    return copy.deepcopy(_DEFAULT_PROFILES.get(crop, _DEFAULT_PROFILES["Potato"]))


def validate_crop(value: Any) -> str:
    return require_enum(value, "Crop", CROPS)


def validate_rules(value: Any) -> list[dict[str, Any]]:
    """Strictly validate a complete rule profile payload."""
    if not isinstance(value, list):
        raise ValueError("Rules must be a list.")
    if len(value) > MAX_RULES:
        raise ValueError(f"A profile can hold at most {MAX_RULES} rules.")
    if not value:
        raise ValueError("At least the built-in rules are required.")

    out: list[dict[str, Any]] = []
    seen: set[str] = set()
    for item in value:
        if not isinstance(item, dict):
            raise ValueError("Each rule must be an object.")
        unknown = sorted(set(item) - _RULE_FIELDS)
        if unknown:
            raise ValueError(f"Unknown rule field(s): {', '.join(unknown)}.")
        missing = sorted(_RULE_REQUIRED - set(item))
        if missing:
            raise ValueError(f"Rule is missing field(s): {', '.join(missing)}.")

        raw_id = item.get("id")
        if not isinstance(raw_id, str) or not raw_id.strip():
            raise ValueError("Rule id must be text.")
        rid = raw_id.strip()
        builtin = require_bool(item.get("builtin"), f"{rid} builtin")
        if rid in BUILTIN_IDS:
            if not builtin:
                raise ValueError(f"{rid} is a built-in rule and must keep builtin true.")
        else:
            if builtin:
                raise ValueError("Custom rules must set builtin false.")
            if not _CUSTOM_ID_RE.fullmatch(rid):
                raise ValueError("Custom rule ids must be R8 or higher (for example R8).")
        if rid in seen:
            raise ValueError(f"Duplicate rule id: {rid}.")
        seen.add(rid)

        enabled = require_bool(item.get("enabled"), f"{rid} enabled")
        sensor = require_enum(item.get("sensor"), f"{rid} sensor", SENSORS)
        operator = require_enum(item.get("operator"), f"{rid} operator", OPERATORS)
        level = require_enum(item.get("level"), f"{rid} level", LEVELS)

        raw_thresholds = item.get("thresholds")
        if not isinstance(raw_thresholds, dict):
            raise ValueError(f"{rid} thresholds must be an object.")
        unknown_thresholds = sorted(set(raw_thresholds) - set(_THRESHOLD_KEYS))
        if unknown_thresholds:
            raise ValueError(f"{rid} has unknown stage threshold(s): {', '.join(unknown_thresholds)}.")
        missing_thresholds = [key for key in _THRESHOLD_KEYS if key not in raw_thresholds]
        if missing_thresholds:
            raise ValueError(f"{rid} thresholds are missing stage(s): {', '.join(missing_thresholds)}.")
        low, high = SENSOR_LIMITS[sensor]
        thresholds = {
            key: float(
                require_number(
                    raw_thresholds[key],
                    f"{rid} stage {key} threshold",
                    minimum=low,
                    maximum=high,
                )
            )
            for key in _THRESHOLD_KEYS
        }

        raw_stages = item.get("stages")
        if not isinstance(raw_stages, list) or not raw_stages:
            raise ValueError(f"{rid} stages must be a non-empty list.")
        stages: list[int] = []
        for stage in raw_stages:
            if isinstance(stage, bool) or not isinstance(stage, int) or stage not in (1, 2, 3, 4):
                raise ValueError(f"{rid} stages must be whole numbers from 1 to 4.")
            if stage in stages:
                raise ValueError(f"{rid} has a duplicate stage: {stage}.")
            stages.append(stage)

        raw_actuators = item.get("actuators")
        if not isinstance(raw_actuators, list) or not raw_actuators:
            raise ValueError(f"{rid} actuators must be a non-empty list.")
        actuators: list[str] = []
        for actuator in raw_actuators:
            if not isinstance(actuator, str) or actuator not in ACTUATORS:
                raise ValueError(f"{rid} has an unknown actuator: {actuator}.")
            if actuator in actuators:
                raise ValueError(f"{rid} has a duplicate actuator: {actuator}.")
            actuators.append(actuator)

        alert = require_text(item.get("alert"), f"{rid} alert", MAX_ALERT_LEN, required=False)

        out.append(
            {
                "id": rid,
                "builtin": builtin,
                "enabled": enabled,
                "sensor": sensor,
                "operator": operator,
                "thresholds": thresholds,
                "stages": stages,
                "actuators": actuators,
                "level": level,
                "alert": alert,
            }
        )

    missing_builtins = [rid for rid in BUILTIN_IDS if rid not in seen]
    if missing_builtins:
        raise ValueError(f"Built-in rule(s) missing: {', '.join(missing_builtins)}.")
    return out


def blank() -> dict[str, dict[str, Any]]:
    """All actuators off, no reasons, mode auto."""
    return {key: {"on": False, "why": [], "mode": "auto"} for key in ACTUATORS}


def _numeric(value: Any) -> float | None:
    if value is None or isinstance(value, bool):
        return None
    if isinstance(value, (int, float)):
        number = float(value)
    else:
        try:
            number = float(str(value).strip())
        except (TypeError, ValueError):
            return None
    return number if math.isfinite(number) else None


def _matches(operator: str, value: float, threshold: float) -> bool:
    if operator == "gt":
        return value > threshold
    if operator == "gte":
        return value >= threshold
    if operator == "lt":
        return value < threshold
    if operator == "lte":
        return value <= threshold
    return False


def _reason(rule: dict[str, Any], threshold: float) -> str:
    sensor = str(rule.get("sensor") or "")
    label, unit = _SENSOR_REASON.get(sensor, (sensor, ""))
    symbol = _OPERATOR_SYMBOL.get(str(rule.get("operator") or ""), "")
    return f"{label} {symbol} {threshold:g}{unit} ({rule.get('id')})"


def decide(
    readings: dict[str, Any],
    stage: int,
    overrides: dict[str, str] | None = None,
    rule_configs: list[dict[str, Any]] | None = None,
) -> dict[str, dict[str, Any]]:
    """Evaluate a crop's saved rules, then apply validated manual modes and interlocks."""
    A = {k: {"on": False, "why": []} for k in ACTUATORS}
    overrides = overrides or {}
    stage = stage if stage in (1, 2, 3, 4) else 1
    configs = default_rules("Potato") if rule_configs is None else rule_configs

    def on(key: str, why: str) -> None:
        if key not in A:
            return
        A[key]["on"] = True
        A[key]["why"].append(why)

    for rule in configs:
        if not isinstance(rule, dict) or rule.get("enabled") is not True:
            continue
        sensor = rule.get("sensor")
        # No soil-oxygen probe is fitted, so soilO2 rules are never evaluated
        # and cannot fire even if a rogue value appears in a frame.
        if sensor in UNFITTED_SENSORS or sensor not in SENSORS:
            continue
        if stage not in (rule.get("stages") or []):
            continue
        thresholds = rule.get("thresholds")
        if not isinstance(thresholds, dict):
            continue
        threshold = _numeric(thresholds.get(str(stage)))
        value = _numeric(readings.get(str(sensor)))
        if threshold is None or value is None:
            continue
        if _matches(str(rule.get("operator") or ""), value, threshold):
            why = _reason(rule, threshold)
            for key in rule.get("actuators") or []:
                if isinstance(key, str):
                    on(key, why)

    for key in ACTUATORS:
        mode = overrides.get(key, "auto")
        if mode not in ("auto", "on", "off"):
            mode = "auto"
        if mode != "auto":
            A[key] = {"on": mode == "on", "why": ["Manual override: " + mode]}
        A[key]["mode"] = mode

    # Acid and alkali must never run together.
    if A["acid"]["on"] and A["alkali"]["on"]:
        A["acid"] = {
            "on": False,
            "why": ["Safety interlock: acid and alkali cannot run together"],
            "mode": A["acid"]["mode"],
        }

    return A
