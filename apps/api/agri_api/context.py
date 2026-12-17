"""Accessors for the objects attached to the Flask app.

Kept in their own module so blueprints never import `agri_api` itself, which
would create a circular import with the application factory.
"""
from __future__ import annotations

from flask import Flask, current_app

from .config import Settings
from .live import LiveHub
from .services.auth import AuthService
from .services.cloudinary_store import CloudinaryStore
from .services.sampling import Runtime
from .services.sms import OpenSmsClient
from .services.store import Store


def get_settings(app: Flask | None = None) -> Settings:
    return (app or current_app).extensions["agri_settings"]


def get_store(app: Flask | None = None) -> Store:
    return (app or current_app).extensions["agri_store"]


def get_auth(app: Flask | None = None) -> AuthService:
    return (app or current_app).extensions["agri_auth"]


def get_runtime(app: Flask | None = None) -> Runtime:
    return (app or current_app).extensions["agri_runtime"]


def get_hub(app: Flask | None = None) -> LiveHub:
    return (app or current_app).extensions["agri_hub"]


def get_cloudinary(app: Flask | None = None) -> CloudinaryStore:
    return (app or current_app).extensions["agri_cloudinary"]


def get_sms(app: Flask | None = None) -> OpenSmsClient:
    return (app or current_app).extensions["agri_sms"]
