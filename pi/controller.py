"""
Kinigi control rules on the Pi (same rules as the dashboard, R1-R7 + irrigation).
Drives relays with gpiozero when available; otherwise just reports states.
Edit RELAY_PINS to match your wiring (BCM numbering). Relay boards are often active-low.
"""
import math
import os

ACTUATORS = ["fans", "dehum", "shade", "mist", "irrig", "drain", "rootcool", "acid", "alkali"]
RELAY_PINS = {"fans": 5, "dehum": 6, "shade": 13, "mist": 19, "irrig": 26, "drain": 16, "rootcool": 20, "acid": 21, "alkali": 12}
MOIST_LOW = {1: 60, 2: 70, 3: 75, 4: 75}
_relays = None


def _init():
    global _relays
    if _relays is not None:
        return _relays
    _relays = {}
    if os.environ.get("AGRI_SIMULATE", "0") == "1":
        return _relays
    try:
        from gpiozero import OutputDevice
        _relays = {k: OutputDevice(p, active_high=False, initial_value=False) for k, p in RELAY_PINS.items()}
    except Exception as e:
        print(f"[controller] relays unavailable ({e}); running without hardware control")
    return _relays


def decide(r, stage, overrides=None):
    """Compute actuator states, then apply validated manual modes and interlocks."""
    A = {k: {"on": False, "why": []} for k in ACTUATORS}
    overrides = overrides or {}

    def on(key, why):
        A[key]["on"] = True
        A[key]["why"].append(why)

    g = lambda k: r.get(k) if r.get(k) is not None else float("nan")
    if g("rh") > 85: on("fans", "RH > 85% (late blight)"); on("dehum", "RH > 85% (late blight)")
    if stage == 3 and g("airTemp") > 22: on("shade", "air > 22 °C, tuber initiation"); on("mist", "air > 22 °C, tuber initiation")
    if stage == 4 and g("rh") > 65: on("fans", "RH > 65% during bulking")
    if stage == 3 and g("soilTemp") > 21: on("rootcool", "soil > 21 °C, tuber initiation"); on("shade", "soil > 21 °C")
    if g("soilO2") < 8: on("drain", "soil O2 < 8%")
    if g("ph") < 5.0: on("alkali", "pH < 5.0")
    if g("ph") > 6.8: on("acid", "pH > 6.8")
    soil_o2 = r.get("soilO2")
    try:
        soil_o2 = float(soil_o2)
        soil_o2_safe = math.isfinite(soil_o2) and soil_o2 >= 8
    except (TypeError, ValueError):
        soil_o2 = float("nan")
        soil_o2_safe = False
    if g("moist") < MOIST_LOW[stage] and soil_o2_safe: on("irrig", f"moisture < {MOIST_LOW[stage]}% FC")

    for key in ACTUATORS:
        mode = overrides.get(key, "auto")
        if mode not in ("auto", "on", "off"):
            mode = "auto"
        if mode != "auto":
            A[key] = {"on": mode == "on", "why": ["Manual override: " + mode]}
        A[key]["mode"] = mode

    # Hard safety interlocks cannot be bypassed by a dashboard override.
    if not soil_o2_safe and A["irrig"]["on"]:
        reason = "soil O₂ < 8%" if math.isfinite(soil_o2) else "soil O₂ reading unavailable"
        A["irrig"] = {"on": False, "why": ["Safety interlock: " + reason], "mode": A["irrig"]["mode"]}
    if A["acid"]["on"] and A["alkali"]["on"]:
        A["acid"] = {"on": False, "why": ["Safety interlock: acid and alkali cannot run together"], "mode": A["acid"]["mode"]}

    return A


def apply(readings, stage, overrides=None):
    A = decide(readings, stage, overrides)
    for k, dev in _init().items():
        dev.on() if A[k]["on"] else dev.off()
    return A
