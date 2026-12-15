import json

from agri_api.services.vision_dataset import export_training_images, readiness_from_counts


def test_model_status_and_v1_alias(client):
    body = client.get("/api/model").get_json()
    assert body["ok"] is True
    assert body["model_api_version"] == 1
    assert set(body["models"]) == {"forecast", "vision"}
    assert body["forecast"]["endpoint"] == "/api/forecast"
    assert body["vision"]["endpoint"] == "/api/vision"
    assert isinstance(body["vision"]["classes"], list)
    assert body["training_data"]["weak_labels"] is True

    alias = client.get("/api/v1/model").get_json()
    assert alias["model_api_version"] == 1
    assert alias["vision"]["classes"] == body["vision"]["classes"]


def test_model_status_requires_session(anonymous_client):
    assert anonymous_client.get("/api/model/status").status_code == 401


def test_training_data_readiness_and_images(client, store):
    for label in ("healthy", "healthy", "late_blight"):
        store.insert_vision_training_image(
            {
                "source": "pi",
                "device": "pi-test",
                "label": label,
                "confidence": 0.9,
                "image_url": f"https://example.test/{label}.jpg",
                "public_id": f"folder/{label}",
                "payload": {"top": label, "probs": {label: 0.9}, "secret": "not exposed"},
            }
        )

    body = client.get("/api/model/training-data?min_per_class=2").get_json()
    assert body["ok"] is True
    assert body["classes"]["healthy"] == {"count": 2, "required": 2, "ready": True, "missing": 0}
    assert body["classes"]["late_blight"]["missing"] == 1
    assert "healthy" in body["ready_classes"]
    assert "early_stress" in body["missing_classes"]
    assert body["ready"] is False

    assert client.get("/api/model/training-data?min_per_class=nope").status_code == 400

    images = client.get("/api/model/training-data/images?label=late_blight").get_json()["images"]
    assert len(images) == 1
    assert images[0]["payload"] == {"top": "late_blight", "probs": {"late_blight": 0.9}}
    assert client.get("/api/model/training-data/images?limit=nope").status_code == 400
    assert client.get("/api/model/training-data/images?limit=0").status_code == 400


def test_readiness_from_counts_zero_fills_targets():
    readiness = readiness_from_counts({"healthy": 300})
    assert readiness["ready"] is False
    assert readiness["classes"]["healthy"]["ready"] is True
    assert readiness["classes"]["early_blight"]["count"] == 0


def test_export_training_images_writes_folders_and_skips_uncertain(tmp_path):
    rows = [
        {"id": 1, "label": "late_blight", "image_url": "https://example.test/a.jpg", "public_id": "pi/a"},
        {"id": 2, "label": "uncertain", "image_url": "https://example.test/b.jpg", "public_id": "pi/b"},
        {"id": 3, "label": "healthy", "image_url": "", "public_id": "pi/c"},
    ]
    manifest = export_training_images(rows, tmp_path, fetch=lambda url: b"image-bytes")
    assert manifest["exported"] == 1
    assert len(manifest["skipped"]) == 2
    saved = tmp_path / "late_blight" / "1-pi_a.jpg"
    assert saved.read_bytes() == b"image-bytes"
    written = json.loads((tmp_path / "manifest.json").read_text())
    assert written["files"][0]["path"] == "late_blight/1-pi_a.jpg"


def test_export_training_images_dry_run_writes_nothing(tmp_path):
    rows = [{"id": 9, "label": "healthy", "image_url": "https://example.test/a.png", "public_id": "x"}]
    manifest = export_training_images(rows, tmp_path, fetch=lambda url: b"nope", dry_run=True)
    assert manifest["exported"] == 1
    assert manifest["files"][0]["planned"] is True
    assert not (tmp_path / "manifest.json").exists()
    assert not (tmp_path / "healthy").exists()
