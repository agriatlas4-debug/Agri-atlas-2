"""Decision-level fusion of the two models: leaf photos + sensor forecasts.

The vision model says what is on the leaf *now*; the forecaster says what the
microclimate will do over the next 1-3 h. Late blight (Phytophthora infestans)
needs humid, mild conditions, so the two answers combine into one risk view
even though the models were trained separately and never see each other's data.

The risk here is a transparent heuristic (RH >= 90 % and 10-22 C), not the
validated Smith-period / BLITECAST model. It exists to drive the fused
endpoint; `services.rules` keeps owning the actuator decisions, so nothing in
this module turns a relay on or off.
"""
from __future__ import annotations

import math
from typing import Any

# Phytophthora infestans: leaf wetness (RH >= 90 %) plus mild air.
# 15-22 C is the infection optimum; below 10 C or above 25 C it slows sharply.
RH_WET = 90.0
RH_BORDERLINE = 85.0
T_MIN = 10.0
T_MAX = 25.0
T_OPT = (15.0, 22.0)

RANK = {"unknown": -1, "low": 0, "moderate": 1, "high": 2}
HORIZONS = ("1h", "3h")
DISEASE_LABELS = {"early_blight", "late_blight"}
STRESS_LABELS = {"early_stress", "advanced_stress"}
CONFIDENCE_THRESHOLD = 0.6
_LABEL_WORDS = {
    "healthy": "healthy leaf",
    "early_blight": "early blight",
    "late_blight": "late blight",
    "early_stress": "early water stress",
    "advanced_stress": "advanced water stress",
}


def _num(value: Any) -> float | None:
    """Coerce a forecast value to float, treating NaN and blanks as missing."""
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    return None if math.isnan(number) else number


def late_blight_risk(rh: Any, air_temp: Any) -> dict[str, Any]:
    """Late-blight level for one humidity/temperature pair."""
    rh, air_temp = _num(rh), _num(air_temp)
    if rh is None or air_temp is None:
        return {"level": "unknown", "score": None, "rh": rh, "airTemp": air_temp,
                "reason": "forecast value missing"}

    in_range = T_MIN <= air_temp <= T_MAX
    optimal = T_OPT[0] <= air_temp <= T_OPT[1]
    wet = rh >= RH_WET
    if wet and optimal:
        level = "high"
    elif in_range and (wet or rh >= RH_BORDERLINE):
        level = "moderate"
    else:
        level = "low"

    if level == "high":
        reason = f"RH {rh:.0f}% with {air_temp:.1f} C: conditions favour late blight"
    elif level == "moderate":
        reason = f"RH {rh:.0f}% with {air_temp:.1f} C: borderline for late blight"
    else:
        reason = f"RH {rh:.0f}% with {air_temp:.1f} C: conditions do not favour late blight"
    return {"level": level, "score": RANK[level], "rh": round(rh, 1),
            "airTemp": round(air_temp, 1), "reason": reason}


def _classification(vision: dict[str, Any] | None) -> dict[str, Any]:
    """Normalise a stored vision record into a label + confidence verdict."""
    if not vision:
        return {"label": None, "top": None, "confidence": None, "low_confidence": False, "condition": "unknown"}
    label = str(vision.get("label") or "").strip()
    top = str(vision.get("top") or label).strip()
    confidence = _num(vision.get("confidence"))
    if confidence is not None:
        confidence = max(0.0, min(1.0, confidence))
    low_confidence = confidence is not None and confidence < CONFIDENCE_THRESHOLD
    if not label or label == "uncertain" or low_confidence:
        condition = "uncertain"
    else:
        condition = label
    return {
        "label": label or None,
        "top": top or None,
        "confidence": confidence,
        "low_confidence": low_confidence,
        "condition": condition,
    }


def _advice(classification: dict[str, Any], level: str, has_forecast: bool, has_vision: bool) -> str:
    condition = str(classification.get("condition") or "unknown")
    top = str(classification.get("top") or "")

    if not has_vision:
        return (f"No leaf photo yet, so this is the forecast risk only ({level}): request a "
                "photo check to confirm what is actually on the plants.")

    if condition == "uncertain" or classification.get("low_confidence"):
        top_word = _LABEL_WORDS.get(top, "a leaf problem")
        base = (
            f"Possible {top_word} pattern, but the photo confidence is low: "
            "take a closer, well-lit photo of one leaf and confirm in the field."
            if top in DISEASE_LABELS or top in STRESS_LABELS
            else "Low-confidence leaf classification: take a closer, well-lit photo of one leaf."
        )
        if level == "high":
            return base + " Keep humidity down meanwhile: vent and dehumidify early and check the lower leaves."
        if not has_forecast:
            return base + " No forecast is available yet, so disease risk is unknown."
        return base

    if condition == "late_blight":
        if not has_forecast:
            return ("Late blight is visible: remove affected leaves now and start a protectant. "
                    "No forecast is available yet, so keep checking the plants with photos.")
        if level == "high":
            return ("Late blight is visible and the next hours stay favourable: remove affected "
                    "leaves now, start a protectant and keep fans and the dehumidifier running.")
        if level == "moderate":
            return ("Late blight is visible and conditions remain borderline: remove affected leaves, "
                    "start a protectant, keep fans running and re-check neighbouring plants.")
        return ("Late blight is visible but conditions are drying out: remove affected leaves, "
                "keep fans running and re-check neighbouring plants.")

    if condition == "early_blight":
        base = ("Early blight is visible: remove affected lower leaves, avoid overhead watering "
                "and consider a protectant fungicide. Confirm in the field.")
        if level == "high":
            return (base + " The forecast also favours late blight, so vent and dehumidify early "
                    "and inspect neighbouring plants.")
        if not has_forecast:
            return base + " No forecast is available yet, so late-blight risk is unknown."
        return base

    if condition == "healthy":
        if level == "high":
            return ("No disease seen yet, but high humidity over the next hours favours late blight: "
                    "vent and dehumidify early, and check the lower leaves in the morning.")
        if not has_forecast:
            return ("No disease seen in the photo. No forecast is available yet, so late-blight risk "
                    "is unknown until the sensor history is long enough.")
        return ("No disease seen and conditions do not favour late blight: keep the routine check "
                "and re-photograph after any wet spell.")

    if condition == "early_stress":
        return ("Early water stress is visible: check the root zone and raise moisture toward the "
                "stage range, then recheck the canopy.")
    if condition == "advanced_stress":
        return ("Advanced water stress is visible: irrigate now and recheck; if plants do not "
                "recover, check for disease.")

    return ("Leaf photo received, but the classifier label is not recognised: take a closer, "
            "well-lit photo of one leaf.")


def combine(vision: dict[str, Any] | None, forecast: dict[str, Any] | None) -> dict[str, Any]:
    """Merge a stored vision record and a ``Forecaster.run()`` result.

    Either argument may be ``None``; the other half still comes back. The
    camera never changes the climate risk number and the forecast never changes
    the detection flag - they are reported side by side and summarised in
    ``advice``.
    """
    horizons: dict[str, dict[str, Any]] = {}
    source = (forecast or {}).get("forecast") if (forecast or {}).get("ok") else None
    if isinstance(source, dict):
        for horizon in HORIZONS:
            rh = (source.get("rh") or {}).get(horizon)
            air_temp = (source.get("airTemp") or {}).get(horizon)
            horizons[horizon] = late_blight_risk(rh, air_temp)

    worst_level, worst_horizon = "unknown", None
    for horizon, item in horizons.items():
        if RANK[item["level"]] > RANK[worst_level]:
            worst_level, worst_horizon = item["level"], horizon

    classification = _classification(vision)
    condition = str(classification["condition"])
    detected = condition in DISEASE_LABELS
    possible_disease = condition == "uncertain" and str(classification.get("top") or "") in DISEASE_LABELS
    return {
        "risk": {"level": worst_level, "horizon": worst_horizon, "horizons": horizons},
        "classification": classification,
        "detected": detected,
        "possible_disease": possible_disease,
        "advice": _advice(classification, worst_level, bool(horizons), bool(vision)),
    }
