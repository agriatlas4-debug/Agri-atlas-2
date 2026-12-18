"""Database persistence: sensor history plus the farm records that used to live
in the browser's localStorage (settings, stock, users, alerts, inspections).

The database is the single source of truth for every dashboard client. It is
SQLite (``apps/api/data/agri-atlas.db``) by default and PostgreSQL when
``AGRI_DATABASE_URL`` is set; both schemas live in this module and every query
here is written once, in the portable dialect ``services/db.py`` translates.
Each call opens its own short-lived connection, so the logger thread and
request threads never share a handle.
"""
from __future__ import annotations

import datetime as dt
import json
import os
import secrets
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path
from typing import Any

from . import db, rules
from .validation import require_bool, require_email, require_enum, require_iso_date, require_number, require_phone, require_text

LEVELS = {"info", "good", "warn", "crit"}
USER_ROLES = {"Admin", "Agronomist", "Field operator", "Viewer", "Guest"}

SCHEMA = """
CREATE TABLE IF NOT EXISTS readings (
    ts TEXT, greenhouse REAL, day REAL, stage REAL,
    airTemp REAL, rh REAL, co2 REAL, o2 REAL, nh3 REAL, gas REAL,
    soilTemp REAL, moist REAL, ph REAL, ec REAL, soilO2 REAL, n REAL, p REAL, k REAL,
    fans REAL, dehum REAL, shade REAL, mist REAL, irrig REAL, drain REAL,
    rootcool REAL, acid REAL, alkali REAL
);
CREATE INDEX IF NOT EXISTS readings_ts ON readings (ts);

CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS app_config (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS stock_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    cat TEXT NOT NULL DEFAULT 'Other',
    qty REAL NOT NULL DEFAULT 0,
    unit TEXT NOT NULL DEFAULT 'unit',
    min REAL NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'Viewer',
    email TEXT NOT NULL DEFAULT '',
    active INTEGER NOT NULL DEFAULT 1,
    invite_code TEXT
);

CREATE TABLE IF NOT EXISTS auth_accounts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL UNIQUE,
    username TEXT NOT NULL,
    email TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    created_at TEXT NOT NULL,
    last_login_at TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS auth_accounts_username_ci ON auth_accounts (lower(username));
CREATE UNIQUE INDEX IF NOT EXISTS auth_accounts_email_ci ON auth_accounts (lower(email));

CREATE TABLE IF NOT EXISTS auth_invites (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT NOT NULL,
    role TEXT NOT NULL,
    code_hash TEXT NOT NULL UNIQUE,
    created_by INTEGER NOT NULL,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    used_at TEXT,
    revoked_at TEXT
);
CREATE INDEX IF NOT EXISTS auth_invites_pending ON auth_invites (used_at, revoked_at, expires_at);

CREATE TABLE IF NOT EXISTS auth_sessions (
    token_hash TEXT PRIMARY KEY,
    account_id INTEGER NOT NULL,
    csrf_token TEXT NOT NULL,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS auth_sessions_account ON auth_sessions (account_id);

CREATE TABLE IF NOT EXISTS auth_password_resets (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    account_id INTEGER NOT NULL,
    token_hash TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    used_at TEXT
);
CREATE INDEX IF NOT EXISTS auth_password_resets_account ON auth_password_resets (account_id);

CREATE TABLE IF NOT EXISTS auth_rate_limits (
    key TEXT PRIMARY KEY,
    attempts INTEGER NOT NULL DEFAULT 0,
    window_start TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS auth_rate_limits_window ON auth_rate_limits (window_start);

CREATE TABLE IF NOT EXISTS alerts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    t INTEGER NOT NULL,
    level TEXT NOT NULL,
    title TEXT NOT NULL,
    detail TEXT NOT NULL DEFAULT '',
    key TEXT NOT NULL DEFAULT '',
    ack INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS alerts_t ON alerts (t DESC);

CREATE TABLE IF NOT EXISTS sms_recipients (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    phone TEXT NOT NULL UNIQUE,
    active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sms_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    t INTEGER NOT NULL,
    recipient_id INTEGER,
    phone TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'alert',
    level TEXT NOT NULL DEFAULT '',
    title TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'pending',
    provider_id TEXT,
    error TEXT NOT NULL DEFAULT '',
    attempts INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS sms_messages_t ON sms_messages (t DESC);

CREATE TABLE IF NOT EXISTS email_recipients (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS email_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    t INTEGER NOT NULL,
    recipient_id INTEGER,
    email TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'alert',
    level TEXT NOT NULL DEFAULT '',
    title TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'pending',
    provider_id TEXT,
    error TEXT NOT NULL DEFAULT '',
    attempts INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS email_messages_t ON email_messages (t DESC);

CREATE TABLE IF NOT EXISTS inspections (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    t INTEGER NOT NULL,
    level TEXT NOT NULL,
    result TEXT NOT NULL,
    signs TEXT NOT NULL DEFAULT '',
    note TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS actuator_overrides (
    actuator TEXT PRIMARY KEY,
    mode TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS rule_profiles (
    crop TEXT PRIMARY KEY,
    rules TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS vision_frames (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    t TEXT NOT NULL,
    label TEXT NOT NULL DEFAULT '',
    confidence REAL,
    advice TEXT NOT NULL DEFAULT '',
    probs TEXT NOT NULL DEFAULT '{}',
    jpeg BLOB
);

CREATE TABLE IF NOT EXISTS vision_training_images (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    created_at TEXT NOT NULL,
    source TEXT NOT NULL DEFAULT '',
    device TEXT NOT NULL DEFAULT '',
    label TEXT NOT NULL DEFAULT '',
    confidence REAL,
    image_url TEXT NOT NULL DEFAULT '',
    public_id TEXT NOT NULL DEFAULT '',
    payload TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS vision_training_images_created_at ON vision_training_images (created_at DESC);
"""

# Same tables and columns for PostgreSQL, with its types. Kept explicit rather
# than translated at runtime: a wrong guess here is a silent data bug.
# `active`/`ack` stay zero-or-one integers in both engines because the ingest
# row, the JSON payloads and the CSV export all carry 0/1.
SCHEMA_POSTGRES = """
CREATE TABLE IF NOT EXISTS readings (
    ts TEXT,
    greenhouse DOUBLE PRECISION,
    day DOUBLE PRECISION,
    stage DOUBLE PRECISION,
    "airTemp" DOUBLE PRECISION,
    rh DOUBLE PRECISION,
    co2 DOUBLE PRECISION,
    o2 DOUBLE PRECISION,
    nh3 DOUBLE PRECISION,
    gas DOUBLE PRECISION,
    "soilTemp" DOUBLE PRECISION,
    moist DOUBLE PRECISION,
    ph DOUBLE PRECISION,
    ec DOUBLE PRECISION,
    "soilO2" DOUBLE PRECISION,
    n DOUBLE PRECISION,
    p DOUBLE PRECISION,
    k DOUBLE PRECISION,
    fans DOUBLE PRECISION,
    dehum DOUBLE PRECISION,
    shade DOUBLE PRECISION,
    mist DOUBLE PRECISION,
    irrig DOUBLE PRECISION,
    drain DOUBLE PRECISION,
    rootcool DOUBLE PRECISION,
    acid DOUBLE PRECISION,
    alkali DOUBLE PRECISION
);
CREATE INDEX IF NOT EXISTS readings_ts ON readings (ts);

CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS app_config (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS stock_items (
    id BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    name TEXT NOT NULL,
    cat TEXT NOT NULL DEFAULT 'Other',
    qty DOUBLE PRECISION NOT NULL DEFAULT 0,
    unit TEXT NOT NULL DEFAULT 'unit',
    min DOUBLE PRECISION NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS users (
    id BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    name TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'Viewer',
    email TEXT NOT NULL DEFAULT '',
    active SMALLINT NOT NULL DEFAULT 1,
    invite_code TEXT
);

CREATE TABLE IF NOT EXISTS auth_accounts (
    id BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    user_id BIGINT NOT NULL UNIQUE,
    username TEXT NOT NULL,
    email TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    created_at TEXT NOT NULL,
    last_login_at TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS auth_accounts_username_ci ON auth_accounts (lower(username));
CREATE UNIQUE INDEX IF NOT EXISTS auth_accounts_email_ci ON auth_accounts (lower(email));

CREATE TABLE IF NOT EXISTS auth_invites (
    id BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    email TEXT NOT NULL,
    role TEXT NOT NULL,
    code_hash TEXT NOT NULL UNIQUE,
    created_by BIGINT NOT NULL,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    used_at TEXT,
    revoked_at TEXT
);
CREATE INDEX IF NOT EXISTS auth_invites_pending ON auth_invites (used_at, revoked_at, expires_at);

CREATE TABLE IF NOT EXISTS auth_sessions (
    token_hash TEXT PRIMARY KEY,
    account_id BIGINT NOT NULL,
    csrf_token TEXT NOT NULL,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS auth_sessions_account ON auth_sessions (account_id);

CREATE TABLE IF NOT EXISTS auth_password_resets (
    id BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    account_id BIGINT NOT NULL,
    token_hash TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    used_at TEXT
);
CREATE INDEX IF NOT EXISTS auth_password_resets_account ON auth_password_resets (account_id);

CREATE TABLE IF NOT EXISTS auth_rate_limits (
    key TEXT PRIMARY KEY,
    attempts INTEGER NOT NULL DEFAULT 0,
    window_start TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS auth_rate_limits_window ON auth_rate_limits (window_start);

CREATE TABLE IF NOT EXISTS alerts (
    id BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    t BIGINT NOT NULL,
    level TEXT NOT NULL,
    title TEXT NOT NULL,
    detail TEXT NOT NULL DEFAULT '',
    key TEXT NOT NULL DEFAULT '',
    ack SMALLINT NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS alerts_t ON alerts (t DESC);

CREATE TABLE IF NOT EXISTS sms_recipients (
    id BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    name TEXT NOT NULL,
    phone TEXT NOT NULL UNIQUE,
    active SMALLINT NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sms_messages (
    id BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    t BIGINT NOT NULL,
    recipient_id BIGINT,
    phone TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'alert',
    level TEXT NOT NULL DEFAULT '',
    title TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'pending',
    provider_id TEXT,
    error TEXT NOT NULL DEFAULT '',
    attempts INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS sms_messages_t ON sms_messages (t DESC);

CREATE TABLE IF NOT EXISTS email_recipients (
    id BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    active SMALLINT NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS email_messages (
    id BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    t BIGINT NOT NULL,
    recipient_id BIGINT,
    email TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'alert',
    level TEXT NOT NULL DEFAULT '',
    title TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'pending',
    provider_id TEXT,
    error TEXT NOT NULL DEFAULT '',
    attempts INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS email_messages_t ON email_messages (t DESC);

CREATE TABLE IF NOT EXISTS inspections (
    id BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    t BIGINT NOT NULL,
    level TEXT NOT NULL,
    result TEXT NOT NULL,
    signs TEXT NOT NULL DEFAULT '',
    note TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS actuator_overrides (
    actuator TEXT PRIMARY KEY,
    mode TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS rule_profiles (
    crop TEXT PRIMARY KEY,
    rules TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS vision_frames (
    id BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    t TEXT NOT NULL,
    label TEXT NOT NULL DEFAULT '',
    confidence DOUBLE PRECISION,
    advice TEXT NOT NULL DEFAULT '',
    probs TEXT NOT NULL DEFAULT '{}',
    jpeg BYTEA
);

CREATE TABLE IF NOT EXISTS vision_training_images (
    id BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    created_at TEXT NOT NULL,
    source TEXT NOT NULL DEFAULT '',
    device TEXT NOT NULL DEFAULT '',
    label TEXT NOT NULL DEFAULT '',
    confidence DOUBLE PRECISION,
    image_url TEXT NOT NULL DEFAULT '',
    public_id TEXT NOT NULL DEFAULT '',
    payload TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS vision_training_images_created_at ON vision_training_images (created_at DESC);
"""


DEFAULT_SETTINGS: dict[str, Any] = {
    "farm": "Kinigi greenhouse A",
    "manager": "Isaac MUSHIMIYIMANA",
    "rootDepth": 22,
    "interval": 3,
    "theme": "auto",
}

DEFAULT_STOCK = [
    ("Kinigi seed tubers", "Seed", 420, "kg", 100),
    ("NPK 17-17-17", "Fertiliser", 85, "kg", 50),
    ("DAP (18-46-0)", "Fertiliser", 40, "kg", 25),
    ("Muriate of potash (KCl)", "Fertiliser", 30, "kg", 40),
    ("Mancozeb fungicide", "Crop protection", 6, "kg", 4),
    ("Pesticide (cypermethrin)", "Crop protection", 5, "L", 10),
    ("Elemental sulphur (acidifier)", "pH correction", 18, "kg", 10),
    ("Agricultural lime (alkaliniser)", "pH correction", 50, "kg", 20),
]

DEFAULT_USERS = [
    ("Isaac MUSHIMIYIMANA", "Admin", "mushimiyimanais123@gmail.com"),
    ("Aline Uwase", "Agronomist", "aline@agri-atlas.rw"),
    ("Eric Habimana", "Field operator", "eric@agri-atlas.rw"),
]


def _now_ms() -> int:
    return int(dt.datetime.now().timestamp() * 1000)


class Store:
    def __init__(self, path: Path, planting: dt.date, database_url: str = "", allow_fallback: bool = True):
        self.path = Path(path)
        self.planting = planting
        self.requested_url = (database_url or "").strip()
        self.database_url = self.requested_url
        self.backend = db.backend_for(self.requested_url)
        self.fallback_reason = ""
        # A configured PostgreSQL that is not reachable right now (no server on a
        # laptop, a managed instance still booting, a typo'd host) must not stop
        # the API: probe once and keep using the SQLite file. describe() reports
        # the fallback, so /api/health and the boot log say so instead of
        # pretending PostgreSQL answered.
        if self.backend == db.POSTGRES:
            reason = db.probe(self.requested_url)
            if reason and allow_fallback:
                self.backend = db.SQLITE
                self.database_url = ""
                self.fallback_reason = reason

    # ------------------------------------------------------------------ plumbing

    @contextmanager
    def connect(self) -> Iterator[db.Connection]:
        with db.connection(self.path, self.database_url) as con:
            yield con

    def migrate(self) -> None:
        script = SCHEMA_POSTGRES if self.backend == db.POSTGRES else SCHEMA
        with self.connect() as con:
            con.executescript(script)
            # Databases created before users.invite_code existed keep the old
            # shape; CREATE TABLE IF NOT EXISTS does not add columns.
            if self.backend == db.POSTGRES:
                present = con.execute(
                    "SELECT 1 AS present FROM information_schema.columns "
                    "WHERE table_name = 'users' AND column_name = 'invite_code'"
                ).fetchone()
            else:
                present = next(
                    (r for r in con.execute("PRAGMA table_info(users)").fetchall() if r["name"] == "invite_code"),
                    None,
                )
            if present is None:
                con.execute("ALTER TABLE users ADD COLUMN invite_code TEXT")

    def seed(self) -> None:
        """Insert defaults only when a table is empty; never overwrite edits."""
        with self.connect() as con:
            for key, value in {**DEFAULT_SETTINGS, "planting": self.planting.isoformat()}.items():
                con.execute(
                    "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO NOTHING",
                    (key, json.dumps(value)),
                )
            if con.execute("SELECT COUNT(*) AS count FROM stock_items").fetchone()["count"] == 0:
                con.executemany(
                    "INSERT INTO stock_items (name, cat, qty, unit, min) VALUES (?, ?, ?, ?, ?)", DEFAULT_STOCK
                )
            if con.execute("SELECT COUNT(*) AS count FROM users").fetchone()["count"] == 0:
                con.executemany("INSERT INTO users (name, role, email, active) VALUES (?, ?, ?, 1)", DEFAULT_USERS)

    def describe(self) -> dict[str, Any]:
        """Where the data lives, safe to print: no password, no DSN in logs."""
        if self.backend == db.POSTGRES:
            return {"backend": db.POSTGRES, "path": db.redact_dsn(self.database_url), "readable": True}
        info: dict[str, Any] = {
            "backend": db.SQLITE,
            "path": str(self.path),
            "readable": os.access(self.path, os.R_OK),
        }
        if self.fallback_reason:
            info["requested"] = db.POSTGRES
            info["fallback_reason"] = self.fallback_reason
        return info

    # ------------------------------------------------------------------ history

    def insert_reading(self, row: dict[str, Any], fields: list[str]) -> None:
        # PostgreSQL needs the mixed-case names quoted; SQLite must not see quotes.
        pairs = [(db.quote_identifier(c, self.backend), row[c]) for c in fields if c in row]
        cols = ",".join(name for name, _ in pairs)
        with self.connect() as con:
            con.execute(f"INSERT INTO readings ({cols}) VALUES ({','.join('?' * len(pairs))})", tuple(v for _, v in pairs))

    def recent_readings(self, season: int, limit: int = 200) -> list[dict[str, Any]]:
        with self.connect() as con:
            rows = con.execute(
                "SELECT * FROM readings WHERE greenhouse = ? ORDER BY ts DESC LIMIT ?", (season, limit)
            ).fetchall()
        return [dict(r) for r in reversed(rows)]

    def readings_since(self, season: int, since: str, limit: int = 5000) -> list[dict[str, Any]]:
        """Rows logged at or after `since` (format YYYY-MM-DD HH:MM:SS), oldest first.

        When the window holds more rows than `limit`, the most recent rows win
        so a capped response still covers the end of the requested range.
        """
        with self.connect() as con:
            rows = con.execute(
                "SELECT * FROM ("
                "SELECT * FROM readings WHERE greenhouse = ? AND ts >= ? ORDER BY ts DESC LIMIT ?"
                ") AS recent ORDER BY ts ASC",
                (season, since, limit),
            ).fetchall()
        return [dict(r) for r in rows]

    def latest_reading_ts(self, season: int) -> str | None:
        """Newest logged timestamp for the season, or None when no rows exist."""
        with self.connect() as con:
            row = con.execute(
                "SELECT MAX(ts) AS ts FROM readings WHERE greenhouse = ?", (season,)
            ).fetchone()
        value = row["ts"] if row else None
        return str(value) if value else None

    def reading_count(self) -> int:
        with self.connect() as con:
            return int(con.execute("SELECT COUNT(*) AS count FROM readings").fetchone()["count"])

    def reading_ts_exists(self, season: int, ts: str) -> bool:
        """True when this device timestamp is already stored.

        Ingest uses it to stay idempotent: the agent replays buffered frames
        oldest-first, so a frame can arrive after a newer one and a
        "newest row" comparison would happily duplicate it.
        """
        with self.connect() as con:
            row = con.execute(
                "SELECT 1 FROM readings WHERE greenhouse = ? AND ts = ? LIMIT 1", (season, ts)
            ).fetchone()
        return row is not None

    # ------------------------------------------------------------------ vision

    def insert_vision(self, record: dict[str, Any], jpeg: bytes | None) -> None:
        with self.connect() as con:
            con.execute(
                "INSERT INTO vision_frames (t, label, confidence, advice, probs, jpeg) VALUES (?, ?, ?, ?, ?, ?)",
                (
                    record.get("t") or dt.datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
                    str(record.get("label") or "")[:120],
                    record.get("confidence"),
                    str(record.get("advice") or "")[:2000],
                    json.dumps(record.get("probs") or {}),
                    jpeg,
                ),
            )
            # Frames arrive every ~10 min; keep the newest 50 blobs so the
            # table (Postgres BYTEA in production) stays bounded. Rows carry
            # no other history consumers, so pruning whole rows is safe.
            con.execute(
                "DELETE FROM vision_frames WHERE id NOT IN "
                "(SELECT id FROM vision_frames ORDER BY id DESC LIMIT 50)"
            )

    def latest_vision(self) -> dict[str, Any] | None:
        with self.connect() as con:
            row = con.execute(
                "SELECT id, t, label, confidence, advice, probs, jpeg IS NOT NULL AS has_frame "
                "FROM vision_frames ORDER BY id DESC LIMIT 1"
            ).fetchone()
        if not row:
            return None
        data = dict(row)
        try:
            data["probs"] = json.loads(data.get("probs") or "{}")
        except ValueError:
            data["probs"] = {}
        data["has_frame"] = bool(data.get("has_frame"))
        return data

    def latest_vision_frame(self) -> bytes | None:
        with self.connect() as con:
            row = con.execute("SELECT jpeg FROM vision_frames WHERE jpeg IS NOT NULL ORDER BY id DESC LIMIT 1").fetchone()
        return bytes(row["jpeg"]) if row and row["jpeg"] is not None else None

    def insert_vision_training_image(self, record: dict[str, Any]) -> None:
        with self.connect() as con:
            con.execute(
                "INSERT INTO vision_training_images "
                "(created_at, source, device, label, confidence, image_url, public_id, payload) "
                "VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                (
                    record.get("created_at") or dt.datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
                    str(record.get("source") or "")[:40],
                    str(record.get("device") or "")[:120],
                    str(record.get("label") or "")[:120],
                    record.get("confidence"),
                    str(record.get("image_url") or "")[:2000],
                    str(record.get("public_id") or "")[:500],
                    json.dumps(record.get("payload") or {}),
                ),
            )

    def vision_training_image_counts(self) -> dict[str, int]:
        """Weak-labelled Cloudinary image counts by classifier label."""
        with self.connect() as con:
            rows = con.execute(
                "SELECT label, COUNT(*) AS n FROM vision_training_images GROUP BY label ORDER BY label"
            ).fetchall()
        return {str(row["label"]): int(row["n"]) for row in rows}

    def list_vision_training_images(
        self, label: str | None = None, limit: int = 500
    ) -> list[dict[str, Any]]:
        """Newest weak-labelled training images, optionally for one label."""
        bounded = max(1, min(5000, int(limit or 500)))
        with self.connect() as con:
            if label:
                rows = con.execute(
                    "SELECT id, created_at, source, device, label, confidence, image_url, public_id, payload "
                    "FROM vision_training_images WHERE label = ? ORDER BY id DESC LIMIT ?",
                    (label, bounded),
                ).fetchall()
            else:
                rows = con.execute(
                    "SELECT id, created_at, source, device, label, confidence, image_url, public_id, payload "
                    "FROM vision_training_images ORDER BY id DESC LIMIT ?",
                    (bounded,),
                ).fetchall()
        out: list[dict[str, Any]] = []
        for row in rows:
            item = dict(row)
            payload = item.get("payload")
            if isinstance(payload, str):
                try:
                    item["payload"] = json.loads(payload or "{}")
                except ValueError:
                    item["payload"] = {}
            out.append(item)
        return out

    # ----------------------------------------------------------------- settings

    def settings(self) -> dict[str, Any]:
        with self.connect() as con:
            rows = con.execute("SELECT key, value FROM settings").fetchall()
        out: dict[str, Any] = {r["key"]: json.loads(r["value"]) for r in rows}
        return {
            "farm": str(out.get("farm", DEFAULT_SETTINGS["farm"])),
            "manager": str(out.get("manager", DEFAULT_SETTINGS["manager"])),
            "planting": str(out.get("planting", self.planting.isoformat())),
            "rootDepth": float(out.get("rootDepth", 22)),
            "interval": int(out.get("interval", 3)),
            "theme": out.get("theme") if out.get("theme") in {"auto", "light", "dark"} else "auto",
        }

    def update_settings(self, patch: dict[str, Any]) -> dict[str, Any]:
        if not isinstance(patch, dict):
            raise ValueError("Settings must be an object.")
        allowed = {"farm", "manager", "planting", "rootDepth", "interval", "theme"}
        unknown = sorted(set(patch) - allowed)
        if unknown:
            raise ValueError(f"Unknown settings field(s): {', '.join(unknown)}.")
        values: dict[str, Any] = {}
        for key, value in patch.items():
            if key in {"farm", "manager"}:
                values[key] = require_text(value, key.capitalize(), 120)
            elif key == "planting":
                values[key] = require_iso_date(value, "Planting date")
            elif key == "rootDepth":
                values[key] = require_number(value, "Root zone depth", minimum=0, maximum=80)
            elif key == "interval":
                values[key] = require_number(value, "Fallback refresh", minimum=1, maximum=300, integer=True)
            elif key == "theme":
                values[key] = require_enum(value, "Theme", {"auto", "light", "dark"})
        if values:
            with self.connect() as con:
                con.executemany(
                    "INSERT INTO settings (key, value) VALUES (?, ?) "
                    "ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                    [(k, json.dumps(v)) for k, v in values.items()],
                )
        return self.settings()

    # ------------------------------------------------------------- app config

    def config_value(self, key: str) -> str | None:
        with self.connect() as con:
            row = con.execute("SELECT value FROM app_config WHERE key = ?", (key,)).fetchone()
        if row is None:
            return None
        return str(row["value"])

    def set_config_value(self, key: str, value: str | None) -> None:
        with self.connect() as con:
            if value is None or value == "":
                con.execute("DELETE FROM app_config WHERE key = ?", (key,))
            else:
                con.execute(
                    "INSERT INTO app_config (key, value) VALUES (?, ?) "
                    "ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                    (key, value),
                )

    def configured_ingest_token(self, env_fallback: str = "") -> str:
        """DB-configured device token wins; env is a fallback/migration path."""
        stored = self.config_value("ingest_token")
        if stored:
            return stored
        return (env_fallback or "").strip()

    def ingest_token_status(self, env_fallback: str = "") -> dict[str, Any]:
        stored = self.config_value("ingest_token")
        if stored:
            return {"configured": True, "source": "database"}
        if (env_fallback or "").strip():
            return {"configured": True, "source": "env"}
        return {"configured": False, "source": "none"}

    def rotate_ingest_token(self) -> str:
        token = secrets.token_urlsafe(32)
        self.set_config_value("ingest_token", token)
        return token

    def clear_ingest_token(self) -> None:
        self.set_config_value("ingest_token", None)

    # -------------------------------------------------------------------- stock

    def stock(self) -> list[dict[str, Any]]:
        with self.connect() as con:
            rows = con.execute("SELECT * FROM stock_items ORDER BY id").fetchall()
        return [dict(r) for r in rows]

    def add_stock(self, data: dict[str, Any]) -> dict[str, Any]:
        if not isinstance(data, dict):
            raise ValueError("Stock item must be an object.")
        allowed = {"name", "cat", "qty", "unit", "min"}
        unknown = sorted(set(data) - allowed)
        if unknown:
            raise ValueError(f"Unknown stock field(s): {', '.join(unknown)}.")
        name = require_text(data.get("name"), "Name", 120)
        cat = require_text(data.get("cat"), "Category", 60, required=False, default="Other")
        qty = require_number(data.get("qty"), "Quantity", minimum=0)
        unit = require_text(data.get("unit"), "Unit", 12)
        minimum = require_number(data.get("min"), "Minimum", minimum=0)
        with self.connect() as con:
            item_id = con.insert_id(
                "INSERT INTO stock_items (name, cat, qty, unit, min) VALUES (?, ?, ?, ?, ?)",
                (name, cat, qty, unit, minimum),
            )
        return self.stock_item(item_id)

    def stock_item(self, item_id: int) -> dict[str, Any]:
        with self.connect() as con:
            row = con.execute("SELECT * FROM stock_items WHERE id = ?", (item_id,)).fetchone()
        if row is None:
            raise KeyError(item_id)
        return dict(row)

    def update_stock(self, item_id: int, patch: dict[str, Any]) -> dict[str, Any]:
        if not isinstance(patch, dict):
            raise ValueError("Stock update must be an object.")
        allowed = {"name", "cat", "qty", "unit", "min", "delta"}
        unknown = sorted(set(patch) - allowed)
        if unknown:
            raise ValueError(f"Unknown stock field(s): {', '.join(unknown)}.")
        item = self.stock_item(item_id)
        qty = require_number(item["qty"], "Quantity", minimum=0)
        if "delta" in patch:
            qty = qty + require_number(patch["delta"], "Delta")
        if "qty" in patch:
            qty = require_number(patch["qty"], "Quantity", minimum=0)
        qty = require_number(round(float(qty), 2), "Quantity", minimum=0)
        name = require_text(patch["name"], "Name", 120) if "name" in patch else item["name"]
        cat = require_text(patch["cat"], "Category", 60) if "cat" in patch else item["cat"]
        unit = require_text(patch["unit"], "Unit", 12) if "unit" in patch else item["unit"]
        minimum = (
            require_number(patch["min"], "Minimum", minimum=0)
            if "min" in patch
            else require_number(item["min"], "Minimum", minimum=0)
        )
        with self.connect() as con:
            con.execute(
                "UPDATE stock_items SET name = ?, cat = ?, qty = ?, unit = ?, min = ? WHERE id = ?",
                (name, cat, qty, unit, minimum, item_id),
            )
        return self.stock_item(item_id)

    def delete_stock(self, item_id: int) -> bool:
        with self.connect() as con:
            cur = con.execute("DELETE FROM stock_items WHERE id = ?", (item_id,))
        return cur.rowcount > 0

    # -------------------------------------------------------------------- users

    def users(self) -> list[dict[str, Any]]:
        with self.connect() as con:
            rows = con.execute(
                "SELECT u.*, EXISTS(SELECT 1 FROM auth_accounts AS a WHERE a.user_id = u.id) AS has_account "
                "FROM users AS u ORDER BY u.id"
            ).fetchall()
        return [
            {**dict(row), "active": bool(row["active"]), "has_account": bool(row["has_account"])}
            for row in rows
        ]

    def add_user(self, data: dict[str, Any]) -> dict[str, Any]:
        if not isinstance(data, dict):
            raise ValueError("User must be an object.")
        allowed = {"name", "email", "role", "active", "inviteCode"}
        unknown = sorted(set(data) - allowed)
        if unknown:
            raise ValueError(f"Unknown user field(s): {', '.join(unknown)}.")
        name = require_text(data.get("name"), "Full name", 120)
        email = require_email(data.get("email"))
        role = require_enum(data.get("role"), "Role", USER_ROLES, default="Viewer")
        active = require_bool(data["active"], "Active") if "active" in data else True
        invite_code = require_text(data["inviteCode"], "Invite code", 256, required=False) if "inviteCode" in data else None
        with self.connect() as con:
            user_id = con.insert_id(
                "INSERT INTO users (name, role, email, active, invite_code) VALUES (?, ?, ?, ?, ?)",
                (name, role, email, 1 if active else 0, invite_code or None),
            )
        return self.user(user_id)

    def user(self, user_id: int) -> dict[str, Any]:
        with self.connect() as con:
            row = con.execute(
                "SELECT u.*, EXISTS(SELECT 1 FROM auth_accounts AS a WHERE a.user_id = u.id) AS has_account "
                "FROM users AS u WHERE u.id = ?",
                (user_id,),
            ).fetchone()
        if row is None:
            raise KeyError(user_id)
        return {**dict(row), "active": bool(row["active"]), "has_account": bool(row["has_account"])}

    def update_user(self, user_id: int, patch: dict[str, Any]) -> dict[str, Any]:
        if not isinstance(patch, dict):
            raise ValueError("User update must be an object.")
        allowed = {"name", "email", "role", "active", "inviteCode"}
        unknown = sorted(set(patch) - allowed)
        if unknown:
            raise ValueError(f"Unknown user field(s): {', '.join(unknown)}.")
        user = self.user(user_id)
        active = require_bool(patch["active"], "Active") if "active" in patch else bool(user["active"])
        email = require_email(patch["email"]) if "email" in patch else str(user["email"])
        name = require_text(patch["name"], "Full name", 120) if "name" in patch else user["name"]
        role = require_enum(patch["role"], "Role", USER_ROLES) if "role" in patch else user["role"]
        invite_code = require_text(patch["inviteCode"], "Invite code", 256, required=False) if "inviteCode" in patch else None
        with self.connect() as con:
            con.execute(
                "UPDATE users SET name = ?, role = ?, email = ?, active = ? WHERE id = ?",
                (name, role, email, 1 if active else 0, user_id),
            )
            con.execute(
                "UPDATE auth_accounts SET email = ? WHERE user_id = ?",
                (email.lower(), user_id),
            )
            if "inviteCode" in patch:
                con.execute(
                    "UPDATE users SET invite_code = ? WHERE id = ?",
                    (invite_code or None, user_id),
                )
        return self.user(user_id)

    def delete_user(self, user_id: int) -> bool:
        with self.connect() as con:
            con.execute(
                "DELETE FROM auth_invites WHERE created_by IN "
                "(SELECT id FROM auth_accounts WHERE user_id = ?)",
                (user_id,),
            )
            con.execute(
                "DELETE FROM auth_sessions WHERE account_id IN "
                "(SELECT id FROM auth_accounts WHERE user_id = ?)",
                (user_id,),
            )
            con.execute(
                "DELETE FROM auth_password_resets WHERE account_id IN "
                "(SELECT id FROM auth_accounts WHERE user_id = ?)",
                (user_id,),
            )
            con.execute("DELETE FROM auth_accounts WHERE user_id = ?", (user_id,))
            cur = con.execute("DELETE FROM users WHERE id = ?", (user_id,))
        return cur.rowcount > 0

    # ------------------------------------------------------------------- alerts

    def add_alert(self, level: str, title: str, detail: str, key: str, dedupe_minutes: int = 30) -> dict[str, Any] | None:
        """Insert unless the same key+level was logged recently. Returns the row, or None when deduped."""
        level = require_enum(level, "Level", LEVELS)
        title = require_text(title, "Title", 160)
        detail = require_text(detail, "Detail", 400, required=False)
        key = require_text(key, "Key", 80, required=False)
        dedupe_minutes = require_number(dedupe_minutes, "Dedupe minutes", minimum=0, integer=True)
        cutoff = _now_ms() - dedupe_minutes * 60_000
        with self.connect() as con:
            if key:
                recent = con.execute(
                    "SELECT 1 FROM alerts WHERE key = ? AND level = ? AND ack = 0 AND t >= ? LIMIT 1",
                    (key, level, cutoff),
                ).fetchone()
                if recent:
                    return None
            alert_id = con.insert_id(
                "INSERT INTO alerts (t, level, title, detail, key, ack) VALUES (?, ?, ?, ?, ?, 0)",
                (_now_ms(), level, title, detail, key),
            )
        return self.alert(alert_id)

    def alert(self, alert_id: int) -> dict[str, Any]:
        with self.connect() as con:
            row = con.execute("SELECT * FROM alerts WHERE id = ?", (alert_id,)).fetchone()
        if row is None:
            raise KeyError(alert_id)
        return {**dict(row), "ack": bool(row["ack"])}

    def alerts(self, limit: int = 100) -> list[dict[str, Any]]:
        with self.connect() as con:
            rows = con.execute("SELECT * FROM alerts ORDER BY t DESC LIMIT ?", (max(1, min(limit, 500)),)).fetchall()
        return [{**dict(r), "ack": bool(r["ack"])} for r in rows]

    def ack_alert(self, alert_id: int) -> dict[str, Any]:
        with self.connect() as con:
            con.execute("UPDATE alerts SET ack = 1 WHERE id = ?", (alert_id,))
        return self.alert(alert_id)

    def ack_all_alerts(self) -> int:
        with self.connect() as con:
            cur = con.execute("UPDATE alerts SET ack = 1 WHERE ack = 0")
        return cur.rowcount

    def clear_alerts(self) -> int:
        with self.connect() as con:
            cur = con.execute("DELETE FROM alerts")
        return cur.rowcount

    # --------------------------------------------------------------------- SMS

    @staticmethod
    def _sms_recipient(row: Any) -> dict[str, Any]:
        return {**dict(row), "active": bool(row["active"])}

    def sms_recipients(self, limit: int = 100) -> list[dict[str, Any]]:
        with self.connect() as con:
            rows = con.execute(
                "SELECT * FROM sms_recipients ORDER BY id LIMIT ?", (max(1, min(limit, 200)),)
            ).fetchall()
        return [self._sms_recipient(row) for row in rows]

    def sms_recipient(self, recipient_id: int) -> dict[str, Any]:
        with self.connect() as con:
            row = con.execute("SELECT * FROM sms_recipients WHERE id = ?", (recipient_id,)).fetchone()
        if row is None:
            raise KeyError(recipient_id)
        return self._sms_recipient(row)

    def add_sms_recipient(self, data: dict[str, Any]) -> dict[str, Any]:
        if not isinstance(data, dict):
            raise ValueError("Recipient must be an object.")
        allowed = {"name", "phone", "active"}
        unknown = sorted(set(data) - allowed)
        if unknown:
            raise ValueError(f"Unknown recipient field(s): {', '.join(unknown)}.")
        name = require_text(data.get("name"), "Name", 60)
        phone = require_phone(data.get("phone"), "Phone number")
        active = require_bool(data.get("active", True), "Active")
        with self.connect() as con:
            recipient_id = con.insert_id(
                "INSERT INTO sms_recipients (name, phone, active, created_at) VALUES (?, ?, ?, ?)",
                (name, phone, int(active), dt.datetime.now().isoformat(timespec="seconds")),
            )
        return self.sms_recipient(recipient_id)

    def update_sms_recipient(self, recipient_id: int, patch: dict[str, Any]) -> dict[str, Any]:
        if not isinstance(patch, dict):
            raise ValueError("Recipient update must be an object.")
        allowed = {"name", "phone", "active"}
        unknown = sorted(set(patch) - allowed)
        if unknown:
            raise ValueError(f"Unknown recipient field(s): {', '.join(unknown)}.")
        current = self.sms_recipient(recipient_id)
        name = require_text(patch["name"], "Name", 60) if "name" in patch else current["name"]
        phone = require_phone(patch["phone"], "Phone number") if "phone" in patch else current["phone"]
        active = require_bool(patch["active"], "Active") if "active" in patch else current["active"]
        with self.connect() as con:
            con.execute(
                "UPDATE sms_recipients SET name = ?, phone = ?, active = ? WHERE id = ?",
                (name, phone, int(active), recipient_id),
            )
        return self.sms_recipient(recipient_id)

    def delete_sms_recipient(self, recipient_id: int) -> bool:
        with self.connect() as con:
            cur = con.execute("DELETE FROM sms_recipients WHERE id = ?", (recipient_id,))
        return cur.rowcount > 0

    def sms_messages(self, limit: int = 20) -> list[dict[str, Any]]:
        with self.connect() as con:
            rows = con.execute(
                "SELECT * FROM sms_messages ORDER BY t DESC, id DESC LIMIT ?", (max(1, min(limit, 100)),)
            ).fetchall()
        return [dict(row) for row in rows]

    def sms_message(self, message_id: int) -> dict[str, Any]:
        with self.connect() as con:
            row = con.execute("SELECT * FROM sms_messages WHERE id = ?", (message_id,)).fetchone()
        if row is None:
            raise KeyError(message_id)
        return dict(row)

    def add_sms_message(self, data: dict[str, Any]) -> dict[str, Any]:
        if not isinstance(data, dict):
            raise ValueError("SMS message must be an object.")
        allowed = {"recipient_id", "phone", "kind", "level", "title"}
        unknown = sorted(set(data) - allowed)
        if unknown:
            raise ValueError(f"Unknown SMS field(s): {', '.join(unknown)}.")
        recipient_id = data.get("recipient_id")
        if recipient_id is not None:
            recipient_id = require_number(recipient_id, "Recipient", minimum=1, integer=True)
        phone = require_phone(data.get("phone"), "Phone number")
        kind = require_enum(data.get("kind"), "Kind", {"alert", "test"}, default="alert")
        level = require_enum(data.get("level"), "Level", LEVELS, default="info")
        title = require_text(data.get("title"), "Title", 160, required=False)
        with self.connect() as con:
            message_id = con.insert_id(
                "INSERT INTO sms_messages (t, recipient_id, phone, kind, level, title, status, attempts) "
                "VALUES (?, ?, ?, ?, ?, ?, 'pending', 0)",
                (_now_ms(), recipient_id, phone, kind, level, title),
            )
        return self.sms_message(message_id)

    def update_sms_message(
        self,
        message_id: int,
        *,
        status: str,
        provider_id: str = "",
        error: str = "",
        attempts: int | None = None,
    ) -> dict[str, Any]:
        status = require_enum(status, "Status", {"pending", "scheduled", "sent", "failed", "unconfirmed"})
        provider_id = require_text(provider_id, "Provider ID", 120, required=False)
        error = require_text(error, "Error", 400, required=False)
        current = self.sms_message(message_id)
        next_attempts = (
            require_number(attempts, "Attempts", minimum=0, integer=True)
            if attempts is not None
            else int(current["attempts"]) + 1
        )
        with self.connect() as con:
            con.execute(
                "UPDATE sms_messages SET status = ?, provider_id = ?, error = ?, attempts = ? WHERE id = ?",
                (status, provider_id, error, int(next_attempts), message_id),
            )
        return self.sms_message(message_id)

    # ------------------------------------------------------------------- email

    @staticmethod
    def _email_recipient(row: Any) -> dict[str, Any]:
        return {**dict(row), "active": bool(row["active"])}

    def email_recipients(self, limit: int = 100) -> list[dict[str, Any]]:
        with self.connect() as con:
            rows = con.execute(
                "SELECT * FROM email_recipients ORDER BY id LIMIT ?", (max(1, min(limit, 200)),)
            ).fetchall()
        return [self._email_recipient(row) for row in rows]

    def email_recipient(self, recipient_id: int) -> dict[str, Any]:
        with self.connect() as con:
            row = con.execute("SELECT * FROM email_recipients WHERE id = ?", (recipient_id,)).fetchone()
        if row is None:
            raise KeyError(recipient_id)
        return self._email_recipient(row)

    def add_email_recipient(self, data: dict[str, Any]) -> dict[str, Any]:
        if not isinstance(data, dict):
            raise ValueError("Recipient must be an object.")
        allowed = {"name", "email", "active"}
        unknown = sorted(set(data) - allowed)
        if unknown:
            raise ValueError(f"Unknown recipient field(s): {', '.join(unknown)}.")
        name = require_text(data.get("name"), "Name", 60)
        email = require_email(data.get("email"), "Email address")
        active = require_bool(data.get("active", True), "Active")
        with self.connect() as con:
            recipient_id = con.insert_id(
                "INSERT INTO email_recipients (name, email, active, created_at) VALUES (?, ?, ?, ?)",
                (name, email, int(active), dt.datetime.now().isoformat(timespec="seconds")),
            )
        return self.email_recipient(recipient_id)

    def update_email_recipient(self, recipient_id: int, patch: dict[str, Any]) -> dict[str, Any]:
        if not isinstance(patch, dict):
            raise ValueError("Recipient update must be an object.")
        allowed = {"name", "email", "active"}
        unknown = sorted(set(patch) - allowed)
        if unknown:
            raise ValueError(f"Unknown recipient field(s): {', '.join(unknown)}.")
        current = self.email_recipient(recipient_id)
        name = require_text(patch["name"], "Name", 60) if "name" in patch else current["name"]
        email = require_email(patch["email"], "Email address") if "email" in patch else current["email"]
        active = require_bool(patch["active"], "Active") if "active" in patch else current["active"]
        with self.connect() as con:
            con.execute(
                "UPDATE email_recipients SET name = ?, email = ?, active = ? WHERE id = ?",
                (name, email, int(active), recipient_id),
            )
        return self.email_recipient(recipient_id)

    def delete_email_recipient(self, recipient_id: int) -> bool:
        with self.connect() as con:
            cur = con.execute("DELETE FROM email_recipients WHERE id = ?", (recipient_id,))
        return cur.rowcount > 0

    def email_messages(self, limit: int = 20) -> list[dict[str, Any]]:
        with self.connect() as con:
            rows = con.execute(
                "SELECT * FROM email_messages ORDER BY t DESC, id DESC LIMIT ?", (max(1, min(limit, 100)),)
            ).fetchall()
        return [dict(row) for row in rows]

    def email_message(self, message_id: int) -> dict[str, Any]:
        with self.connect() as con:
            row = con.execute("SELECT * FROM email_messages WHERE id = ?", (message_id,)).fetchone()
        if row is None:
            raise KeyError(message_id)
        return dict(row)

    def add_email_message(self, data: dict[str, Any]) -> dict[str, Any]:
        if not isinstance(data, dict):
            raise ValueError("Email message must be an object.")
        allowed = {"recipient_id", "email", "kind", "level", "title"}
        unknown = sorted(set(data) - allowed)
        if unknown:
            raise ValueError(f"Unknown email field(s): {', '.join(unknown)}.")
        recipient_id = data.get("recipient_id")
        if recipient_id is not None:
            recipient_id = require_number(recipient_id, "Recipient", minimum=1, integer=True)
        email = require_email(data.get("email"), "Email address")
        kind = require_enum(data.get("kind"), "Kind", {"alert", "test"}, default="alert")
        level = require_enum(data.get("level"), "Level", LEVELS, default="info")
        title = require_text(data.get("title"), "Title", 160, required=False)
        with self.connect() as con:
            message_id = con.insert_id(
                "INSERT INTO email_messages (t, recipient_id, email, kind, level, title, status, attempts) "
                "VALUES (?, ?, ?, ?, ?, ?, 'pending', 0)",
                (_now_ms(), recipient_id, email, kind, level, title),
            )
        return self.email_message(message_id)

    def update_email_message(
        self,
        message_id: int,
        *,
        status: str,
        provider_id: str = "",
        error: str = "",
        attempts: int | None = None,
    ) -> dict[str, Any]:
        status = require_enum(status, "Status", {"pending", "sent", "failed"})
        provider_id = require_text(provider_id, "Provider ID", 120, required=False)
        error = require_text(error, "Error", 400, required=False)
        current = self.email_message(message_id)
        next_attempts = (
            require_number(attempts, "Attempts", minimum=0, integer=True)
            if attempts is not None
            else int(current["attempts"]) + 1
        )
        with self.connect() as con:
            con.execute(
                "UPDATE email_messages SET status = ?, provider_id = ?, error = ?, attempts = ? WHERE id = ?",
                (status, provider_id, error, int(next_attempts), message_id),
            )
        return self.email_message(message_id)

    # -------------------------------------------------------------- inspections

    def inspections(self, limit: int = 50) -> list[dict[str, Any]]:
        with self.connect() as con:
            rows = con.execute("SELECT * FROM inspections ORDER BY t DESC LIMIT ?", (max(1, min(limit, 200)),)).fetchall()
        return [dict(r) for r in rows]

    def add_inspection(self, data: dict[str, Any]) -> dict[str, Any]:
        if not isinstance(data, dict):
            raise ValueError("Inspection must be an object.")
        allowed = {"level", "result", "signs", "note"}
        unknown = sorted(set(data) - allowed)
        if unknown:
            raise ValueError(f"Unknown inspection field(s): {', '.join(unknown)}.")
        level = require_enum(data.get("level"), "Level", LEVELS, default="info")
        result = require_text(data.get("result"), "Result", 160)
        signs = require_text(data.get("signs"), "Signs", 500, required=False)
        note = require_text(data.get("note"), "Note", 500, required=False)
        with self.connect() as con:
            inspection_id = con.insert_id(
                "INSERT INTO inspections (t, level, result, signs, note) VALUES (?, ?, ?, ?, ?)",
                (_now_ms(), level, result, signs, note),
            )
        with self.connect() as con:
            row = con.execute("SELECT * FROM inspections WHERE id = ?", (inspection_id,)).fetchone()
        return dict(row)

    # --------------------------------------------------------------- overrides

    def overrides(self) -> dict[str, str]:
        with self.connect() as con:
            rows = con.execute("SELECT actuator, mode FROM actuator_overrides").fetchall()
        return {r["actuator"]: r["mode"] for r in rows if r["mode"] in {"auto", "on", "off"}}

    def set_override(self, actuator: str, mode: str) -> None:
        with self.connect() as con:
            if mode == "auto":
                con.execute("DELETE FROM actuator_overrides WHERE actuator = ?", (actuator,))
            else:
                con.execute(
                    "INSERT INTO actuator_overrides (actuator, mode, updated_at) VALUES (?, ?, ?) "
                    "ON CONFLICT(actuator) DO UPDATE SET mode = excluded.mode, updated_at = excluded.updated_at",
                    (actuator, mode, dt.datetime.now().isoformat(timespec="seconds")),
                )

    # -------------------------------------------------------------------- rules

    def active_rule_crop(self) -> str:
        stored = self.config_value("rule_crop")
        return stored if stored in rules.CROPS else rules.CROPS[0]

    def set_active_rule_crop(self, crop: str) -> str:
        clean = rules.validate_crop(crop)
        self.set_config_value("rule_crop", clean)
        return clean

    def rule_profile(self, crop: str) -> dict[str, Any]:
        """Saved profile for one crop, or its built-in defaults."""
        clean = rules.validate_crop(crop)
        with self.connect() as con:
            row = con.execute(
                "SELECT rules, updated_at FROM rule_profiles WHERE crop = ?", (clean,)
            ).fetchone()
        if row is not None:
            try:
                parsed = json.loads(str(row["rules"]))
                validated = rules.validate_rules(parsed)
                return {"rules": validated, "is_default": False, "updated_at": str(row["updated_at"])}
            except (ValueError, TypeError):
                # A corrupt row is treated like an unsaved crop; defaults are safe.
                pass
        return {"rules": rules.default_rules(clean), "is_default": True, "updated_at": None}

    def save_rule_profile(self, crop: str, payload_rules: Any) -> dict[str, Any]:
        clean = rules.validate_crop(crop)
        validated = rules.validate_rules(payload_rules)
        updated_at = dt.datetime.now().isoformat(timespec="seconds")
        with self.connect() as con:
            con.execute(
                "INSERT INTO rule_profiles (crop, rules, updated_at) VALUES (?, ?, ?) "
                "ON CONFLICT(crop) DO UPDATE SET rules = excluded.rules, updated_at = excluded.updated_at",
                (clean, json.dumps(validated), updated_at),
            )
        return self.rule_profile(clean)

    def reset_rule_profile(self, crop: str) -> dict[str, Any]:
        clean = rules.validate_crop(crop)
        with self.connect() as con:
            con.execute("DELETE FROM rule_profiles WHERE crop = ?", (clean,))
        return self.rule_profile(clean)

    # ------------------------------------------------------------------- reset

    def reset_farm_data(self) -> None:
        """Reset farm operations data while preserving the team and login records."""
        with self.connect() as con:
            con.execute("DELETE FROM alerts")
            con.execute("DELETE FROM inspections")
            con.execute("DELETE FROM stock_items")
            con.execute("DELETE FROM settings")
            con.execute("DELETE FROM rule_profiles")
            con.execute("DELETE FROM app_config WHERE key = 'rule_crop'")
        self.seed()
