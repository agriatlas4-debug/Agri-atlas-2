"""Runtime configuration, read once from the environment.

Every setting has the same name as before the Flask migration (AGRI_*), so the
existing systemd unit and deployment notes keep working.
"""
from __future__ import annotations

import datetime as dt
import os
from dataclasses import dataclass, field
from pathlib import Path

# repo root: apps/api/agri_api/config.py -> apps/api/agri_api -> apps/api -> apps -> root
ROOT = Path(__file__).resolve().parents[3]
# The API owns its runtime store; keep it beside the app, not at the repo root.
# apps/api/agri_api/config.py -> agri_api -> api
API_ROOT = Path(__file__).resolve().parents[1]

# Load local .env files for development (real env vars always win).
try:
    from dotenv import load_dotenv

    load_dotenv(ROOT / ".env")
    load_dotenv(API_ROOT / ".env")
except Exception:
    pass


def _flag(name: str, default: bool = True) -> bool:
    return os.environ.get(name, "1" if default else "0").strip().lower() not in {"0", "false", "no", "off"}


def _csv(name: str, default: str) -> tuple[str, ...]:
    raw = os.environ.get(name, default)
    return tuple(part.strip() for part in raw.split(",") if part.strip())


@dataclass(frozen=True)
class Settings:
    root: Path = ROOT
    planting: dt.date = field(default_factory=lambda: dt.date.fromisoformat(os.environ.get("AGRI_PLANTING", "2026-08-10")))
    season: int = int(os.environ.get("AGRI_SEASON", "1"))
    port: int = int(os.environ.get("AGRI_PORT", "8000"))
    log_seconds: int = int(os.environ.get("AGRI_LOG_SECONDS", "300"))
    # Pi post cadence for the live feed (seconds). Frames update live
    # state/rules immediately; DB/CSV persistence is throttled to
    # log_seconds so the forecast history keeps its 5-minute cadence.
    post_seconds: int = field(default_factory=lambda: max(1, int(os.environ.get("AGRI_POST_SECONDS", "10"))))
    stream_seconds: float = max(0.2, float(os.environ.get("AGRI_STREAM_SECONDS", "1")))
    # WebSocket live feed (/api/ws). Off by default: waitress serves the API and
    # the dashboard reads the same frames over SSE. Set AGRI_WS=1 to opt in;
    # waitress cannot upgrade connections, so that also switches run.py to
    # threaded Werkzeug. Keep it off on the Pi unless you accept that trade.
    ws_enabled: bool = field(default_factory=lambda: _flag("AGRI_WS", False))
    control_token: str = os.environ.get("AGRI_CONTROL_TOKEN", "").strip()
    # Shared secret the Pi presents on POST /api/ingest. Empty = loopback only.
    ingest_token: str = os.environ.get("AGRI_INGEST_TOKEN", "").strip()
    # One-time code for the first administrator. Later invites are database-backed.
    bootstrap_invite: str = os.environ.get("AGRI_BOOTSTRAP_INVITE", "").strip()
    # Set to 1 when the API is served over HTTPS.
    session_cookie_secure: bool = field(default_factory=lambda: _flag("AGRI_COOKIE_SECURE", False))
    # Cross-site hosting (dashboard on Vercel, API on Railway under different
    # domains) needs "none"; browsers then require Secure, which api/auth.py
    # forces regardless of AGRI_COOKIE_SECURE.
    cookie_samesite: str = field(
        default_factory=lambda: (os.environ.get("AGRI_COOKIE_SAMESITE", "lax").strip().lower() or "lax")
    )
    # Age after which the dashboard calls the device offline (3 missed samples).
    stale_seconds: int = int(os.environ.get("AGRI_STALE_SECONDS", "900"))

    data_dir: Path = field(default_factory=lambda: API_ROOT / "data")
    db_path: Path = field(default_factory=lambda: API_ROOT / "data" / "agri-atlas.db")
    # Set to a libpq URL (postgresql://user:pass@host:5432/agri) to use
    # PostgreSQL. Empty keeps the single-file SQLite database, which is what the
    # laptop, the tests and a standalone Pi deployment run.
    database_url: str = os.environ.get("AGRI_DATABASE_URL", "").strip()
    # Keep running on SQLite when AGRI_DATABASE_URL is set but the server cannot
    # be reached. Set to 0 on a hosted deploy, where a silent fallback would
    # write to a filesystem the platform wipes on the next deploy.
    db_fallback: bool = field(default_factory=lambda: _flag("AGRI_DB_FALLBACK", True))

    csv_path: Path = field(default_factory=lambda: API_ROOT / "data" / "sensor_log.csv")
    model_dir: Path = field(default_factory=lambda: ROOT / "models")
    static_dir: Path = field(default_factory=lambda: ROOT / "apps" / "api" / "static_build")
    # Public URL of a dashboard hosted elsewhere (Vercel). When the API has no
    # local build, "/" redirects here instead of answering 404.
    dashboard_url: str = field(default_factory=lambda: os.environ.get("AGRI_DASHBOARD_URL", "").strip())

    # Password-reset email over SMTP. Leave smtp_host empty to disable
    # self-service reset; the dashboard then tells users to ask an administrator.
    smtp_host: str = os.environ.get("AGRI_SMTP_HOST", "").strip()
    smtp_port: int = int(os.environ.get("AGRI_SMTP_PORT", "587"))
    smtp_user: str = os.environ.get("AGRI_SMTP_USER", "").strip()
    smtp_password: str = os.environ.get("AGRI_SMTP_PASSWORD", "")
    smtp_from: str = os.environ.get("AGRI_SMTP_FROM", "").strip()
    # starttls (587), ssl (465) or none (local relay)
    smtp_security: str = os.environ.get("AGRI_SMTP_SECURITY", "starttls").strip().lower() or "starttls"
    # HTTPS transactional email (Resend). Preferred when set because hosted
    # platforms such as Railway block outbound SMTP on Free/Hobby/Trial plans.
    resend_api_key: str = os.environ.get("AGRI_RESEND_API_KEY", "").strip()
    # How long a reset link stays valid.
    reset_ttl_minutes: int = int(os.environ.get("AGRI_RESET_TTL_MINUTES", "30"))
    # Shared, DB-backed auth throttle: failures per key before a 429, and the
    # window they count in. Applies to sign-in, registration and password reset.
    auth_rate_limit: int = max(1, int(os.environ.get("AGRI_AUTH_RATE_LIMIT", "10")))
    auth_rate_window_seconds: int = max(60, int(os.environ.get("AGRI_AUTH_RATE_WINDOW_SECONDS", "900")))
    # Trusted reverse-proxy hops when reading X-Forwarded-For. 0 locally, 1 on
    # Railway; ProxyFix then uses the proxy's value instead of a client header.
    proxy_depth: int = max(0, min(5, int(os.environ.get("AGRI_PROXY_DEPTH", "0"))))

    cors_origins: tuple[str, ...] = field(default_factory=lambda: _csv("AGRI_CORS_ORIGINS", "http://localhost:3000,http://127.0.0.1:3000"))
    start_workers: bool = field(default_factory=lambda: _flag("AGRI_START_WORKERS", True))
    sensor_backend: str = os.environ.get("AGRI_NPK_BACKEND", "nano").strip().lower()

    # Optional Cloudinary storage for vision images (training dataset).
    cloudinary_cloud_name: str = os.environ.get("AGRI_CLOUDINARY_CLOUD_NAME", "").strip()
    cloudinary_api_key: str = os.environ.get("AGRI_CLOUDINARY_API_KEY", "").strip()
    cloudinary_api_secret: str = os.environ.get("AGRI_CLOUDINARY_API_SECRET", "").strip()
    cloudinary_folder: str = os.environ.get("AGRI_CLOUDINARY_FOLDER", "agri-atlas/vision").strip().strip("/")

    # OpenSMS gateway. The key is a secret and is never exposed by /api/health;
    # an empty key disables SMS without affecting the dashboard or alert log.
    opensms_api_key: str = os.environ.get("AGRI_OPENSMS_API_KEY", "").strip()
    opensms_base_url: str = (
        os.environ.get("AGRI_OPENSMS_BASE_URL", "https://opensms.dev").strip().rstrip("/") or "https://opensms.dev"
    )
    sms_timeout_seconds: float = max(1.0, min(30.0, float(os.environ.get("AGRI_SMS_TIMEOUT_SECONDS", "8"))))

    @property
    def csv_fields(self) -> list[str]:
        return CSV_FIELDS

    def ensure_dirs(self) -> None:
        self.data_dir.mkdir(parents=True, exist_ok=True)

    @property
    def cloudinary_enabled(self) -> bool:
        return bool(self.cloudinary_cloud_name and self.cloudinary_api_key and self.cloudinary_api_secret)

    @property
    def email_enabled(self) -> bool:
        return bool((self.resend_api_key or self.smtp_host) and (self.smtp_from or self.smtp_user))

    @property
    def email_provider(self) -> str | None:
        if not self.email_enabled:
            return None
        return "resend" if self.resend_api_key else "smtp"

    def as_public_dict(self) -> dict[str, object]:
        """Non-secret settings safe to expose on /api/health."""
        return {
            "planting": self.planting.isoformat(),
            "season": self.season,
            "log_seconds": self.log_seconds,
            "post_seconds": self.post_seconds,
            "stream_seconds": self.stream_seconds,
            "sensor_backend": self.sensor_backend,
            # Manual control is session-authenticated (non-viewer users).
            "manual_control_enabled": True,
            "device_stale_seconds": self.stale_seconds,
            "password_reset_email": self.email_enabled,
            "cloudinary_enabled": self.cloudinary_enabled,
            "sms_enabled": bool(self.opensms_api_key),
            "email_alerts_enabled": self.email_enabled,
            "email_provider": self.email_provider,
        }


# Column order of apps/api/data/sensor_log.csv and the readings table.
CSV_FIELDS = [
    "ts",
    "greenhouse",
    "day",
    "stage",
    "airTemp",
    "rh",
    "co2",
    "o2",
    "nh3",
    "gas",
    "soilTemp",
    "moist",
    "ph",
    "ec",
    "soilO2",
    "n",
    "p",
    "k",
    "fans",
    "dehum",
    "shade",
    "mist",
    "irrig",
    "drain",
    "rootcool",
    "acid",
    "alkali",
]

# Every channel the Pi may report. Mirrors @agri/contracts SENSOR_CHANNELS;
# ingest drops anything else so a typo cannot reach the database.
SENSOR_CHANNELS = [
    "airTemp",
    "rh",
    "co2",
    "o2",
    "nh3",
    "gas",
    "soilTemp",
    "moist",
    "ph",
    "ec",
    "soilO2",
    "n",
    "p",
    "k",
]
