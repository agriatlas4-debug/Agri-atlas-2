from __future__ import annotations

import copy
import datetime as dt

import pytest

from agri_api.services import rules as rule_engine

FIELDS = {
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


def _profile(client) -> list[dict]:
    response = client.get("/api/rules")
    assert response.status_code == 200
    return copy.deepcopy(response.get_json()["rules"])


def _replace(rules: list[dict], rule_id: str, **changes) -> list[dict]:
    out = copy.deepcopy(rules)
    for rule in out:
        if rule["id"] == rule_id:
            rule.update(changes)
            return out
    raise AssertionError(f"rule {rule_id} not found")


def _custom(rule_id: str = "R8", **changes) -> dict:
    rule = {
        "id": rule_id,
        "builtin": False,
        "enabled": True,
        "sensor": "airTemp",
        "operator": "gt",
        "thresholds": {"1": 30, "2": 30, "3": 30, "4": 30},
        "stages": [1, 2, 3, 4],
        "actuators": ["shade", "mist"],
        "level": "warn",
        "alert": "heat stress alert",
    }
    rule.update(changes)
    return rule


def _signup_viewer(client, app, username="viewer.rules", email="viewer.rules@example.rw"):
    created = client.post("/api/auth/invites", json={"email": email, "role": "Viewer"})
    assert created.status_code == 201
    code = created.get_json()["code"]
    viewer = app.test_client()
    viewer.environ_base["HTTP_ORIGIN"] = "http://localhost:3000"
    registered = viewer.post(
        "/api/auth/register",
        json={
            "firstName": "View",
            "lastName": "Only",
            "username": username,
            "email": email,
            "password": "a-long-test-password-2026",
            "inviteCode": code,
        },
    )
    assert registered.status_code == 201
    viewer.csrf_token = registered.get_json()["csrfToken"]
    return viewer


def test_rules_defaults_are_returned_for_the_active_crop(client):
    response = client.get("/api/rules")
    assert response.status_code == 200
    payload = response.get_json()
    assert payload["ok"] is True
    assert payload["crop"] == "Potato"
    assert payload["crops"] == ["Potato", "Maize", "Beans", "Tomato"]
    assert payload["is_default"] is True
    assert payload["updated_at"] is None
    assert [rule["id"] for rule in payload["rules"]] == [
        "R1",
        "R2",
        "R3",
        "R4",
        "R5",
        "R6",
        "R7",
        "IRR",
    ]
    for rule in payload["rules"]:
        assert set(rule) == FIELDS
        assert rule["builtin"] is True
        assert set(rule["thresholds"]) == {"1", "2", "3", "4"}
    assert set(payload["actuators"]) == set(rule_engine.ACTUATORS)
    r5 = next(rule for rule in payload["rules"] if rule["id"] == "R5")
    assert r5["sensor"] == "soilO2"


def test_saved_rules_are_persisted_and_drive_ingest(client, store, ingest, runtime):
    runtime.planting_date = dt.date.today()  # stage 1
    original = _profile(client)
    changed = _replace(original, "R1", thresholds={"1": 95, "2": 95, "3": 95, "4": 95})
    saved = client.put("/api/rules", json={"rules": changed})
    assert saved.status_code == 200
    body = saved.get_json()
    assert body["is_default"] is False
    assert body["updated_at"]
    assert body["rules"][0]["thresholds"]["1"] == 95
    assert store.rule_profile("Potato")["is_default"] is False

    low = ingest(readings={"rh": 92.0}).get_json()["commands"]["actuators"]
    assert low["fans"]["on"] is False
    assert low["dehum"]["on"] is False

    high = ingest(readings={"rh": 97.0}).get_json()["commands"]["actuators"]
    assert high["fans"]["on"] is True
    assert high["dehum"]["on"] is True
    assert "(R1)" in high["fans"]["why"][0]
    assert "RH > 95%" in high["fans"]["why"][0]

    # A later rule change re-evaluates the last frame immediately.
    tighter = _replace(changed, "R1", thresholds={"1": 99, "2": 99, "3": 99, "4": 99})
    after = client.put("/api/rules", json={"rules": tighter})
    assert after.status_code == 200
    assert after.get_json()["actuators"]["dehum"]["on"] is False


def test_custom_rule_can_be_added_and_deleted_but_builtins_stay(client, ingest, runtime):
    runtime.planting_date = dt.date.today()
    base = _profile(client)
    with_custom = base + [_custom()]
    saved = client.put("/api/rules", json={"rules": with_custom})
    assert saved.status_code == 200
    assert saved.get_json()["rules"][-1]["id"] == "R8"

    fired = ingest(readings={"airTemp": 35.0}).get_json()["commands"]["actuators"]
    assert fired["shade"]["on"] is True
    assert fired["mist"]["on"] is True
    assert "(R8)" in fired["shade"]["why"][0]

    # R8 is deletable; deleting a built-in is rejected.
    removed = client.put("/api/rules", json={"rules": base})
    assert removed.status_code == 200
    assert [rule["id"] for rule in removed.get_json()["rules"]] == [r["id"] for r in base]

    missing_builtin = [rule for rule in base if rule["id"] != "R1"]
    rejected = client.put("/api/rules", json={"rules": missing_builtin})
    assert rejected.status_code == 400
    assert rejected.get_json()["ok"] is False


def test_crop_profiles_are_independent_and_switch_the_running_engine(client, store, ingest, runtime):
    runtime.planting_date = dt.date.today()  # stage 1
    potato = _profile(client)
    edited_potato = _replace(potato, "R1", thresholds={"1": 90, "2": 90, "3": 90, "4": 90})
    assert client.put("/api/rules", json={"rules": edited_potato}).status_code == 200

    maize_response = client.post("/api/rules/crop", json={"crop": "Maize"})
    assert maize_response.status_code == 200
    maize = maize_response.get_json()
    assert maize["crop"] == "Maize"
    assert maize["is_default"] is True
    assert maize["rules"][1]["thresholds"]["1"] == 32
    assert store.active_rule_crop() == "Maize"

    # Maize stage-1 moisture floor is 55%; Potato's is 60%.
    dry_enough_for_maize = ingest(readings={"moist": 58.0}).get_json()["commands"]["actuators"]
    assert dry_enough_for_maize["irrig"]["on"] is False

    back = client.post("/api/rules/crop", json={"crop": "Potato"})
    assert back.status_code == 200
    assert back.get_json()["is_default"] is False
    assert back.get_json()["rules"][0]["thresholds"]["1"] == 90

    too_dry_for_potato = ingest(readings={"moist": 58.0}).get_json()["commands"]["actuators"]
    assert too_dry_for_potato["irrig"]["on"] is True
    assert "(IRR)" in too_dry_for_potato["irrig"]["why"][0]


def test_reset_restores_only_the_active_crop_defaults(client, store):
    base = _profile(client)
    custom = base + [_custom()]
    assert client.put("/api/rules", json={"rules": custom}).status_code == 200
    assert client.post("/api/rules/crop", json={"crop": "Beans"}).status_code == 200
    assert client.put("/api/rules", json={"rules": base + [_custom("R9", actuators=["fans"])]}).status_code == 200
    assert client.post("/api/rules/crop", json={"crop": "Potato"}).status_code == 200

    reset = client.post("/api/rules/reset")
    assert reset.status_code == 200
    payload = reset.get_json()
    assert payload["crop"] == "Potato"
    assert payload["is_default"] is True
    assert payload["updated_at"] is None
    assert "R8" not in [rule["id"] for rule in payload["rules"]]
    assert store.rule_profile("Potato")["rules"][0]["thresholds"]["1"] == 85
    # The other crop's saved edits survive a reset of this crop.
    beans = store.rule_profile("Beans")
    assert beans["is_default"] is False
    assert beans["rules"][-1]["id"] == "R9"


def test_reset_farm_data_clears_crop_rules_and_crop_choice(client, store):
    assert client.post("/api/rules/crop", json={"crop": "Tomato"}).status_code == 200
    assert client.put("/api/rules", json={"rules": _profile(client) + [_custom()]}).status_code == 200

    assert client.post("/api/reset").get_json()["ok"] is True
    overview = client.get("/api/rules").get_json()
    assert overview["crop"] == "Potato"
    assert overview["is_default"] is True
    assert store.rule_profile("Tomato")["is_default"] is True


def test_no_soil_oxygen_probe_means_r5_never_fires(client, ingest, runtime):
    runtime.planting_date = dt.date.today()
    states = rule_engine.decide({"soilO2": 1.0}, 1)
    assert states["drain"]["on"] is False

    actuators = ingest(readings={"soilO2": 1.0}).get_json()["commands"]["actuators"]
    assert actuators["drain"]["on"] is False
    # Even an edited soilO2 rule stays dormant while no probe is fitted.
    edited = _replace(_profile(client), "R5", enabled=True, stages=[1, 2, 3, 4])
    assert client.put("/api/rules", json={"rules": edited}).status_code == 200
    assert ingest(readings={"soilO2": 1.0}).get_json()["commands"]["actuators"]["drain"]["on"] is False


def test_manual_override_and_acid_alkali_interlock_survive_custom_rules(client, ingest, runtime):
    runtime.planting_date = dt.date.today()
    base = _profile(client)
    locked = base + [_custom("R8", actuators=["acid", "alkali"])]
    assert client.put("/api/rules", json={"rules": locked}).status_code == 200
    states = ingest(readings={"airTemp": 35.0}).get_json()["commands"]["actuators"]
    assert states["alkali"]["on"] is True
    assert states["acid"]["on"] is False
    assert "Safety interlock" in states["acid"]["why"][0]

    override = client.post("/api/actuators", json={"actuator": "fans", "mode": "on"})
    assert override.status_code == 200
    states = ingest(readings={"airTemp": 35.0}).get_json()["commands"]["actuators"]
    assert states["fans"]["on"] is True
    assert states["fans"]["mode"] == "on"
    assert states["fans"]["why"] == ["Manual override: on"]


def test_saved_rule_validation_rejects_bad_input(client):
    base = _profile(client)
    too_many = base + [_custom(f"R{number}") for number in range(8, 41)]

    invalid_payloads: list[object] = [
        [],
        {"rules": base, "extra": 1},
        {},
        {"rules": []},
        {"rules": "R1"},
        {"rules": [*base, "R8"]},
        {"rules": [rule for rule in base if rule["id"] != "R1"]},
        {"rules": base + [base[0]]},
        {"rules": too_many},
        {"rules": _replace(base, "R1", evil=True)},
        {"rules": _replace(base, "R1", sensor="laser")},
        {"rules": _replace(base, "R1", operator="eq")},
        {"rules": _replace(base, "R1", level="good")},
        {"rules": _replace(base, "R1", enabled="true")},
        {"rules": _replace(base, "R1", builtin=False)},
        {"rules": _replace(base, "R1", id="X1")},
        {"rules": base + [_custom("R8", builtin=True)]},
        {"rules": base + [_custom("R08")]},
        {"rules": base + [_custom("R1000")]},
        {"rules": base + [_custom("IRR")]},
        {"rules": _replace(base, "R1", thresholds={"1": 85})},
        {"rules": _replace(base, "R1", thresholds={"1": 85, "2": 85, "3": 85, "4": 85, "5": 85})},
        {"rules": _replace(base, "R1", thresholds={"1": 101, "2": 85, "3": 85, "4": 85})},
        {"rules": _replace(base, "R1", thresholds={"1": -1, "2": 85, "3": 85, "4": 85})},
        {"rules": _replace(base, "R1", thresholds={"1": "high", "2": 85, "3": 85, "4": 85})},
        {"rules": _replace(base, "R1", thresholds={"1": True, "2": 85, "3": 85, "4": 85})},
        {"rules": _replace(base, "R1", thresholds={"1": float("nan"), "2": 85, "3": 85, "4": 85})},
        {"rules": _replace(base, "R1", thresholds=[])},
        {"rules": _replace(base, "R1", stages=[])},
        {"rules": _replace(base, "R1", stages=[1, 1])},
        {"rules": _replace(base, "R1", stages=[5])},
        {"rules": _replace(base, "R1", stages=["1"])},
        {"rules": _replace(base, "R1", stages=[True])},
        {"rules": _replace(base, "R1", actuators=[])},
        {"rules": _replace(base, "R1", actuators=["laser"])},
        {"rules": _replace(base, "R1", actuators=["fans", "fans"])},
        {"rules": _replace(base, "R1", alert="x" * 161)},
        {"rules": _replace(base, "R1", alert={"text": "hi"})},
    ]
    for payload in invalid_payloads:
        response = client.put("/api/rules", json=payload)
        assert response.status_code == 400, payload
        assert response.get_json()["ok"] is False
    # None of the rejected saves replaced the saved profile.
    refreshed = client.get("/api/rules").get_json()
    assert refreshed["is_default"] is True


def test_crop_switch_and_reset_reject_bad_payloads(client):
    for payload in (
        None,
        [],
        {},
        {"crop": "Rice"},
        {"crop": 1},
        {"crop": "Maize", "extra": True},
    ):
        response = client.post("/api/rules/crop", json=payload)
        assert response.status_code == 400, payload
        assert response.get_json()["ok"] is False
    assert client.post("/api/rules/reset", json={"crop": "Maize"}).status_code == 400
    assert client.post("/api/rules/reset", json=[]).status_code == 400


def test_rules_routes_require_a_session_and_block_viewers(client, app, anon_client):
    assert anon_client.get("/api/rules").status_code == 401
    assert client.put("/api/rules", json={"rules": _profile(client)}, headers={"X-Agri-CSRF-Token": ""}).status_code == 403

    viewer = _signup_viewer(client, app)
    assert viewer.get("/api/rules").status_code == 200
    base = _profile(viewer)
    assert viewer.put("/api/rules", json={"rules": base}).status_code == 403
    assert viewer.post("/api/rules/crop", json={"crop": "Maize"}).status_code == 403
    assert viewer.post("/api/rules/reset").status_code == 403
