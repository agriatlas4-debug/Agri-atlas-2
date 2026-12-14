"""Ingest-driven runtime: the API holds the last frame the Pi sent.

Nothing in this module touches hardware. `pi/agent.py` samples the sensors and
posts every frame to `POST /api/ingest`; this module stores it, evaluates the
control rules on it and returns the actuator states the Pi should apply.

The Pi can buffer frames while it cannot reach the API, so `ingest()` accepts a
device timestamp and ignores a frame whose timestamp is already stored.
"""
from __future__ import annotations

import csv
import datetime as dt
import os
import threading
import time
from typing import Any

import pandas as pd

from ..config import CSV_FIELDS, SENSOR_CHANNELS, Settings
from . import rules
from .models import ModelRegistry
from .store import Store

_TS_FORMATS = ("%Y-%m-%d %H:%M:%S", "%Y-%m-%dT%H:%M:%S", "%Y-%m-%dT%H:%M:%S.%f", "%Y-%m-%dT%H:%M:%SZ")


def _coerce(value: Any) -> float | None:
    """A sensor value or None. Never a made-up number."""
    if value is None or isinstance(value, bool):
        return None
    if isinstance(value, (int, float)):
        return float(value) if value == value else None  # drop NaN
    try:
        number = float(str(value).strip())
    except (TypeError, ValueError):
        return None
    return number if number == number else None


def _clean_ts(value: Any) -> str:
    """Normalise a device timestamp to `YYYY-MM-DD HH:MM:SS` (server clock if unusable)."""
    if isinstance(value, str) and value.strip():
        text = value.strip()
        for fmt in _TS_FORMATS:
            try:
                return dt.datetime.strptime(text, fmt).strftime("%Y-%m-%d %H:%M:%S")
            except ValueError:
                continue
        try:
            return dt.datetime.fromisoformat(text.replace("Z", "+00:00")).strftime("%Y-%m-%d %H:%M:%S")
        except ValueError:
            pass
    return dt.datetime.now().strftime("%Y-%m-%d %H:%M:%S")


class Runtime:
    def __init__(self, settings: Settings, store: Store):
        self.settings = settings
        self.store = store
        self.models = ModelRegistry(settings.root)
        self.lock = threading.RLock()
        self.readings: dict[str, Any] = {}
        self.actuators: dict[str, Any] = rules.blank()
        self.overrides: dict[str, str] = store.overrides()
        self.planting_date: dt.date = settings.planting
        self.started_at = time.monotonic()
        self.device_name: str = ""
        self.device_ts: str | None = None
        self.device_queued: int = 0
        self._seen_monotonic: float | None = None
        self._vision_requested = False
        self._vision: dict[str, Any] | None = None

    # ----------------------------------------------------------------- crop clock

    def day_stage(self) -> tuple[int, int]:
        day = (dt.date.today() - self.planting_date).days + 1
        stage = 1 if day <= 21 else 2 if day <= 50 else 3 if day <= 70 else 4
        return day, stage

    # -------------------------------------------------------------------- device

    @property
    def last_seen_age(self) -> float | None:
        if self._seen_monotonic is None:
            return None
        return max(0.0, time.monotonic() - self._seen_monotonic)

    @property
    def stale(self) -> bool:
        age = self.last_seen_age
        return age is None or age > self.settings.stale_seconds

    def device_status(self) -> dict[str, Any]:
        age = self.last_seen_age
        return {
            "name": self.device_name,
            "last_seen": self.device_ts,
            "age_s": None if age is None else round(age, 1),
            "online": not self.stale,
            "queued": self.device_queued,
            "stale_after_s": self.settings.stale_seconds,
            "rows": self.store.reading_count(),
        }

    # -------------------------------------------------------------------- ingest

    def ingest(self, payload: dict[str, Any]) -> dict[str, Any]:
        """Store one frame from the Pi and answer with the actuator commands."""
        device = str(payload.get("device") or "pi-unknown")[:64]
        ts = _clean_ts(payload.get("ts"))
        raw = payload.get("readings")
        readings: dict[str, Any] = {key: _coerce((raw or {}).get(key)) for key in SENSOR_CHANNELS} if isinstance(raw, dict) else {}
        if isinstance(raw, dict) and isinstance(raw.get("_meta"), dict):
            readings["_meta"] = raw["_meta"]
        for extra in ("airPpm", "airAlert"):
            if isinstance(raw, dict) and raw.get(extra) is not None:
                readings[extra] = raw[extra]
        queued = payload.get("queued")
        try:
            self.device_queued = max(0, int(queued or 0))
        except (TypeError, ValueError):
            self.device_queued = 0

        day, stage = self.day_stage()
        with self.lock:
            duplicate = self.store.reading_ts_exists(self.settings.season, ts)
            self.readings = readings
            self.actuators = rules.decide(readings, stage, self.overrides)
            self.device_name = device
            self.device_ts = ts
            self._seen_monotonic = time.monotonic()
            vision_request = self._vision_requested
            self._vision_requested = False
            actuators = self.actuators
        if not duplicate:
            self._persist(ts, readings, day, stage, actuators)

        return {
            "ok": True,
            "server_time": dt.datetime.now().isoformat(timespec="seconds"),
            "device": device,
            "day": day,
            "stage": stage,
            "stored": not duplicate,
            "duplicate": duplicate,
            "commands": {
                "actuators": actuators,
                "interval_s": self.settings.log_seconds,
                "vision_request": vision_request,
                "planting": self.planting_date.isoformat(),
                "season": self.settings.season,
            },
        }

    def _persist(self, ts: str, readings: dict[str, Any], day: int, stage: int, actuators: dict[str, Any]) -> None:
        row: dict[str, Any] = {
            "ts": ts,
            "greenhouse": self.settings.season,
            "day": day,
            "stage": stage,
        }
        for key in SENSOR_CHANNELS:
            row[key] = readings.get(key)
        for key, state in actuators.items():
            row[key] = int(bool(state.get("on")))
        try:
            self.store.insert_reading(row, CSV_FIELDS)
        except Exception as exc:  # noqa: BLE001 - the CSV export is still useful
            print(f"[ingest] SQLite insert failed ({exc})")
        try:
            self.settings.data_dir.mkdir(parents=True, exist_ok=True)
            path = self.settings.csv_path
            write_header = not path.exists() or path.stat().st_size == 0
            with path.open("a", newline="", encoding="utf-8") as handle:
                writer = csv.DictWriter(handle, fieldnames=CSV_FIELDS, extrasaction="ignore")
                if write_header:
                    writer.writeheader()
                writer.writerow(row)
        except OSError as exc:
            print(f"[ingest] CSV export unavailable ({exc}); SQLite log is intact")

    # -------------------------------------------------------------------- history

    def forecast_history(self) -> pd.DataFrame:
        """Recent rows for the forecaster; falls back to the CSV export.

        Rows without sensor values are useless to the model (the tracked CSV is
        mostly empty bootstrap rows), so null filters run before the two sources
        are compared, not after.
        """
        needed = ["airTemp", "rh", "co2", "soilTemp", "moist"]

        def usable(frame: pd.DataFrame) -> pd.DataFrame:
            if frame is None or frame.empty:
                return pd.DataFrame()
            frame = frame.copy()
            frame["ts"] = pd.to_datetime(frame["ts"])
            columns = [c for c in needed if c in frame.columns]
            before = len(frame)
            frame = frame.dropna(subset=columns)
            if len(frame) != before:
                print(f"[forecast] dropped {before - len(frame)} log rows with missing sensor values")
            return frame

        df = pd.DataFrame()
        try:
            rows = self.store.recent_readings(self.settings.season, limit=200)
            if rows:
                df = usable(pd.DataFrame(rows))
        except Exception as exc:  # noqa: BLE001
            print(f"[forecast] SQLite history unavailable ({exc}); trying CSV export")
        if len(df) < 13 and self.settings.csv_path.exists():
            try:
                csv_df = pd.read_csv(self.settings.csv_path, parse_dates=["ts"])
                if "greenhouse" in csv_df.columns:
                    csv_df = csv_df[csv_df["greenhouse"] == self.settings.season]
                csv_df = usable(csv_df)
                if len(csv_df) > len(df):
                    df = csv_df
            except Exception as exc:  # noqa: BLE001
                print(f"[forecast] CSV history unavailable ({exc})")
        if df.empty:
            return df
        return df.sort_values("ts").tail(200)

    # ------------------------------------------------------------------ overrides

    def set_override(self, actuator: str, mode: str) -> dict[str, Any]:
        if actuator not in rules.ACTUATORS:
            raise ValueError(f"Unknown actuator: {actuator}")
        if mode not in {"auto", "on", "off"}:
            raise ValueError(f"Unknown mode: {mode}")
        with self.lock:
            self.overrides[actuator] = mode
            self.store.set_override(actuator, mode)
            _, stage = self.day_stage()
            self.actuators = rules.decide(self.readings, stage, self.overrides)
            return dict(self.actuators)

    # ---------------------------------------------------------------------- frame

    def snapshot(self) -> dict[str, Any]:
        """Last readings plus device freshness, for `GET /api/readings`."""
        with self.lock:
            readings = dict(self.readings)
            device = self.device_status()
        meta = dict(readings.get("_meta") or {})
        meta.update({"stale": not device["online"], "last_seen": device["last_seen"], "device": device["name"] or None})
        readings["_meta"] = meta
        return readings

    def live_frame(self) -> dict[str, Any]:
        day, stage = self.day_stage()
        with self.lock:
            readings = dict(self.readings)
            actuators = dict(self.actuators)
            device = self.device_status()
        meta = dict(readings.get("_meta") or {})
        meta.update({"stale": not device["online"], "last_seen": device["last_seen"], "device": device["name"] or None})
        readings["_meta"] = meta
        return {
            "type": "readings",
            "ts": device["last_seen"] or dt.datetime.now().isoformat(timespec="seconds"),
            "server_ts": dt.datetime.now().isoformat(timespec="seconds"),
            "day": day,
            "stage": stage,
            "readings": readings,
            "actuators": actuators,
            "device": device,
            "stale": not device["online"],
        }

    # --------------------------------------------------------------------- vision

    def request_vision(self) -> None:
        """Ask the Pi for a photo check on its next ingest."""
        self._vision_requested = True

    def store_vision(self, result: dict[str, Any], jpeg: bytes | None) -> dict[str, Any]:
        """Persist a classification the Pi ran, with the frame it came from."""
        record = {
            "t": dt.datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
            "label": str(result.get("label") or ""),
            "confidence": _coerce(result.get("confidence")),
            "advice": str(result.get("advice") or ""),
            "probs": result.get("probs") if isinstance(result.get("probs"), dict) else {},
        }
        self.store.insert_vision(record, jpeg)
        self._vision = {**record, "has_frame": bool(jpeg)}
        return self._vision

    def latest_vision(self) -> dict[str, Any] | None:
        return self.store.latest_vision()

    def latest_frame(self) -> bytes | None:
        return self.store.latest_vision_frame()

    # ---------------------------------------------------------------------- health

    def health_payload(self) -> dict[str, Any]:
        day, stage = self.day_stage()
        with self.lock:
            readings = dict(self.readings)
            device = self.device_status()
        meta = readings.get("_meta") or {}
        vision = self.latest_vision()
        return {
            "ok": True,
            "version": "2.0.0",
            "uptime_s": round(time.monotonic() - self.started_at, 1),
            "planting": self.planting_date.isoformat(),
            "season": self.settings.season,
            "day": day,
            "stage": stage,
            "database": {"path": str(self.settings.db_path), "readable": os.access(self.settings.db_path, os.R_OK)},
            "history_rows": self.store.reading_count(),
            "sensors": {**meta, "backend": "ingest"},
            "device": device,
            "camera": {
                "available": bool(vision),
                "detail": "photos arrive from the Pi" if vision else "no photo check received yet",
                "last_result": vision,
            },
            "models": self.models.status(),
            "control": {"manual_enabled": True},
        }
