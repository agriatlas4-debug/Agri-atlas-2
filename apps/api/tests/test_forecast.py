import csv
import datetime as dt

import pytest

from agri_api.config import CSV_FIELDS

SETTING = {"airTemp": 20.0, "rh": 62.0, "co2": 700.0, "soilTemp": 17.0, "moist": 55.0}
OFF_ACTUATORS = {key: 0 for key in CSV_FIELDS[-9:]}


def frames(count, *, start="2026-12-12 08:00:00"):
    base = dt.datetime.strptime(start, "%Y-%m-%d %H:%M:%S")
    return [(base + dt.timedelta(minutes=5 * i)).strftime("%Y-%m-%d %H:%M:%S") for i in range(count)]


def write_csv(path, stamps, season=1, **values):
    """Log rows in the exact column order the API exports."""
    with path.open("w", newline="", encoding="utf-8") as handle:
        writer = csv.DictWriter(handle, fieldnames=CSV_FIELDS, extrasaction="ignore")
        writer.writeheader()
        for stamp in stamps:
            row = {"ts": stamp, "greenhouse": season, "day": 120, "stage": 4, **OFF_ACTUATORS}
            row.update(values)
            writer.writerow(row)


def test_forecast_refuses_until_thirteen_usable_samples(client):
    response = client.get("/api/forecast")
    assert response.status_code == 503
    assert response.get_json()["ok"] is False
    assert "13" in response.get_json()["error"]


def test_forecast_history_ignores_rows_without_sensor_values(runtime, ingest, settings):
    # The tracked CSV is full of bootstrap rows with empty sensor columns: they
    # must never outvote the real rows the Pi just posted.
    write_csv(settings.csv_path, frames(40, start="2026-12-01 00:00:00"))
    for stamp in frames(5):
        ingest(readings=SETTING, ts=stamp)

    history = runtime.forecast_history()
    assert len(history) == 5
    assert sorted(history["ts"].dt.strftime("%Y-%m-%d %H:%M:%S")) == frames(5)


def test_forecast_history_prefers_the_csv_when_it_holds_more_real_rows(runtime, ingest, settings):
    write_csv(
        settings.csv_path,
        frames(30, start="2026-11-01 00:00:00"),
        airTemp=19.5,
        rh=60.0,
        co2=650.0,
        soilTemp=18.0,
        moist=57.0,
    )
    ingest(readings=SETTING, ts=frames(1)[0])

    history = runtime.forecast_history()
    # The CSV export is appended to by ingest too, so it holds the 30 older rows
    # plus the fresh one, and being longer it wins over the SQLite window.
    assert len(history) == 31
    assert history["ts"].min().month == 11
    assert history["ts"].max().month == 12


def test_forecast_history_types_absent_channels_as_float(runtime, ingest):
    """A channel the Pi never sends is NULL in every row, so pandas types it object.

    LightGBM refuses a frame that holds an object column ("pandas dtypes must be
    int, float or bool"), which used to make /api/forecast and /api/plant-health
    answer 503 even when real history existed.
    """
    for stamp in frames(5):
        ingest(readings=SETTING, ts=stamp)

    history = runtime.forecast_history()
    assert not history.empty
    # soilO2/ph/ec are in the schema but absent from what the Pi sends.
    for channel in ("soilO2", "ph", "ec"):
        assert channel in history.columns
        assert history[channel].isna().all()
        assert history[channel].dtype != object
    assert [c for c in history.columns if history[c].dtype == object] == []


def test_forecast_history_uses_rows_without_a_soil_probe(runtime, ingest):
    """The fitted probe measures NPK only: moist/soilTemp stay null, but the
    DHT11/MQ135 rows still form a usable history."""
    readings = {
        "airTemp": 20.0,
        "rh": 62.0,
        "co2": 700.0,
        "soilTemp": None,
        "moist": None,
        "ph": None,
        "ec": None,
        "n": None,
        "p": None,
        "k": None,
    }
    for stamp in frames(5):
        ingest(readings=readings, ts=stamp)

    history = runtime.forecast_history()
    assert len(history) == 5
    assert history["airTemp"].notna().all()
    assert history["rh"].notna().all()
    assert history["soilTemp"].isna().all()
    assert history["moist"].isna().all()


def test_forecast_returns_partial_targets_when_soil_probe_is_missing(client, ingest):
    pytest.importorskip("lightgbm")
    readings = {
        "airTemp": 20.0,
        "rh": 62.0,
        "co2": 700.0,
        "soilTemp": None,
        "moist": None,
    }
    for stamp in frames(40):
        ingest(readings=readings, ts=stamp)

    response = client.get("/api/forecast")
    assert response.status_code == 200
    body = response.get_json()
    assert body["ok"] is True
    assert set(body["forecast"]) == {"airTemp", "rh"}
    assert "NaN" not in response.get_data(as_text=True)


def test_thirteen_ingested_frames_satisfy_the_endpoint(client, runtime, ingest, monkeypatch):
    class FakeForecaster:
        def run(self, history):
            return {"ok": True, "samples": len(history), "forecast": {"1h": {}, "3h": {}}}

    monkeypatch.setattr(runtime.models, "forecaster", lambda: FakeForecaster())
    for stamp in frames(12):
        ingest(readings=SETTING, ts=stamp)
    assert client.get("/api/forecast").status_code == 503

    ingest(readings=SETTING, ts=frames(13)[-1])
    response = client.get("/api/forecast")
    assert response.status_code == 200
    assert response.get_json()["samples"] == 13
