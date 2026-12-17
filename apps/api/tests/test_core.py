import datetime as dt

from agri_api.api.readings import bp  # noqa: F401  (import check)
from agri_api.services import rules
from agri_api.services.store import Store


def test_readings_are_empty_until_the_pi_reports(client):
    payload = client.get("/api/readings").get_json()
    assert payload["_meta"]["stale"] is True
    assert payload["_meta"]["last_seen"] is None


def test_ingest_updates_readings_and_reports_the_device(client, ingest):
    response = ingest()
    assert response.status_code == 200
    assert response.get_json()["stored"] is True

    payload = client.get("/api/readings").get_json()
    assert payload["airTemp"] == 17.2
    assert payload["rh"] == 66.0
    assert payload["_meta"]["not_measured_channels"]
    assert payload["_meta"]["stale"] is False
    assert payload["_meta"]["device"] == "pi-test"

    device = client.get("/api/device").get_json()
    assert device["online"] is True
    assert device["name"] == "pi-test"
    assert device["rows"] == 1


def test_ingest_returns_actuator_commands(ingest):
    commands = ingest(readings={"airTemp": 18.0, "rh": 90.0}).get_json()["commands"]
    assert commands["actuators"]["fans"]["on"] is True
    assert commands["actuators"]["dehum"]["on"] is True
    assert commands["interval_s"] > 0
    assert commands["vision_request"] is False


def test_ingest_requires_the_device_token(client):
    response = client.post("/api/ingest", json={"readings": {"airTemp": 1}}, headers={})
    assert response.status_code == 401
    assert response.get_json()["ok"] is False


def test_ingest_rejects_a_payload_without_readings(client):
    response = client.post("/api/ingest", json={"readings": {}}, headers={"X-Agri-Device-Token": "test-ingest"})
    assert response.status_code == 400


def test_ingest_ignores_a_replayed_timestamp(ingest, store):
    stamp = "2026-12-12 08:00:00"
    assert ingest(ts=stamp).get_json()["stored"] is True
    replay = ingest(ts=stamp).get_json()
    assert replay["stored"] is False
    assert replay["duplicate"] is True
    assert store.reading_count() == 1


def test_ingest_ignores_replay_that_arrives_after_a_newer_frame(ingest, store):
    # The agent replays buffered frames oldest-first, so an old frame can land
    # after a fresh one. It must still be recognised as already stored.
    assert ingest(ts="2026-12-12 09:00:00").get_json()["stored"] is True
    assert ingest(ts="2026-12-12 09:05:00").get_json()["stored"] is True
    late = ingest(ts="2026-12-12 09:00:00").get_json()
    assert late["duplicate"] is True
    assert store.reading_count() == 2


def test_ingest_drops_unknown_channels_and_coerces_numbers(ingest, store, settings):
    ingest(readings={"airTemp": "18.5", "rh": "not-a-number", "evil": 1})
    row = store.recent_readings(settings.season, limit=1)[0]
    assert row["airTemp"] == 18.5
    assert row["rh"] is None
    assert "evil" not in row


def test_ingest_rejects_bad_structure(client):
    headers = {"X-Agri-Device-Token": "test-ingest"}
    good = {"device": "pi-test", "ts": "2026-12-12 08:00:00", "readings": {"airTemp": 18}}
    for patch in ({"ts": "not-a-timestamp"}, {"device": ""}, {"queued": -1}, {"queued": "many"}):
        payload = {**good, **patch}
        response = client.post("/api/ingest", json=payload, headers=headers)
        assert response.status_code == 400, payload
        assert response.get_json()["ok"] is False


def test_ingest_marks_out_of_range_values_as_no_data(ingest, store, settings, client):
    ingest(
        readings={
            "airTemp": 999,
            "rh": 101,
            "co2": "not-a-number",
            "n": -5,
            "moist": 55,
            "_meta": {"missing_channels": ["gas"], "ignored_junk": 1},
        }
    )
    row = store.recent_readings(settings.season, limit=1)[0]
    assert row["airTemp"] is None
    assert row["rh"] is None
    assert row["co2"] is None
    assert row["n"] is None
    assert row["moist"] == 55

    payload = client.get("/api/readings").get_json()
    meta = payload["_meta"]
    assert "airTemp" in meta["invalid_channels"]
    assert "rh" in meta["invalid_channels"]
    assert "co2" in meta["invalid_channels"]
    assert "n" in meta["invalid_channels"]
    assert "ignored_junk" not in meta


def test_ingest_writes_sqlite_and_csv(ingest, store, settings):
    ingest()
    assert store.reading_count() == 1
    assert store.recent_readings(settings.season, limit=10)[0]["airTemp"] == 17.2
    csv_text = settings.csv_path.read_text(encoding="utf-8")
    assert csv_text.startswith("ts,")
    assert "17.2" in csv_text


def test_ingest_live_frames_update_state_but_persist_is_throttled(ingest, store, settings, client):
    first = ingest(readings={"airTemp": 20.0, "rh": 50.0}, ts="2026-12-12 08:00:00").get_json()
    assert first["stored"] is True
    assert first["commands"]["interval_s"] == settings.post_seconds

    second = ingest(readings={"airTemp": 21.5, "rh": 55.0}, ts="2026-12-12 08:00:10").get_json()
    assert second["stored"] is False
    assert second["persisted"] is False
    assert second["live"] is True
    assert second["duplicate"] is False
    assert store.reading_count() == 1  # not yet due for the 5-minute log slot

    live = client.get("/api/readings").get_json()
    assert live["airTemp"] == 21.5 and live["rh"] == 55.0  # live state moved immediately

    third = ingest(readings={"airTemp": 22.0, "rh": 56.0}, ts="2026-12-12 08:05:00").get_json()
    assert third["stored"] is True
    assert store.reading_count() == 2


def test_health_reports_clock_device_and_models(client, ingest):
    ingest()
    response = client.get("/api/health")
    assert response.status_code == 200
    payload = response.get_json()
    assert payload["ok"] is True
    assert payload["version"] == "2.0.0"
    assert 1 <= payload["stage"] <= 4
    assert payload["database"]["readable"] is True
    assert payload["control"]["manual_enabled"] is True
    assert payload["device"]["online"] is True
    assert payload["sensors"]["backend"] == "ingest"
    # WebSocket is opt-in (AGRI_WS=1); the default deployment serves SSE only.
    assert payload["live"] == {"websocket": False, "sse": True}


def test_device_goes_stale_after_the_configured_quiet_period(client, ingest, runtime):
    ingest()
    assert client.get("/api/device").get_json()["online"] is True
    # Pretend the last frame arrived long ago.
    runtime._seen_monotonic -= (runtime.settings.stale_seconds + 60)
    assert client.get("/api/device").get_json()["online"] is False


def test_history_endpoint_returns_logged_rows(client, ingest, settings):
    ingest()
    response = client.get("/api/history?hours=24")
    assert response.status_code == 200
    payload = response.get_json()
    assert payload["ok"] is True
    assert len(payload["rows"]) == 1
    assert payload["rows"][0]["greenhouse"] == settings.season


def test_history_endpoint_rejects_bad_hours(client):
    for query in ("hours=not-a-number", "hours=0", "hours=9999", "hours=nan"):
        response = client.get(f"/api/history?{query}")
        assert response.status_code == 400, query
        assert response.get_json()["ok"] is False


def test_history_window_is_anchored_to_the_latest_logged_row(client, ingest):
    older = (dt.datetime.now() - dt.timedelta(hours=10)).strftime("%Y-%m-%d %H:%M:%S")
    newer = (dt.datetime.now() - dt.timedelta(hours=8)).strftime("%Y-%m-%d %H:%M:%S")
    ingest(ts=older)
    ingest(ts=newer)
    payload = client.get("/api/history?hours=6").get_json()
    assert payload["ok"] is True
    # Server-clock windowing would exclude both rows; anchoring to `newer`
    # keeps the six hours that end at the newest sample.
    assert [row["ts"] for row in payload["rows"]] == [older, newer]


def test_readings_since_returns_the_most_recent_rows_when_capped(store, settings):
    times = [f"2026-08-10 12:0{i}:00" for i in range(5)]
    for ts in times:
        store.insert_reading({"ts": ts, "greenhouse": settings.season}, ["ts", "greenhouse"])
    rows = store.readings_since(settings.season, "2026-08-10 00:00:00", limit=3)
    assert [row["ts"] for row in rows] == times[-3:]


def test_rules_drive_irrigation_from_moisture_without_a_soil_oxygen_sensor():
    """No soilO2 hardware: moisture alone decides `irrig`."""
    states = rules.decide({"rh": 92.0, "moist": 50.0}, stage=2)
    assert states["fans"]["on"] is True
    assert states["dehum"]["on"] is True
    assert states["irrig"]["on"] is True
    assert "moisture" in states["irrig"]["why"][0]
    # A manual override still works, and a missing moisture reading keeps it off.
    forced = rules.decide({"rh": 40.0}, stage=2, overrides={"irrig": "on"})
    assert forced["irrig"]["on"] is True
    assert rules.decide({"rh": 40.0}, stage=2)["irrig"]["on"] is False


def test_rules_respect_manual_overrides():
    states = rules.decide({"rh": 92.0}, stage=2, overrides={"fans": "off"})
    assert states["fans"]["on"] is False
    assert states["fans"]["mode"] == "off"


def test_store_seeds_defaults_once(tmp_path):
    store = Store(tmp_path / "seed.db", dt.date(2026, 8, 10))
    store.migrate()
    store.seed()
    assert len(store.stock()) == 8
    assert len(store.users()) == 3
    assert store.settings()["planting"] == "2026-08-10"
    # Seeding twice must not duplicate rows or clobber edits.
    store.update_settings({"farm": "Block B"})
    store.seed()
    assert len(store.stock()) == 8
    assert store.settings()["farm"] == "Block B"
