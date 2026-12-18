"""Browser authentication and administrator-issued account invitations."""
from __future__ import annotations

import logging
from typing import Any
from urllib.parse import quote

from flask import Blueprint, g, jsonify, request

from ..config import Settings
from ..context import get_auth, get_settings, get_store
from ..services import mailer as mail
from ..services.auth import AUTH_COOKIE, SESSION_TTL, AuthError, throttle_key

bp = Blueprint("auth", __name__, url_prefix="/api/auth")


def _cookie_flags(settings: Settings) -> tuple[bool, str]:
    """(secure, samesite) for the session cookie.

    SameSite=None is only honoured on Secure cookies, so crossing sites forces
    Secure on even when AGRI_COOKIE_SECURE is unset.
    """
    same_site = settings.cookie_samesite if settings.cookie_samesite in {"lax", "strict", "none"} else "lax"
    return (settings.session_cookie_secure or same_site == "none"), same_site


def _session_response(payload: dict[str, Any], session_token: str, csrf_token: str) -> Any:
    settings: Settings = get_settings()
    secure, same_site = _cookie_flags(settings)
    response = jsonify({**payload, "csrfToken": csrf_token})
    response.set_cookie(
        AUTH_COOKIE,
        session_token,
        max_age=SESSION_TTL,
        httponly=True,
        secure=secure,
        samesite=same_site,
        path="/",
    )
    response.headers["Cache-Control"] = "no-store"
    return response


def _body() -> dict[str, Any]:
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        raise AuthError("Expected a JSON object body.")
    return data


def _client_ip() -> str:
    """Trusted client IP. ProxyFix resolves X-Forwarded-For when configured."""
    return request.remote_addr or "unknown"


def _record_failure(auth: Any, *keys: str) -> None:
    for key in keys:
        if key:
            auth.login_throttle.failed(key)


def _clear_failures(auth: Any, *keys: str) -> None:
    for key in keys:
        if key:
            auth.login_throttle.succeeded(key)


@bp.get("/session")
def session_status() -> Any:
    account, csrf_token = get_auth().resolve_session(request.cookies.get(AUTH_COOKIE))
    response = jsonify({"ok": True, "authenticated": account is not None, "user": account, "csrfToken": csrf_token})
    response.headers["Cache-Control"] = "no-store"
    return response


@bp.post("/login")
def login() -> Any:
    auth = get_auth()
    ip_key = throttle_key("login-ip", _client_ip())
    if auth.login_throttle.limited(ip_key):
        return jsonify({"ok": False, "error": "Too many sign-in attempts. Try again later."}), 429
    try:
        payload = _body()
        identifier = payload.get("identifier")
        account_id = auth.account_id_for(identifier)
        account_key = throttle_key("login-account", account_id if account_id is not None else identifier)
        if auth.login_throttle.limited(account_key):
            return jsonify({"ok": False, "error": "Too many sign-in attempts. Try again later."}), 429
        account = auth.authenticate(identifier, payload.get("password"))
    except AuthError as exc:
        _record_failure(auth, ip_key)
        return jsonify({"ok": False, "error": str(exc)}), exc.status
    if account is None:
        _record_failure(auth, ip_key, account_key)
        return jsonify({"ok": False, "error": "Invalid username/email or password."}), 401

    _clear_failures(auth, ip_key, account_key)
    session_token, csrf_token, _expires_at = auth.create_session(int(account["id"]))
    return _session_response({"ok": True, "authenticated": True, "user": account}, session_token, csrf_token)


@bp.post("/guest")
def guest_login() -> Any:
    """Exchange a shared guest token for a read-only Guest session."""
    auth = get_auth()
    ip_key = throttle_key("guest-ip", _client_ip())
    if auth.login_throttle.limited(ip_key):
        return jsonify({"ok": False, "error": "Too many sign-in attempts. Try again later."}), 429
    token_key = ""
    try:
        payload = _body()
        token = payload.get("token")
        if isinstance(token, str) and token.strip():
            token_key = throttle_key("guest-token", token)
            if auth.login_throttle.limited(token_key):
                return jsonify({"ok": False, "error": "Too many sign-in attempts. Try again later."}), 429
        account = auth.guest_login(token)
    except AuthError as exc:
        _record_failure(auth, ip_key, token_key)
        return jsonify({"ok": False, "error": str(exc)}), exc.status
    _clear_failures(auth, ip_key, token_key)
    session_token, csrf_token, _expires_at = auth.create_session(int(account["id"]))
    return _session_response({"ok": True, "authenticated": True, "user": account}, session_token, csrf_token)


@bp.get("/guest-details")
def guest_details() -> Any:
    """Validated guest-account details for the public /share/link page."""
    token = request.args.get("token")
    if not isinstance(token, str) or not token.strip():
        return jsonify({"ok": False, "error": "Guest access token is required."}), 400
    try:
        details = get_auth().guest_token_details(token)
    except AuthError as exc:
        return jsonify({"ok": False, "error": str(exc)}), exc.status
    return jsonify({"ok": True, **details})


@bp.route("/guest-token", methods=["GET", "POST", "DELETE"])
def guest_token() -> Any:
    """Admin-only management of the read-only guest access token."""
    auth = get_auth()
    if g.auth_user["role"] != "Admin":
        return jsonify({"ok": False, "error": "Administrator access is required."}), 403
    if request.method == "GET":
        return jsonify({"ok": True, **auth.guest_token_status()})
    if request.method == "DELETE":
        auth.revoke_guest_token()
        return jsonify({"ok": True, **auth.guest_token_status()})
    if request.get_json(silent=True) is not None and not isinstance(request.get_json(silent=True), dict):
        return jsonify({"ok": False, "error": "Expected a JSON object body."}), 400
    created = auth.create_guest_token(
        shared_by={
            "name": g.auth_user.get("name"),
            "email": g.auth_user.get("email"),
        }
    )
    return jsonify({"ok": True, **created}), 201


@bp.post("/register")
def register() -> Any:
    auth = get_auth()
    ip_key = throttle_key("register-ip", _client_ip())
    if auth.login_throttle.limited(ip_key):
        return jsonify({"ok": False, "error": "Too many registration attempts. Try again later."}), 429
    email_key = ""
    try:
        payload = _body()
        email_key = throttle_key("register-email", payload.get("email"))
        if auth.login_throttle.limited(email_key):
            return jsonify({"ok": False, "error": "Too many registration attempts. Try again later."}), 429
        account = auth.register(payload)
    except AuthError as exc:
        _record_failure(auth, ip_key, email_key)
        return jsonify({"ok": False, "error": str(exc)}), exc.status

    _clear_failures(auth, ip_key, email_key)
    session_token, csrf_token, _expires_at = auth.create_session(int(account["id"]))
    return _session_response({"ok": True, "authenticated": True, "user": account}, session_token, csrf_token), 201


@bp.post("/logout")
def logout() -> Any:
    get_auth().revoke_session(request.cookies.get(AUTH_COOKIE))
    settings: Settings = get_settings()
    response = jsonify({"ok": True})
    secure, same_site = _cookie_flags(settings)
    response.delete_cookie(
        AUTH_COOKIE,
        path="/",
        httponly=True,
        secure=secure,
        samesite=same_site,
    )
    response.headers["Cache-Control"] = "no-store"
    return response


@bp.post("/forgot-password")
def forgot_password() -> Any:
    """Email a single-use reset link. The response never reveals whether the account exists."""
    auth = get_auth()
    settings: Settings = get_settings()
    if not mail.email_configured(settings):
        return (
            jsonify(
                {
                    "ok": False,
                    "error": "Password reset email is not configured. Ask your farm administrator to reset your password.",
                }
            ),
            503,
        )

    # Only the IP is counted here: an attacker who knows someone's email must
    # not be able to burn a victim-specific counter and block their reset.
    # Token use is still throttled per token in /reset-password below.
    ip_key = throttle_key("reset-request-ip", _client_ip())
    if auth.login_throttle.limited(ip_key):
        return jsonify({"ok": False, "error": "Too many reset requests. Try again later."}), 429
    try:
        identifier = _body().get("identifier")
    except AuthError as exc:
        _record_failure(auth, ip_key)
        return jsonify({"ok": False, "error": str(exc)}), exc.status
    _record_failure(auth, ip_key)

    created = auth.create_password_reset(identifier)
    if created is not None:
        base = (settings.dashboard_url or request.host_url).rstrip("/")
        reset_url = f"{base}/auth/reset-password/?token={quote(created['token'])}"
        try:
            mail.send_password_reset(settings, created["account"]["email"], reset_url, int(created["ttl_minutes"]))
        except mail.MailError:
            # Delivery failures stay invisible to the caller so the endpoint
            # cannot be used to probe which addresses have accounts.
            logging.exception("could not send password reset email")
    return jsonify(
        {
            "ok": True,
            "message": "If that account has an email on file, a reset link is on its way. Check your inbox and spam folder.",
        }
    )


@bp.post("/reset-password")
def reset_password() -> Any:
    auth = get_auth()
    ip_key = throttle_key("reset-use-ip", _client_ip())
    if auth.login_throttle.limited(ip_key):
        return jsonify({"ok": False, "error": "Too many reset attempts. Try again later."}), 429
    token_key = ""
    try:
        payload = _body()
        token = payload.get("token")
        token_key = throttle_key("reset-token", token)
        if auth.login_throttle.limited(token_key):
            return jsonify({"ok": False, "error": "Too many reset attempts. Try again later."}), 429
        auth.reset_password(token, payload.get("password"))
    except AuthError as exc:
        _record_failure(auth, ip_key, token_key)
        return jsonify({"ok": False, "error": str(exc)}), exc.status
    _clear_failures(auth, ip_key, token_key)
    return jsonify({"ok": True})


@bp.post("/change-password")
def change_password() -> Any:
    """Signed-in account changes its own password (current password required)."""
    auth = get_auth()
    account = g.auth_user
    ip_key = throttle_key("change-password-ip", _client_ip())
    account_key = throttle_key("change-password-account", account["id"])
    if auth.login_throttle.limited(ip_key) or auth.login_throttle.limited(account_key):
        return jsonify({"ok": False, "error": "Too many password attempts. Try again later."}), 429
    try:
        payload = _body()
        auth.change_password(
            int(account["id"]),
            payload.get("currentPassword"),
            payload.get("newPassword"),
            keep_session=request.cookies.get(AUTH_COOKIE),
        )
    except AuthError as exc:
        if exc.throttle:
            _record_failure(auth, ip_key, account_key)
        return jsonify({"ok": False, "error": str(exc)}), exc.status
    _clear_failures(auth, ip_key, account_key)
    return jsonify({"ok": True})


@bp.post("/users/<int:user_id>/password")
def reset_user_password(user_id: int) -> Any:
    """Administrator sets a new password for a team member's login account."""
    auth = get_auth()
    try:
        payload = _body()
        result = auth.reset_user_password(
            user_id,
            payload.get("newPassword"),
            keep_session=request.cookies.get(AUTH_COOKIE),
        )
    except AuthError as exc:
        return jsonify({"ok": False, "error": str(exc)}), exc.status
    return jsonify(result)


@bp.route("/invites", methods=["GET", "POST"])
def invitations() -> Any:
    auth = get_auth()
    if request.method == "GET":
        return jsonify(auth.invites())
    try:
        payload = _body()
        created = auth.create_invite(
            email=payload.get("email"),
            role=payload.get("role"),
            created_by=int(g.auth_user["id"]),
        )
    except AuthError as exc:
        return jsonify({"ok": False, "error": str(exc)}), exc.status
    return jsonify({"ok": True, **created}), 201


@bp.delete("/invites/<int:invite_id>")
def revoke_invitation(invite_id: int) -> Any:
    if not get_auth().revoke_invite(invite_id):
        return jsonify({"ok": False, "error": "Invite not found or already used."}), 404
    return jsonify({"ok": True, "id": invite_id})


@bp.get("/device-token")
def device_token_status() -> Any:
    settings: Settings = get_settings()
    return jsonify({"ok": True, **get_store().ingest_token_status(settings.ingest_token)})


@bp.post("/device-token/rotate")
def rotate_device_token() -> Any:
    token = get_store().rotate_ingest_token()
    return jsonify({"ok": True, "configured": True, "source": "database", "token": token})


@bp.post("/device-token/clear")
def clear_device_token() -> Any:
    settings: Settings = get_settings()
    get_store().clear_ingest_token()
    return jsonify({"ok": True, **get_store().ingest_token_status(settings.ingest_token)})
