"""Browser authentication and administrator-issued account invitations."""
from __future__ import annotations

import logging
from typing import Any
from urllib.parse import quote

from flask import Blueprint, g, jsonify, request

from ..config import Settings
from ..context import get_auth, get_settings, get_store
from ..services import mailer as mail
from ..services.auth import AUTH_COOKIE, SESSION_TTL, AuthError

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


@bp.get("/session")
def session_status() -> Any:
    account, csrf_token = get_auth().resolve_session(request.cookies.get(AUTH_COOKIE))
    response = jsonify({"ok": True, "authenticated": account is not None, "user": account, "csrfToken": csrf_token})
    response.headers["Cache-Control"] = "no-store"
    return response


@bp.post("/login")
def login() -> Any:
    auth = get_auth()
    remote = request.remote_addr or "unknown"
    if auth.login_throttle.limited(remote):
        return jsonify({"ok": False, "error": "Too many sign-in attempts. Try again in 15 minutes."}), 429
    try:
        payload = _body()
        identifier = payload.get("identifier")
        password = payload.get("password")
        account = auth.authenticate(identifier, password)
    except AuthError as exc:
        return jsonify({"ok": False, "error": str(exc)}), exc.status
    if account is None:
        auth.login_throttle.failed(remote)
        return jsonify({"ok": False, "error": "Invalid username/email or password."}), 401

    auth.login_throttle.succeeded(remote)
    session_token, csrf_token, _expires_at = auth.create_session(int(account["id"]))
    return _session_response({"ok": True, "authenticated": True, "user": account}, session_token, csrf_token)


@bp.post("/register")
def register() -> Any:
    auth = get_auth()
    throttle_key = f"register:{request.remote_addr or 'unknown'}"
    if auth.login_throttle.limited(throttle_key):
        return jsonify({"ok": False, "error": "Too many registration attempts. Try again in 15 minutes."}), 429
    try:
        account = auth.register(_body())
    except AuthError as exc:
        auth.login_throttle.failed(throttle_key)
        return jsonify({"ok": False, "error": str(exc)}), exc.status

    auth.login_throttle.succeeded(throttle_key)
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

    throttle_key = f"reset:{request.remote_addr or 'unknown'}"
    if auth.login_throttle.limited(throttle_key):
        return jsonify({"ok": False, "error": "Too many reset requests. Try again in 15 minutes."}), 429
    try:
        identifier = _body().get("identifier")
    except AuthError as exc:
        return jsonify({"ok": False, "error": str(exc)}), exc.status
    auth.login_throttle.failed(throttle_key)

    created = auth.create_password_reset(identifier)
    if created is not None:
        base = (settings.dashboard_url or request.host_url).rstrip("/")
        reset_url = f"{base}/reset-password/?token={quote(created['token'])}"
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
    try:
        payload = _body()
        auth.reset_password(payload.get("token"), payload.get("password"))
    except AuthError as exc:
        return jsonify({"ok": False, "error": str(exc)}), exc.status
    return jsonify({"ok": True})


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
