"""Pi sensor helpers that need no hardware: Nano AIR-line parsing + MQ135 math."""

import importlib.util
import time
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[3]
_spec = importlib.util.spec_from_file_location("pi_sensors", ROOT / "pi" / "sensors.py")
sensors = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(sensors)


def test_parse_air_line_accepts_valid_readings():
    assert sensors._parse_air_line("AIR,mq135=512,mq_d0=1") == {"mq135": 512, "mq_d0": 1}
    assert sensors._parse_air_line("AIR,mq135=0,mq_d0=0") == {"mq135": 0, "mq_d0": 0}
    assert sensors._parse_air_line("AIR,mq135=512,mq_d0=1,fc22=300") == {
        "mq135": 512,
        "mq_d0": 1,
        "fc22": 300,
    }


@pytest.mark.parametrize(
    "line",
    [
        "AIR,mq135=1024,mq_d0=1",   # raw ADC counts are 0..1023
        "AIR,mq135=-1,mq_d0=1",
        "AIR,mq135=abc,mq_d0=1",
        "AIR,mq135=512,mq_d0=2",
        "AIR,mq135=512,mq_d0=1,fc22=1024",  # fc22 raw counts are 0..1023
        "AIR,mq135=512",            # missing mq_d0
        "SOIL sample",              # not an AIR line
        "",
    ],
)
def test_parse_air_line_rejects_malformed_lines(line):
    assert sensors._parse_air_line(line) is None


def _seed_nano_air(monkeypatch, raw, d0):
    monkeypatch.setattr(sensors, "MQ_BACKEND", "nano")
    monkeypatch.setattr(sensors, "_nano_started", True)  # do not start the serial thread
    sensors._nano_air_value = {"mq135": raw, "mq_d0": d0}
    sensors._nano_air_at = time.monotonic()


def test_mq135_ppm_from_nano_adc(monkeypatch):
    _seed_nano_air(monkeypatch, raw=200, d0=1)
    # 200/1023*5V = 0.978V at the sensor (no divider on the Nano path)
    ppm = sensors._mq135_ppm()
    assert ppm is not None and 1400 < ppm < 1650
    assert sensors._mq135_alert() is False

    _seed_nano_air(monkeypatch, raw=200, d0=0)
    assert sensors._mq135_alert() is True  # D0 active-low


def test_mq135_ppm_ads_path_unchanged(monkeypatch):
    monkeypatch.setattr(sensors, "MQ_BACKEND", "ads")
    monkeypatch.setattr(sensors, "_adc_voltage", lambda channel: 0.5)
    # 0.5V at the divider node -> 1.0V at the sensor (code multiplies by 2)
    ppm = sensors._mq135_ppm()
    assert ppm is not None and 1400 < ppm < 1650


def test_fc22_ppm_from_nano_adc(monkeypatch):
    monkeypatch.setattr(sensors, "FC22_BACKEND", "nano")
    monkeypatch.setattr(sensors, "_nano_started", True)
    sensors._nano_air_value = {"mq135": 200, "mq_d0": 1, "fc22": 500}
    sensors._nano_air_at = time.monotonic()
    # 500/1023*5V = 2.44V at the sensor (no divider on the Nano path)
    ppm = sensors._fc22_ppm()
    assert ppm is not None and 25 < ppm < 45

    # A bridge line without fc22 (older firmware) reports no FC-22 data.
    sensors._nano_air_value = {"mq135": 200, "mq_d0": 1}
    sensors._nano_air_at = time.monotonic()
    assert sensors._fc22_ppm() is None


def test_fc22_ppm_ads_path_unchanged(monkeypatch):
    monkeypatch.setattr(sensors, "FC22_BACKEND", "ads")
    monkeypatch.setattr(sensors, "_adc_voltage", lambda channel: 0.5)
    # 0.5V at the divider node -> 1.0V at the sensor -> ~1 ppm class reading
    ppm = sensors._fc22_ppm()
    assert ppm is not None and 0 < ppm < 2
