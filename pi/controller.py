"""
GPIO relay driver for the Agri-Atlas Pi.

The control rules live in the backend (`apps/api/agri_api/services/rules.py`);
this module only matches the relay board to the states the backend returned on
`POST /api/ingest`. `AGRI_SIMULATE=1` keeps the logic testable without hardware.

Edit RELAY_PINS to match your wiring (BCM numbering). Relay boards are often
active-low, which is what `active_high=False` expresses.
"""
import os

ACTUATORS = ["fans", "dehum", "shade", "mist", "irrig", "drain", "rootcool", "acid", "alkali"]
RELAY_PINS = {"fans": 5, "dehum": 6, "shade": 13, "mist": 19, "irrig": 26, "drain": 16, "rootcool": 20, "acid": 21, "alkali": 12}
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
    except Exception as e:  # noqa: BLE001 - a missing GPIO must not stop the agent
        print(f"[controller] relays unavailable ({e}); running without hardware control")
    return _relays


def apply_states(states):
    """Drive every relay to the state the backend returned.

    `states` is `{actuator: {"on": bool, ...}}`, exactly the `commands.actuators`
    object from the ingest response. Unknown keys are ignored.
    """
    relays = _init()
    applied = {}
    for key, device in relays.items():
        state = states.get(key) or {}
        on = bool(state.get("on"))
        device.on() if on else device.off()
        applied[key] = on
    return applied


def all_off():
    """Fail-safe: drop every relay when the backend has been unreachable."""
    return apply_states({key: {"on": False} for key in ACTUATORS})
