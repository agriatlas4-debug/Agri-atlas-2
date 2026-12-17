import datetime as dt

import pytest

from agri_api.services.disease import combine, late_blight_risk

SETTING = {"airTemp": 20.0, "rh": 62.0, "co2": 700.0, "soilTemp": 17.0, "moist": 55.0}


def frames(count, *, start="2026-12-12 08:00:00"):
    base = dt.datetime.strptime(start, "%Y-%m-%d %H:%M:%S")
    return [(base + dt.timedelta(minutes=5 * i)).strftime("%Y-%m-%d %H:%M:%S") for i in range(count)]


def post_vision(client, label="late_blight", confidence=0.97):
    return client.post(
        "/api/vision/result",
        json={"label": label, "confidence": confidence},
        headers={"X-Agri-Device-Token": "test-ingest"},
    )


class FakeForecaster:
    """Stands in for the LightGBM bundle, returning a fixed climate forecast."""

    def __init__(self, rh, air_temp):
        self.rh = rh
        self.air_temp = air_temp

    def run(self, history):
        return {
            "ok": True,
            "stage": 4,
            "forecast": {
                "rh": {"now": 70.0, "1h": self.rh, "3h": self.rh},
                "airTemp": {"now": 18.0, "1h": self.air_temp, "3h": self.air_temp},
            },
            "warnings": [],
            "sensor_faults": [],
        }


# ------------------------------------------------------------------ pure logic


@pytest.mark.parametrize(
    "rh, air_temp, level",
    [
        (92.0, 18.0, "high"),
        (87.0, 18.0, "moderate"),
        (70.0, 18.0, "low"),
        (70.0, 30.0, "low"),
        (92.0, 30.0, "low"),  # wet but too hot for late blight
        (None, 18.0, "unknown"),
        (92.0, None, "unknown"),
    ],
)
def test_late_blight_risk_levels(rh, air_temp, level):
    assert late_blight_risk(rh, air_temp)["level"] == level


def test_combine_keeps_camera_and_climate_separate():
    fused = combine({"label": "late_blight", "confidence": 0.9}, None)
    assert fused["detected"] is True
    assert fused["risk"]["level"] == "unknown"  # no forecast, no climate claim
    assert "visible" in fused["advice"]


def test_combine_early_blight_has_its_own_advice():
    fused = combine({"label": "early_blight", "confidence": 0.9}, None)
    assert fused["classification"]["condition"] == "early_blight"
    assert fused["detected"] is True
    assert "Early blight is visible" in fused["advice"]
    assert "Late blight is visible" not in fused["advice"]


def test_combine_low_confidence_disease_is_possible_not_confirmed():
    fused = combine({"label": "uncertain", "top": "late_blight", "confidence": 0.45}, None)
    assert fused["classification"]["condition"] == "uncertain"
    assert fused["classification"]["low_confidence"] is True
    assert fused["detected"] is False
    assert fused["possible_disease"] is True
    assert "Possible late blight" in fused["advice"]
    assert "well-lit" in fused["advice"]


@pytest.mark.parametrize(
    "label,text",
    [
        ("early_stress", "Early water stress is visible"),
        ("advanced_stress", "irrigate now"),
    ],
)
def test_combine_stress_labels_have_stress_advice(label, text):
    fused = combine({"label": label, "confidence": 0.8}, None)
    assert fused["classification"]["condition"] == label
    assert fused["detected"] is False
    assert text in fused["advice"]


def test_combine_uses_worst_horizon():
    forecast = {
        "ok": True,
        "forecast": {
            "rh": {"1h": 70.0, "3h": 92.0},
            "airTemp": {"1h": 18.0, "3h": 18.0},
        },
    }
    fused = combine(None, forecast)
    assert fused["risk"]["horizons"]["1h"]["level"] == "low"
    assert fused["risk"]["horizons"]["3h"]["level"] == "high"
    assert fused["risk"]["level"] == "high"
    assert fused["risk"]["horizon"] == "3h"


# --------------------------------------------------------------------- endpoint


def test_plant_health_needs_at_least_one_input(client):
    response = client.get("/api/plant-health")
    assert response.status_code == 503
    body = response.get_json()
    assert body["ok"] is False
    assert "No plant-health inputs yet" in body["error"]
    assert body["forecast"]["available"] is False


def test_plant_health_returns_vision_without_forecast(client):
    assert post_vision(client).status_code == 200

    response = client.get("/api/plant-health")
    assert response.status_code == 200
    body = response.get_json()
    assert body["ok"] is True
    assert body["forecast"]["available"] is False
    assert body["vision"]["label"] == "late_blight"
    assert body["detected"] is True
    assert body["risk"]["level"] == "unknown"
    assert "No forecast is available" in body["advice"]


def test_plant_health_fuses_visible_disease_with_humid_forecast(client, runtime, ingest, monkeypatch):
    monkeypatch.setattr(runtime.models, "forecaster", lambda: FakeForecaster(92.0, 18.0))
    for stamp in frames(13):
        ingest(readings=SETTING, ts=stamp)
    assert post_vision(client, label="late_blight").status_code == 200

    body = client.get("/api/plant-health").get_json()
    assert body["forecast"]["available"] is True
    assert body["forecast"]["method"] == "model"
    assert body["forecast"]["limited_history"] is False
    assert body["risk"]["level"] == "high"
    assert body["risk"]["horizons"]["1h"]["rh"] == 92.0
    assert body["detected"] is True
    assert "remove affected leaves" in body["advice"].lower()


def test_plant_health_flags_dry_forecast_as_low_risk(client, runtime, ingest, monkeypatch):
    monkeypatch.setattr(runtime.models, "forecaster", lambda: FakeForecaster(65.0, 19.0))
    for stamp in frames(13):
        ingest(readings=SETTING, ts=stamp)
    assert post_vision(client, label="healthy", confidence=0.99).status_code == 200

    body = client.get("/api/plant-health").get_json()
    assert body["risk"]["level"] == "low"
    assert body["detected"] is False
    assert "do not favour" in body["advice"]


def test_plant_health_reports_persistence_while_warming_up(client, runtime, ingest, monkeypatch):
    class HoldingForecaster(FakeForecaster):
        def run(self, history):
            result = super().run(history)
            result.update({"method": "persistence", "limited_history": True})
            return result

    monkeypatch.setattr(runtime.models, "forecaster", lambda: HoldingForecaster(92.0, 18.0))
    for stamp in frames(13):
        ingest(readings=SETTING, ts=stamp)

    body = client.get("/api/plant-health").get_json()
    assert body["forecast"]["available"] is True
    assert body["forecast"]["method"] == "persistence"
    assert body["forecast"]["limited_history"] is True


def test_plant_health_forecast_only_when_no_photo(client, runtime, ingest, monkeypatch):
    monkeypatch.setattr(runtime.models, "forecaster", lambda: FakeForecaster(92.0, 18.0))
    for stamp in frames(13):
        ingest(readings=SETTING, ts=stamp)

    body = client.get("/api/plant-health").get_json()
    assert body["vision"] is None
    assert body["risk"]["level"] == "high"
    assert body["detected"] is False
    assert "No leaf photo yet" in body["advice"]
