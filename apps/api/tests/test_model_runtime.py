"""Runtime upgrades of the two deployed models.

Vision: quality gate, multi-crop TTA, top-2 candidates, calibrated softmax.
Forecast: persistence until the 3 h warm-up is met, sustained residual faults.
"""
import sys
from pathlib import Path

import numpy as np
import pytest
from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parents[3]


def _load(module_dir: str, module_name: str):
    path = str(ROOT / module_dir)
    if path not in sys.path:
        sys.path.insert(0, path)
    return __import__(module_name)


def _leaf_image() -> Image.Image:
    img = Image.new("RGB", (640, 480), (40, 120, 50))
    draw = ImageDraw.Draw(img)
    draw.ellipse((150, 90, 490, 390), fill=(70, 170, 70))
    draw.line((320, 100, 320, 380), fill=(30, 100, 30), width=6)
    for i in range(30):
        draw.line((200, 120 + i * 9, 440, 150 + i * 9), fill=(90, 190, 80), width=2)
    return img


def test_quality_gate_rejects_dark_blurry_and_leaf_less_frames():
    pytest.importorskip("onnxruntime")
    pv = _load("vision", "predict_vision")
    leaf = _leaf_image()
    assert pv.assess_quality(leaf)["ok"] is True

    blurry = pv.assess_quality(leaf.filter(ImageFilter.GaussianBlur(25)))
    assert blurry["ok"] is False
    assert "too blurry" in blurry["reasons"]

    dark = pv.assess_quality(Image.new("RGB", (120, 120), (3, 3, 3)))
    assert dark["ok"] is False
    assert "too dark" in dark["reasons"]

    soil = pv.assess_quality(Image.new("RGB", (120, 120), (110, 80, 60)))
    assert "no leaf visible" in soil["reasons"]


def test_classifier_returns_top2_and_marks_bad_photos_uncertain():
    pytest.importorskip("onnxruntime")
    pv = _load("vision", "predict_vision")
    clf = pv.PlantClassifier()
    out = clf.predict(_leaf_image())
    assert out["method"] == "tta"
    assert out["label"] == out["top"] or out["uncertain_reason"] is not None
    assert len(out["top2"]) == 2
    assert out["top2"][0]["prob"] >= out["top2"][1]["prob"]
    assert {"label", "top", "confidence", "probs", "advice", "top2", "quality",
            "uncertain_reason", "calibrated", "method"} <= set(out)
    assert abs(sum(out["probs"].values()) - 1) <= 0.01

    blurry = clf.predict(_leaf_image().filter(ImageFilter.GaussianBlur(25)))
    assert blurry["label"] == "uncertain"
    assert blurry["uncertain_reason"] == "quality"
    assert "not clear enough" in blurry["advice"]

    single = clf.predict(_leaf_image(), tta=False)
    assert single["method"] == "single"


def test_temperature_scaling_flattens_probabilities():
    pytest.importorskip("onnxruntime")
    pv = _load("vision", "predict_vision")
    logits = np.array([[4.0, 1.0, 0.5]])
    hot = pv._softmax(logits, 1.0)[0]
    cold = pv._softmax(logits, 2.0)[0]
    assert hot[0] > cold[0]
    assert abs(float(cold.sum()) - 1.0) < 1e-6


def _sensor_frame(rows: int):
    pd = pytest.importorskip("pandas")
    ts = pd.date_range("2026-11-01 00:00", periods=rows, freq="5min")
    rng = np.random.default_rng(1)
    frame = pd.DataFrame({"ts": ts, "day": 10, "stage": 3})
    base = {"airTemp": 20.0, "rh": 70.0, "co2": 500.0, "soilTemp": 17.0,
            "moist": 70.0, "ph": 6.5, "ec": 1.2, "soilO2": 15.0}
    for sensor, value in base.items():
        frame[sensor] = value + rng.normal(0, 0.3 if sensor != "co2" else 5.0, rows)
    for actuator in ("irrig", "fans", "dehum", "shade", "mist", "rootcool"):
        frame[actuator] = 0
    return frame


def test_forecaster_uses_persistence_until_warmup_then_model():
    pytest.importorskip("lightgbm")
    pf = _load("forecast", "predict_forecast")
    forecaster = pf.Forecaster()

    short = forecaster.run(_sensor_frame(24))
    assert short["method"] == "persistence"
    assert short["limited_history"] is True
    for point in short["forecast"].values():
        assert point["1h"] == point["now"] == point["3h"]

    full = forecaster.run(_sensor_frame(48))
    assert full["method"] == "model"
    assert full["limited_history"] is False
    assert any(p["1h"] != p["now"] for p in full["forecast"].values())


def test_forecaster_skips_targets_and_faults_for_missing_soil_probe():
    pytest.importorskip("lightgbm")
    pf = _load("forecast", "predict_forecast")
    forecaster = pf.Forecaster()

    frame = _sensor_frame(48)
    for channel in ("soilTemp", "moist", "ph", "ec", "soilO2"):
        frame[channel] = np.nan
    out = forecaster.run(frame)

    assert out["ok"] is True
    assert set(out["forecast"]) == {"airTemp", "rh"}
    for point in out["forecast"].values():
        assert all(np.isfinite(value) for value in point.values())
    assert all(fault["sensor"] not in {"soilTemp", "moist"} for fault in out["sensor_faults"])


def test_residual_fault_requires_sustained_samples():
    pytest.importorskip("pandas")
    pf = _load("forecast", "predict_forecast")
    pd = pytest.importorskip("pandas")
    series = pd.Series([5.0, 5.0, 0.2])
    assert pf.sustained(series, 1.0) is False
    assert pf.sustained(pd.Series([2.0, 3.0, 4.0]), 1.0) is True
    # A 2-sample series cannot prove persistence yet.
    assert pf.sustained(pd.Series([2.0, 3.0]), 1.0) is False
