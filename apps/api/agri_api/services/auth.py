"""Password authentication, single-use invitations, and revocable browser sessions."""
from __future__ import annotations

import hashlib
import hmac
import json
import re
import secrets
from collections.abc import Mapping
from datetime import datetime, timedelta, timezone
from typing import Any

from flask import g, jsonify, redirect, request
from werkzeug.security import check_password_hash, generate_password_hash

from ..config import Settings
from . import db
from .store import Store

AUTH_COOKIE = "agri_session"
SESSION_TTL = 12 * 60 * 60
VALID_ROLES = {"Admin", "Agronomist", "Field operator", "Viewer", "Guest"}
READ_ONLY_ROLES = {"Viewer", "Guest"}
GUEST_TOKEN_TTL_HOURS = 7 * 24
GUEST_TOKEN_KEY = "guest_token"
GUEST_EMAIL = "guest@agri-atlas.local"
LOOPBACK = {"127.0.0.1", "::1", "localhost"}
_EMAIL = re.compile(r"^[^@\s]{1,128}@[^@\s]{1,190}\.[^@\s]{2,63}$")
_USERNAME = re.compile(r"^[a-z0-9._-]{3,24}$")
_DUMMY_PASSWORD_HASH = generate_password_hash("not-a-real-password", method="scrypt")


class AuthError(Exception):
    def __init__(self, message: str, status: int = 400, *, throttle: bool = False):
        super().__init__(message)
        self.status = status
        # True for a failed secret check (wrong password) that should count
        # toward the shared login throttle.
        self.throttle = throttle


def _valid_new_password(value: object) -> str:
    if not isinstance(value, str):
        raise AuthError("Password must be text.", 400)
    if len(value) < 12 or len(value) > 128:
        raise AuthError("Password must be between 12 and 128 characters.", 400)
    return value


def _now() -> datetime:
    return datetime.now(timezone.utc).replace(microsecond=0)


def _stamp(value: datetime | None = None) -> str:
    return (value or _now()).isoformat(timespec="seconds")


def _token_hash(value: str) -> str:
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


def throttle_key(kind: str, value: object) -> str:
    """Bound and hash a throttle identifier before it reaches the database."""
    text = str(value or "").strip().lower()[:320]
    return f"{kind}:{hashlib.sha256(text.encode('utf-8')).hexdigest()[:32]}"


def _normal_email(value: object) -> str:
    return str(value or "").strip().lower()


def _valid_email(value: str) -> bool:
    return bool(_EMAIL.fullmatch(value))


def _public_account(row: Mapping[str, Any]) -> dict[str, Any]:
    return {
        "id": int(row["id"]),
        "user_id": int(row["user_id"]),
        "name": str(row["name"]),
        "username": str(row["username"]),
        "email": str(row["email"]),
        "role": str(row["role"]),
        "active": bool(row["active"]),
    }


class LoginThrottle:
    """Shared, DB-backed brake against repeated auth attempts.

    The counter lives in ``auth_rate_limits`` so workers and restarts see the
    same failures. Keys are already hashed by :func:`throttle_key`; no raw IP,
    email or reset token is stored here.
    """

    def __init__(self, store: Store, limit: int = 10, window_seconds: int = 900):
        self.store = store
        self.limit = max(1, int(limit))
        self.window_seconds = max(60, int(window_seconds))

    def _cutoff(self) -> str:
        return _stamp(_now() - timedelta(seconds=self.window_seconds))

    def limited(self, key: str) -> bool:
        with self.store.connect() as con:
            row = con.execute(
                "SELECT attempts FROM auth_rate_limits WHERE key = ? AND window_start > ?",
                (key, self._cutoff()),
            ).fetchone()
        return row is not None and int(row["attempts"]) >= self.limit

    def failed(self, key: str) -> None:
        cutoff = self._cutoff()
        with self.store.connect() as con:
            con.lock_for_write()
            con.execute("DELETE FROM auth_rate_limits WHERE window_start <= ?", (cutoff,))
            row = con.execute("SELECT attempts FROM auth_rate_limits WHERE key = ?", (key,)).fetchone()
            if row is None:
                con.execute(
                    "INSERT INTO auth_rate_limits (key, attempts, window_start) VALUES (?, 1, ?)",
                    (key, _stamp()),
                )
            else:
                con.execute("UPDATE auth_rate_limits SET attempts = attempts + 1 WHERE key = ?", (key,))

    def succeeded(self, key: str) -> None:
        with self.store.connect() as con:
            con.execute("DELETE FROM auth_rate_limits WHERE key = ?", (key,))


class AuthService:
    def __init__(self, store: Store, settings: Settings):
        self.store = store
        self.settings = settings
        self.login_throttle = LoginThrottle(
            store, settings.auth_rate_limit, settings.auth_rate_window_seconds
        )

    @staticmethod
    def account_query() -> str:
        return (
            "SELECT a.id, a.user_id, a.username, a.email, a.password_hash, "
            "u.name, u.role, u.active "
            "FROM auth_accounts AS a JOIN users AS u ON u.id = a.user_id "
        )

    def account_id_for(self, identifier: object) -> int | None:
        """Resolve a login identifier to an account id for per-account throttling."""
        if not isinstance(identifier, str):
            return None
        login = identifier.strip().lower()
        if not login or len(login) > 320:
            return None
        with self.store.connect() as con:
            row = con.execute(
                self.account_query()
                + "WHERE (lower(a.username) = ? OR lower(a.email) = ?) LIMIT 1",
                (login, login),
            ).fetchone()
        return int(row["id"]) if row else None

    def account(self, account_id: int) -> dict[str, Any] | None:
        with self.store.connect() as con:
            row = con.execute(
                self.account_query() + "WHERE a.id = ?",
                (account_id,),
            ).fetchone()
        if row is None:
            return None
        return {**_public_account(row), "password_hash": str(row["password_hash"])}

    def public_account(self, account_id: int) -> dict[str, Any] | None:
        account = self.account(account_id)
        if account is None:
            return None
        account.pop("password_hash", None)
        return account

    def authenticate(self, identifier: object, password: object) -> dict[str, Any] | None:
        if not isinstance(identifier, str) or not isinstance(password, str):
            return None
        if len(identifier) > 320 or len(password) > 1024:
            return None
        login = identifier.strip().lower()
        secret = str(password or "")
        with self.store.connect() as con:
            row = con.execute(
                self.account_query()
                + "WHERE (lower(a.username) = ? OR lower(a.email) = ?) LIMIT 1",
                (login, login),
            ).fetchone()
        password_hash = str(row["password_hash"]) if row else _DUMMY_PASSWORD_HASH
        try:
            valid = check_password_hash(password_hash, secret)
        except (ValueError, TypeError):
            valid = False
        if not row or not valid or not bool(row["active"]):
            return None
        with self.store.connect() as con:
            con.execute(
                "UPDATE auth_accounts SET last_login_at = ? WHERE id = ?",
                (_stamp(), int(row["id"])),
            )
        return _public_account(row)

    def register(self, payload: dict[str, Any]) -> dict[str, Any]:
        labels = {
            "firstName": "First name",
            "lastName": "Last name",
            "username": "Username",
            "email": "Email",
            "inviteCode": "Invite code",
            "password": "Password",
        }
        raw: dict[str, str] = {}
        for key, label in labels.items():
            value = payload.get(key)
            if value is None:
                value = ""
            if not isinstance(value, str):
                raise AuthError(f"{label} must be text.")
            raw[key] = value
        first = raw["firstName"].strip()
        last = raw["lastName"].strip()
        if len(first) > 60 or len(last) > 60:
            raise AuthError("Names must be 60 characters or fewer.")
        name = " ".join(part for part in (first, last) if part)[:120]
        username = raw["username"].strip().lower()
        email = _normal_email(raw["email"])
        password = raw["password"]
        code = raw["inviteCode"].strip()
        if not first or not last:
            raise AuthError("Enter your first and last name.")
        if not _USERNAME.fullmatch(username):
            raise AuthError("Username must be 3–24 letters, numbers, dots, underscores or hyphens.")
        if not _valid_email(email):
            raise AuthError("Enter a valid email address.")
        if len(password) < 12 or len(password) > 128:
            raise AuthError("Password must be between 12 and 128 characters.")
        if not code or len(code) > 256:
            raise AuthError("Enter your invite code.")

        code_hash = _token_hash(code)
        now = _stamp()
        try:
            with self.store.connect() as con:
                con.lock_for_write()
                account_count = int(con.execute("SELECT COUNT(*) AS count FROM auth_accounts").fetchone()["count"])
                invite_id: int | None = None
                if account_count == 0:
                    # First account: a per-user invite_code in the users table
                    # wins; AGRI_BOOTSTRAP_INVITE is only a fallback for a
                    # brand-new deployment that has no code set yet.
                    row = con.execute(
                        "SELECT email, role FROM users WHERE invite_code = ?",
                        (code,),
                    ).fetchone()
                    if row is not None and _normal_email(str(row["email"])) == _normal_email(email):
                        role = str(row["role"])
                    else:
                        bootstrap = self.settings.bootstrap_invite
                        if not bootstrap:
                            raise AuthError(
                                "Registration is not configured. Ask the administrator to set an invite code.",
                                503,
                            )
                        if not hmac.compare_digest(code_hash, _token_hash(bootstrap)):
                            raise AuthError("Invite code is invalid, expired or already used.", 400)
                        role = "Admin"
                else:
                    invite = con.execute(
                        "SELECT id, email, role, expires_at, used_at, revoked_at "
                        "FROM auth_invites WHERE code_hash = ?",
                        (code_hash,),
                    ).fetchone()
                    if (
                        invite is not None
                        and invite["used_at"] is None
                        and invite["revoked_at"] is None
                        and str(invite["expires_at"]) > now
                        and _normal_email(invite["email"]) == _normal_email(email)
                    ):
                        invite_id = int(invite["id"])
                        role = str(invite["role"])
                    else:
                        row = con.execute(
                            "SELECT email, role FROM users WHERE invite_code = ?",
                            (code,),
                        ).fetchone()
                        if row is None or _normal_email(str(row["email"])) != _normal_email(email):
                            raise AuthError("Invite code is invalid, expired or already used.", 400)
                        invite_id = None
                        role = str(row["role"])

                duplicate = con.execute(
                    "SELECT 1 FROM auth_accounts "
                    "WHERE lower(username) = ? OR lower(email) = ? "
                    "OR lower(username) = ? OR lower(email) = ? LIMIT 1",
                    (username, username, email, email),
                ).fetchone()
                if duplicate:
                    raise AuthError("That username or email is already in use.", 409)

                profile = con.execute(
                    "SELECT id FROM users WHERE lower(email) = ? ORDER BY id LIMIT 1",
                    (email,),
                ).fetchone()
                if profile:
                    user_id = int(profile["id"])
                    con.execute(
                        "UPDATE users SET name = ?, role = ?, email = ?, active = 1 WHERE id = ?",
                        (name, role, email, user_id),
                    )
                else:
                    user_id = con.insert_id(
                        "INSERT INTO users (name, role, email, active) VALUES (?, ?, ?, 1)",
                        (name, role, email),
                    )

                password_hash = generate_password_hash(password, method="scrypt")
                account_id = con.insert_id(
                    "INSERT INTO auth_accounts (user_id, username, email, password_hash, created_at) "
                    "VALUES (?, ?, ?, ?, ?)",
                    (user_id, username, email, password_hash, now),
                )
                if invite_id is not None:
                    updated = con.execute(
                        "UPDATE auth_invites SET used_at = ? "
                        "WHERE id = ? AND used_at IS NULL AND revoked_at IS NULL",
                        (now, invite_id),
                    )
                    if updated.rowcount != 1:
                        raise AuthError("Invite code is invalid, expired or already used.", 400)
        except db.INTEGRITY_ERROR as exc:
            raise AuthError("That username or email is already in use.", 409) from exc

        account = self.public_account(account_id)
        if account is None:
            raise AuthError("Account could not be created.", 500)
        return account

    def create_session(self, account_id: int) -> tuple[str, str, str]:
        raw_session = secrets.token_urlsafe(32)
        raw_csrf = secrets.token_urlsafe(32)
        now = _now()
        expires = now + timedelta(seconds=SESSION_TTL)
        with self.store.connect() as con:
            con.execute("DELETE FROM auth_sessions WHERE expires_at <= ?", (_stamp(now),))
            con.execute(
                "INSERT INTO auth_sessions (token_hash, account_id, csrf_token, created_at, expires_at) "
                "VALUES (?, ?, ?, ?, ?)",
                (_token_hash(raw_session), account_id, raw_csrf, _stamp(now), _stamp(expires)),
            )
        return raw_session, raw_csrf, _stamp(expires)

    def resolve_session(self, raw_session: str | None) -> tuple[dict[str, Any] | None, str | None]:
        if not raw_session:
            return None, None
        session_hash = _token_hash(raw_session)
        with self.store.connect() as con:
            row = con.execute(
                "SELECT account_id, csrf_token, expires_at FROM auth_sessions WHERE token_hash = ?",
                (session_hash,),
            ).fetchone()
            if row is None:
                return None, None
            if str(row["expires_at"]) <= _stamp():
                con.execute("DELETE FROM auth_sessions WHERE token_hash = ?", (session_hash,))
                return None, None
            account = con.execute(
                self.account_query() + "WHERE a.id = ?",
                (int(row["account_id"]),),
            ).fetchone()
            if account is None or not bool(account["active"]):
                con.execute("DELETE FROM auth_sessions WHERE token_hash = ?", (session_hash,))
                return None, None
        return _public_account(account), str(row["csrf_token"])

    def csrf_valid(self, csrf_token: str | None, supplied: str | None) -> bool:
        if not csrf_token or not supplied or len(supplied) > 256:
            return False
        return hmac.compare_digest(csrf_token, supplied)

    def revoke_session(self, raw_session: str | None) -> None:
        if not raw_session:
            return
        with self.store.connect() as con:
            con.execute("DELETE FROM auth_sessions WHERE token_hash = ?", (_token_hash(raw_session),))

    def create_password_reset(self, identifier: object) -> dict[str, Any] | None:
        """Issue a single-use reset token for an active account, or None.

        Returns the raw token once; only its hash is stored. Any earlier
        outstanding reset for the same account is discarded.
        """
        if not isinstance(identifier, str):
            return None
        login = identifier.strip().lower()
        if not login or len(login) > 320:
            return None
        now = _now()
        ttl_minutes = max(5, min(self.settings.reset_ttl_minutes, 24 * 60))
        expires = now + timedelta(minutes=ttl_minutes)
        token = secrets.token_urlsafe(32)
        with self.store.connect() as con:
            con.lock_for_write()
            row = con.execute(
                self.account_query()
                + "WHERE (lower(a.username) = ? OR lower(a.email) = ?) AND u.active = 1 LIMIT 1",
                (login, login),
            ).fetchone()
            if row is None:
                return None
            con.execute("DELETE FROM auth_password_resets WHERE expires_at <= ?", (_stamp(now),))
            con.execute("DELETE FROM auth_password_resets WHERE account_id = ?", (int(row["id"]),))
            con.insert_id(
                "INSERT INTO auth_password_resets (account_id, token_hash, created_at, expires_at) "
                "VALUES (?, ?, ?, ?)",
                (int(row["id"]), _token_hash(token), _stamp(now), _stamp(expires)),
            )
        return {"token": token, "account": _public_account(row), "expires_at": _stamp(expires), "ttl_minutes": ttl_minutes}

    def reset_password(self, token: object, password: object) -> None:
        """Set a new password from a valid reset token and sign out every session."""
        if not isinstance(token, str) or not isinstance(password, str):
            raise AuthError("This reset link is invalid or has expired. Request a new one.", 400)
        raw = token.strip()
        secret = password
        if not raw or len(raw) > 512:
            raise AuthError("This reset link is invalid or has expired. Request a new one.", 400)
        if len(secret) < 12 or len(secret) > 128:
            raise AuthError("Password must be between 12 and 128 characters.", 400)
        now = _stamp()
        with self.store.connect() as con:
            con.lock_for_write()
            row = con.execute(
                "SELECT r.id, r.account_id, r.expires_at, r.used_at, u.active "
                "FROM auth_password_resets AS r "
                "JOIN auth_accounts AS a ON a.id = r.account_id "
                "JOIN users AS u ON u.id = a.user_id "
                "WHERE r.token_hash = ?",
                (_token_hash(raw),),
            ).fetchone()
            if (
                row is None
                or row["used_at"] is not None
                or str(row["expires_at"]) <= now
                or not bool(row["active"])
            ):
                raise AuthError("This reset link is invalid or has expired. Request a new one.", 400)
            account_id = int(row["account_id"])
            con.execute(
                "UPDATE auth_accounts SET password_hash = ? WHERE id = ?",
                (generate_password_hash(secret, method="scrypt"), account_id),
            )
            con.execute("UPDATE auth_password_resets SET used_at = ? WHERE id = ?", (now, int(row["id"])))
            con.execute(
                "DELETE FROM auth_password_resets WHERE account_id = ? AND id != ?",
                (account_id, int(row["id"])),
            )
            con.execute("DELETE FROM auth_sessions WHERE account_id = ?", (account_id,))

    def change_password(
        self,
        account_id: int,
        current_password: object,
        new_password: object,
        keep_session: str | None = None,
    ) -> None:
        """Change the signed-in account's password after verifying the current one.

        Other sessions for this account are signed out; the caller's own session
        (``keep_session``, the raw cookie value) stays valid. Outstanding reset
        links are discarded.
        """
        if not isinstance(current_password, str) or not isinstance(new_password, str):
            raise AuthError("Current and new password must be text.", 400)
        if len(current_password) > 1024:
            raise AuthError("Current password is incorrect.", 400, throttle=True)
        secret = _valid_new_password(new_password)
        with self.store.connect() as con:
            con.lock_for_write()
            row = con.execute(
                "SELECT a.id, a.password_hash, u.active FROM auth_accounts AS a "
                "JOIN users AS u ON u.id = a.user_id WHERE a.id = ?",
                (account_id,),
            ).fetchone()
            if row is None or not bool(row["active"]):
                raise AuthError("Account not found.", 404)
            current_hash = str(row["password_hash"])
            try:
                valid = check_password_hash(current_hash, current_password)
            except (ValueError, TypeError):
                valid = False
            if not valid:
                raise AuthError("Current password is incorrect.", 400, throttle=True)
            try:
                unchanged = check_password_hash(current_hash, secret)
            except (ValueError, TypeError):
                unchanged = False
            if unchanged:
                raise AuthError("Choose a password that is different from your current one.", 400)
            con.execute(
                "UPDATE auth_accounts SET password_hash = ? WHERE id = ?",
                (generate_password_hash(secret, method="scrypt"), account_id),
            )
            con.execute("DELETE FROM auth_password_resets WHERE account_id = ?", (account_id,))
            if keep_session:
                con.execute(
                    "DELETE FROM auth_sessions WHERE account_id = ? AND token_hash != ?",
                    (account_id, _token_hash(keep_session)),
                )
            else:
                con.execute("DELETE FROM auth_sessions WHERE account_id = ?", (account_id,))

    def reset_user_password(
        self, user_id: int, new_password: object, keep_session: str | None = None
    ) -> dict[str, Any]:
        """Administrator sets a new password for a team member's login account.

        Every session for that account is signed out, except the caller's own
        session when the administrator is resetting their own password.
        """
        secret = _valid_new_password(new_password)
        password_hash = generate_password_hash(secret, method="scrypt")
        with self.store.connect() as con:
            con.lock_for_write()
            profile = con.execute("SELECT id FROM users WHERE id = ?", (user_id,)).fetchone()
            if profile is None:
                raise AuthError("Team member not found.", 404)
            account = con.execute(
                "SELECT id FROM auth_accounts WHERE user_id = ?", (user_id,)
            ).fetchone()
            if account is None:
                raise AuthError("This team member does not have a login account yet.", 400)
            account_id = int(account["id"])
            con.execute(
                "UPDATE auth_accounts SET password_hash = ? WHERE id = ?",
                (password_hash, account_id),
            )
            con.execute("DELETE FROM auth_password_resets WHERE account_id = ?", (account_id,))
            if keep_session:
                con.execute(
                    "DELETE FROM auth_sessions WHERE account_id = ? AND token_hash != ?",
                    (account_id, _token_hash(keep_session)),
                )
            else:
                con.execute("DELETE FROM auth_sessions WHERE account_id = ?", (account_id,))
        return {"ok": True, "user_id": user_id}

    def device_authorized(self) -> bool:
        token = self.store.configured_ingest_token(self.settings.ingest_token)
        if token:
            supplied = request.headers.get("X-Agri-Device-Token", "")
            return hmac.compare_digest(supplied, token)
        return (request.remote_addr or "") in LOOPBACK

    # ------------------------------------------------------------ guest access

    def _guest_token_record(self) -> dict[str, Any] | None:
        raw = self.store.config_value(GUEST_TOKEN_KEY)
        if not raw:
            return None
        try:
            data = json.loads(raw)
        except (TypeError, ValueError):
            return None
        if not isinstance(data, dict) or not isinstance(data.get("hash"), str):
            return None
        return data

    def guest_token_status(self) -> dict[str, Any]:
        record = self._guest_token_record()
        if record is None or str(record.get("expires_at", "")) <= _stamp():
            return {"configured": False, "expires_at": None}
        return {"configured": True, "expires_at": str(record["expires_at"])}

    def create_guest_token(self, *, shared_by: dict[str, Any] | None = None) -> dict[str, Any]:
        """Issue a fresh read-only guest token; the previous one stops working."""
        token = secrets.token_urlsafe(32)
        now = _now()
        expires = now + timedelta(hours=GUEST_TOKEN_TTL_HOURS)
        record: dict[str, Any] = {
            "hash": _token_hash(token),
            "created_at": _stamp(now),
            "expires_at": _stamp(expires),
        }
        if shared_by is not None:
            record["shared_by"] = {
                "name": str(shared_by.get("name") or "").strip()[:120],
                "email": str(shared_by.get("email") or "").strip()[:320],
            }
        self.store.set_config_value(GUEST_TOKEN_KEY, json.dumps(record))
        return {"token": token, "expires_at": _stamp(expires)}

    def revoke_guest_token(self) -> None:
        """Clear the guest token and sign out every active Guest session."""
        self.store.set_config_value(GUEST_TOKEN_KEY, None)
        with self.store.connect() as con:
            con.execute(
                "DELETE FROM auth_sessions WHERE account_id IN "
                "(SELECT id FROM auth_accounts WHERE lower(email) = ?)",
                (GUEST_EMAIL,),
            )

    def _guest_account(self) -> dict[str, Any]:
        """The single Guest role account that guest tokens sign in to.

        Created lazily with an unusable random password: guests only ever enter
        through a token, never through the password sign-in form.
        """
        query = self.account_query()
        with self.store.connect() as con:
            row = con.execute(query + "WHERE lower(a.email) = ? LIMIT 1", (GUEST_EMAIL,)).fetchone()
            if row is not None:
                if str(row["role"]) != "Guest" or not bool(row["active"]):
                    con.execute(
                        "UPDATE users SET role = 'Guest', active = 1 WHERE id = ?",
                        (int(row["user_id"]),),
                    )
                    row = con.execute(query + "WHERE a.id = ?", (int(row["id"]),)).fetchone()
                return _public_account(row)
        try:
            with self.store.connect() as con:
                con.lock_for_write()
                row = con.execute(query + "WHERE lower(a.email) = ? LIMIT 1", (GUEST_EMAIL,)).fetchone()
                if row is None:
                    now = _stamp()
                    user_id = con.insert_id(
                        "INSERT INTO users (name, role, email, active) VALUES (?, 'Guest', ?, 1)",
                        ("Guest visitor", GUEST_EMAIL),
                    )
                    username = "guest"
                    taken = con.execute(
                        "SELECT 1 FROM auth_accounts WHERE lower(username) = ? LIMIT 1",
                        (username,),
                    ).fetchone()
                    if taken is not None:
                        username = f"guest-{secrets.token_hex(3)}"
                    password_hash = generate_password_hash(secrets.token_urlsafe(32), method="scrypt")
                    account_id = con.insert_id(
                        "INSERT INTO auth_accounts (user_id, username, email, password_hash, created_at) "
                        "VALUES (?, ?, ?, ?, ?)",
                        (user_id, username, GUEST_EMAIL, password_hash, now),
                    )
                    row = con.execute(query + "WHERE a.id = ?", (account_id,)).fetchone()
        except db.INTEGRITY_ERROR:
            # Another request created the Guest account first; reuse it.
            with self.store.connect() as con:
                row = con.execute(query + "WHERE lower(a.email) = ? LIMIT 1", (GUEST_EMAIL,)).fetchone()
            if row is None:
                raise AuthError("Could not prepare guest access.", 500)
        return _public_account(row)

    def _validate_guest_token(self, token: object) -> dict[str, Any]:
        """Return the stored token record when ``token`` is valid and unexpired."""
        if not isinstance(token, str):
            raise AuthError("This guest link is invalid or has expired.", 401)
        raw = token.strip()
        if not raw or len(raw) > 512:
            raise AuthError("This guest link is invalid or has expired.", 401)
        record = self._guest_token_record()
        if (
            record is None
            or str(record.get("expires_at", "")) <= _stamp()
            or not hmac.compare_digest(str(record["hash"]), _token_hash(raw))
        ):
            raise AuthError("This guest link is invalid or has expired.", 401)
        return record

    def guest_login(self, token: object) -> dict[str, Any]:
        """Return the Guest account for a valid, unexpired guest token."""
        self._validate_guest_token(token)
        return self._guest_account()

    def guest_token_details(self, token: object) -> dict[str, Any]:
        """Public share-page details for a valid guest token (no session created)."""
        record = self._validate_guest_token(token)
        shared_by = record.get("shared_by")
        if not isinstance(shared_by, dict):
            shared_by = None
        return {
            "user": self._guest_account(),
            "created_at": str(record.get("created_at") or "") or None,
            "expires_at": str(record.get("expires_at") or ""),
            "shared_by": shared_by,
        }

    def create_invite(self, *, email: object, role: object, created_by: int) -> dict[str, Any]:
        if not isinstance(email, str) or not isinstance(role, str):
            raise AuthError("Enter a valid email address and choose a valid account role.")
        normalized_email = _normal_email(email)
        role_name = role.strip()
        if not _valid_email(normalized_email):
            raise AuthError("Enter a valid email address.")
        if role_name not in VALID_ROLES:
            raise AuthError("Choose a valid account role.")
        code = secrets.token_urlsafe(24)
        now = _now()
        expires = now + timedelta(days=7)
        try:
            with self.store.connect() as con:
                con.lock_for_write()
                account = con.execute(
                    "SELECT 1 FROM auth_accounts WHERE lower(email) = ? LIMIT 1",
                    (normalized_email,),
                ).fetchone()
                if account:
                    raise AuthError("An account already uses that email address.", 409)
                pending = con.execute(
                    "SELECT 1 FROM auth_invites WHERE lower(email) = ? AND used_at IS NULL "
                    "AND revoked_at IS NULL AND expires_at > ? LIMIT 1",
                    (normalized_email, _stamp(now)),
                ).fetchone()
                if pending:
                    raise AuthError("An active invite already exists for that email.", 409)
                invite_id = con.insert_id(
                    "INSERT INTO auth_invites (email, role, code_hash, created_by, created_at, expires_at) "
                    "VALUES (?, ?, ?, ?, ?, ?)",
                    (normalized_email, role_name, _token_hash(code), created_by, _stamp(now), _stamp(expires)),
                )
        except db.INTEGRITY_ERROR as exc:
            raise AuthError("An active invite already exists for that email.", 409) from exc
        return {
            "code": code,
            "invite": {
                "id": invite_id,
                "email": normalized_email,
                "role": role_name,
                "created_at": _stamp(now),
                "expires_at": _stamp(expires),
            },
        }

    def invites(self) -> list[dict[str, Any]]:
        with self.store.connect() as con:
            rows = con.execute(
                "SELECT id, email, role, created_at, expires_at, used_at, revoked_at "
                "FROM auth_invites WHERE used_at IS NULL AND revoked_at IS NULL AND expires_at > ? ORDER BY id DESC",
                (_stamp(),),
            ).fetchall()
        return [dict(row) for row in rows]

    def revoke_invite(self, invite_id: int) -> bool:
        with self.store.connect() as con:
            cur = con.execute(
                "UPDATE auth_invites SET revoked_at = ? "
                "WHERE id = ? AND used_at IS NULL AND revoked_at IS NULL",
                (_stamp(), invite_id),
            )
        return cur.rowcount > 0

    def active_admin_count(self) -> int:
        with self.store.connect() as con:
            return int(
                con.execute(
                    "SELECT COUNT(*) AS count FROM auth_accounts AS a JOIN users AS u ON u.id = a.user_id "
                    "WHERE u.active = 1 AND u.role = 'Admin'"
                ).fetchone()["count"]
            )

    def is_last_admin(self, profile_id: int) -> bool:
        with self.store.connect() as con:
            row = con.execute(
                "SELECT 1 FROM auth_accounts AS a JOIN users AS u ON u.id = a.user_id "
                "WHERE u.id = ? AND u.active = 1 AND u.role = 'Admin' LIMIT 1",
                (profile_id,),
            ).fetchone()
        return row is not None and self.active_admin_count() <= 1


def register_auth_guards(app) -> None:
    """Protect browser APIs and exported dashboard pages while preserving device auth."""
    service: AuthService = app.extensions["agri_auth"]

    @app.before_request
    def _require_auth_for_browser_routes():
        if request.method == "OPTIONS":
            return None

        path = request.path.rstrip("/") or "/"
        if path in {"/api/ingest", "/api/vision/result", "/api/vision/request/pending", "/api/health"}:
            # Device-token checks stay inside the ingest/vision handlers.
            # /api/health is the uptime probe (Railway, systemd, Uptime Kuma);
            # it exposes only redacted status, so it must answer without a session.
            return None

        if path.startswith("/api/auth/"):
            if path in {"/api/auth/session"}:
                return None
            if path == "/api/auth/guest-details" and request.method in {"GET", "HEAD"}:
                # The share page validates the guest token inside the handler.
                return None
            if path in {
                "/api/auth/login",
                "/api/auth/register",
                "/api/auth/guest",
                "/api/auth/forgot-password",
                "/api/auth/reset-password",
            }:
                if not _origin_allowed(service.settings):
                    return jsonify({"ok": False, "error": "Request origin is not allowed."}), 403
                return None

            account, csrf_token = service.resolve_session(request.cookies.get(AUTH_COOKIE))
            if account is None:
                return jsonify({"ok": False, "error": "Sign in to continue."}), 401
            g.auth_user = account
            if request.method not in {"GET", "HEAD"} and not service.csrf_valid(
                csrf_token, request.headers.get("X-Agri-CSRF-Token")
            ):
                return jsonify({"ok": False, "error": "Your session expired. Refresh and try again."}), 403
            if (
                path.startswith("/api/auth/invites")
                or path.startswith("/api/auth/device-token")
                or path.startswith("/api/auth/guest-token")
                or path.startswith("/api/auth/users/")
            ) and account["role"] != "Admin":
                return jsonify({"ok": False, "error": "Administrator access is required."}), 403
            return None

        if path.startswith("/api/"):
            account, csrf_token = service.resolve_session(request.cookies.get(AUTH_COOKIE))
            if account is None:
                return jsonify({"ok": False, "error": "Sign in to continue."}), 401
            g.auth_user = account
            if request.method not in {"GET", "HEAD"}:
                if not service.csrf_valid(csrf_token, request.headers.get("X-Agri-CSRF-Token")):
                    return jsonify({"ok": False, "error": "Your session expired. Refresh and try again."}), 403
                if account["role"] in READ_ONLY_ROLES:
                    return jsonify({"ok": False, "error": "This account has read-only access."}), 403
            if (path == "/api/users" or path.startswith("/api/users/") or path == "/api/reset") and account["role"] != "Admin":
                return jsonify({"ok": False, "error": "Administrator access is required."}), 403
            return None

        if path.startswith("/_next/") or path in {"/favicon.svg", "/greenhouse-auth.jpg", "/robots.txt"}:
            return None

        if path in {"/", "/landing"}:
            # The exported index.html is the public landing page: no session
            # needed, logged-in or not. A hosted API has no dashboard of its
            # own, so it sends visitors to the configured dashboard first.
            if path == "/" and service.settings.dashboard_url:
                return redirect(service.settings.dashboard_url)
            return None

        if request.path.endswith(".html") and request.path.count("/") == 1:
            # Legacy pre-Next links (/index.html, /overview.html, …) never serve
            # a page: web.static_or_page answers with a 302 to the clean URL,
            # which is guarded on the following request. So the redirect itself
            # must be reachable without a session — otherwise an anonymous
            # visitor following an old link sees the sign-in form. Deeper paths
            # (/monitoring/index.html) are exported pages and stay guarded.
            return None

        if path in {"/auth/sign-in", "/auth/create-account", "/auth/forgot-password", "/auth/reset-password"}:
            if service.resolve_session(request.cookies.get(AUTH_COOKIE))[0] is not None:
                return redirect("/overview")
            return None

        if path in {"/guest", "/share/link"}:
            # The guest landing and share pages exchange/look up a link token
            # in the browser, so they must load before a session exists.
            return None

        if service.resolve_session(request.cookies.get(AUTH_COOKIE))[0] is None:
            return redirect("/auth/sign-in/")
        return None


def _origin_allowed(settings: Settings) -> bool:
    origin = request.headers.get("Origin", "").rstrip("/")
    if not origin:
        return False
    if origin in {value.rstrip("/") for value in settings.cors_origins}:
        return True
    return origin == request.host_url.rstrip("/")
