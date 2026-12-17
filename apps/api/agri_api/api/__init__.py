"""API blueprint registry."""
from __future__ import annotations

from flask import Flask

from . import actuators, auth, email, farm, forecast, health, ingest, model, plant_health, readings, rules, sms, vision


def register_blueprints(app: Flask) -> None:
    app.register_blueprint(auth.bp)
    app.register_blueprint(readings.bp)
    app.register_blueprint(ingest.bp)
    app.register_blueprint(actuators.bp)
    app.register_blueprint(forecast.bp)
    app.register_blueprint(vision.bp)
    app.register_blueprint(health.bp)
    app.register_blueprint(plant_health.bp)
    app.register_blueprint(model.bp)
    app.register_blueprint(model.bp_v1)
    app.register_blueprint(farm.bp)
    app.register_blueprint(rules.bp)
    app.register_blueprint(sms.bp)
    app.register_blueprint(email.bp)
