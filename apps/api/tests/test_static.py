from pathlib import Path

import pytest


@pytest.fixture
def static_site(app) -> Path:
    root: Path = app.extensions["agri_settings"].static_dir
    (root / "_next" / "static").mkdir(parents=True)
    (root / "_next" / "static" / "app.js").write_text("console.log(1)", encoding="utf-8")
    (root / "index.html").write_text("<h1>overview</h1>", encoding="utf-8")
    (root / "monitoring").mkdir()
    (root / "monitoring" / "index.html").write_text("<h1>monitoring</h1>", encoding="utf-8")
    (root / "404.html").write_text("<h1>missing</h1>", encoding="utf-8")
    return root


def test_index_is_served(client, static_site):
    response = client.get("/")
    assert response.status_code == 200
    assert b"overview" in response.data
    assert response.headers["Cache-Control"] == "no-cache"


def test_overview_clean_url_serves_the_dashboard_home(client, static_site):
    (static_site / "overview").mkdir()
    (static_site / "overview" / "index.html").write_text("<h1>dashboard home</h1>", encoding="utf-8")
    response = client.get("/overview")
    assert response.status_code == 200
    assert b"dashboard home" in response.data


def test_clean_url_serves_the_exported_directory_index(client, static_site):
    response = client.get("/monitoring")
    assert response.status_code == 200
    assert b"monitoring" in response.data


def test_trailing_slash_form_also_works(client, static_site):
    assert client.get("/monitoring/").status_code == 200


def test_next_assets_are_immutable(client, static_site):
    response = client.get("/_next/static/app.js")
    assert response.status_code == 200
    assert "immutable" in response.headers["Cache-Control"]


def test_unknown_page_returns_404_page(client, static_site):
    response = client.get("/nope")
    assert response.status_code == 404
    assert b"missing" in response.data


def test_legacy_html_links_redirect(client):
    assert client.get("/agri-atlas.html").status_code == 302
    assert client.get("/index.html").headers["Location"] == "/"
    assert client.get("/controls.html").headers["Location"] == "/controls"
    assert client.get("/landing.html").headers["Location"] == "/landing"
    assert client.get("/overview.html").headers["Location"] == "/overview"


def test_api_paths_never_fall_through_to_the_spa(client, static_site):
    response = client.get("/api/nope")
    assert response.status_code == 404
    assert response.is_json


def test_build_hint_when_export_is_missing(client):
    response = client.get("/")
    assert response.status_code == 404
    body = response.get_json()
    assert body["ok"] is False
    assert "API only" in body["error"]


def test_missing_build_redirects_to_hosted_dashboard(app, settings):
    from dataclasses import replace

    hosted = replace(settings, dashboard_url="https://agri.example.rw")
    app.extensions["agri_settings"] = hosted
    app.extensions["agri_auth"].settings = hosted

    response = app.test_client().get("/")
    assert response.status_code == 302
    assert response.headers["Location"] == "https://agri.example.rw"
