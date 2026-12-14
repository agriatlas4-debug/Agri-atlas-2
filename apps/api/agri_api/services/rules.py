"""Kinigi control rules R1-R7 + irrigation, as a pure function.

The API owns every decision: it evaluates these rules on the last reading the
Pi sent and returns the actuator states on the ingest response. Nothing here
knows about GPIO - `pi/agent.py` applies `on` to the relays.

Kept free of Flask and hardware imports so it can be unit-tested on any machine.
"""
from __future__ import annotations

from typing import Any

ACTUATORS = ["fans", "dehum", "shade", "mist", "irrig", "drain", "rootcool", "acid", "alkali"]
MOIST_LOW = {1: 60, 2: 70, 3: 75, 4: 75}


def blank() -> dict[str, dict[str, Any]]:
    """All actuators off, no reasons, mode auto."""
    return {key: {"on": False, "why": [], "mode": "auto"} for key in ACTUATORS}


def decide(readings: dict[str, Any], stage: int, overrides: dict[str, str] | None = None) -> dict[str, dict[str, Any]]:
    """Compute actuator states, then apply validated manual modes and interlocks."""
    A = {k: {"on": False, "why": []} for k in ACTUATORS}
    overrides = overrides or {}
    stage = stage if stage in MOIST_LOW else 1

    def on(key: str, why: str) -> None:
        A[key]["on"] = True
        A[key]["why"].append(why)

    def g(key: str) -> float:
        value = readings.get(key)
        return value if value is not None else float("nan")

    # Soil oxygen has no sensor in this deployment, so `drain` is never driven
    # from a reading. It stays in ACTUATORS because the dashboard can override it.
    if g("rh") > 85:
        on("fans", "RH > 85% (late blight)")
        on("dehum", "RH > 85% (late blight)")
    if stage == 3 and g("airTemp") > 22:
        on("shade", "air > 22 C, tuber initiation")
        on("mist", "air > 22 C, tuber initiation")
    if stage == 4 and g("rh") > 65:
        on("fans", "RH > 65% during bulking")
    if stage == 3 and g("soilTemp") > 21:
        on("rootcool", "soil > 21 C, tuber initiation")
        on("shade", "soil > 21 C")
    if g("ph") < 5.0:
        on("alkali", "pH < 5.0")
    if g("ph") > 6.8:
        on("acid", "pH > 6.8")

    # Irrigation keys off soil moisture only. There is no soil-oxygen sensor,
    # so the previous interlock (which treated an unreadable value as unsafe)
    # would have kept `irrig` off forever; a missing moisture reading simply
    # fails the `g()` comparison and also keeps it off.
    if g("moist") < MOIST_LOW[stage]:
        on("irrig", f"moisture < {MOIST_LOW[stage]}% FC")

    for key in ACTUATORS:
        mode = overrides.get(key, "auto")
        if mode not in ("auto", "on", "off"):
            mode = "auto"
        if mode != "auto":
            A[key] = {"on": mode == "on", "why": ["Manual override: " + mode]}
        A[key]["mode"] = mode

    # Acid and alkali must never run together.
    if A["acid"]["on"] and A["alkali"]["on"]:
        A["acid"] = {"on": False, "why": ["Safety interlock: acid and alkali cannot run together"], "mode": A["acid"]["mode"]}

    return A
