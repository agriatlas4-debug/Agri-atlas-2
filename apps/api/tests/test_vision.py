"""Vision endpoints: the Pi posts results, the dashboard reads them."""

import io
import threading
import time


def test_latest_and_frame_are_empty_before_the_first_check(client):
    assert client.get("/api/vision/latest").status_code == 404
    assert client.get("/api/vision/frame").status_code == 204


def test_pi_posts_a_result_as_json(client):
    created = client.post(
        "/api/vision/result",
        json={"label": "early_stress", "confidence": 0.82, "advice": "Irrigate", "probs": {"healthy": 0.18}},
        headers={"X-Agri-Device-Token": "test-ingest"},
    )
    assert created.status_code == 200
    assert created.get_json()["result"]["label"] == "early_stress"

    latest = client.get("/api/vision/latest").get_json()
    assert latest["label"] == "early_stress"
    assert latest["confidence"] == 0.82
    assert latest["probs"] == {"healthy": 0.18}
    assert latest["has_frame"] is False


def test_pi_posts_a_result_with_the_frame(client):
    created = client.post(
        "/api/vision/result",
        data={
            "label": "healthy",
            "confidence": "0.91",
            "advice": "No action",
            "probs": '{"healthy": 0.91}',
            "image": (io.BytesIO(b"\xff\xd8leaf\xff\xd9"), "leaf.jpg"),
        },
        content_type="multipart/form-data",
        headers={"X-Agri-Device-Token": "test-ingest"},
    )
    assert created.status_code == 200
    assert created.get_json()["result"]["has_frame"] is True

    frame = client.get("/api/vision/frame")
    assert frame.status_code == 200
    assert frame.mimetype == "image/jpeg"
    assert frame.data == b"\xff\xd8leaf\xff\xd9"
    assert client.get("/api/vision/latest").get_json()["has_frame"] is True


def test_result_requires_a_label(client):
    response = client.post(
        "/api/vision/result",
        json={"confidence": 0.5},
        headers={"X-Agri-Device-Token": "test-ingest"},
    )
    assert response.status_code == 400


def test_result_rejects_a_bad_device_token(client):
    response = client.post(
        "/api/vision/result",
        json={"label": "healthy"},
        headers={"X-Agri-Device-Token": "wrong-token"},
    )
    assert response.status_code == 401


def test_dashboard_can_request_a_check_from_the_pi(client, ingest):
    assert client.post("/api/vision/request").get_json()["queued"] is True
    first = ingest().get_json()["commands"]
    assert first["vision_request"] is True
    # The flag is consumed once, so the Pi is not asked again on every frame.
    assert ingest().get_json()["commands"]["vision_request"] is False


def test_uploaded_photo_is_classified_through_the_model_registry(client, runtime, monkeypatch):
    class FakeClassifier:
        def predict(self, image):
            assert image.read() == b"\xff\xd8photo\xff\xd9"
            return {
                "label": "healthy",
                "top": "healthy",
                "confidence": 0.99,
                "probs": {"healthy": 0.99, "early_blight": 0.01},
                "advice": "",
                "top2": [{"label": "healthy", "prob": 0.99}, {"label": "early_blight", "prob": 0.01}],
                "quality": {"ok": True, "reasons": []},
                "uncertain_reason": None,
                "calibrated": False,
                "method": "tta",
            }

    monkeypatch.setattr(runtime.models, "classifier", lambda: FakeClassifier())
    response = client.post(
        "/api/vision",
        data=b"\xff\xd8photo\xff\xd9",
        headers={"Content-Type": "image/jpeg"},
    )
    assert response.status_code == 200
    body = response.get_json()
    assert body["label"] == "healthy"
    assert body["top2"][0] == {"label": "healthy", "prob": 0.99}
    assert body["quality"] == {"ok": True, "reasons": []}
    assert body["method"] == "tta"
    assert body["calibrated"] is False


def test_result_rejects_bad_label_confidence_probs_and_advice(client):
    headers = {"X-Agri-Device-Token": "test-ingest"}
    for payload in (
        {"label": "mystery_spot", "confidence": 0.9},
        {"label": "healthy", "confidence": 1.5},
        {"label": "healthy", "confidence": True},
        {"label": "healthy", "confidence": "high"},
        {"label": "healthy", "probs": {"healthy": 2}},
        {"label": "healthy", "probs": []},
        {"label": "healthy", "advice": ["not", "text"]},
    ):
        response = client.post("/api/vision/result", json=payload, headers=headers)
        assert response.status_code == 400, payload


def test_result_rejects_non_image_and_empty_image(client):
    headers = {"X-Agri-Device-Token": "test-ingest"}
    text_file = client.post(
        "/api/vision/result",
        data={"label": "healthy", "image": (io.BytesIO(b"hello"), "notes.txt")},
        content_type="multipart/form-data",
        headers=headers,
    )
    assert text_file.status_code == 400

    empty = client.post(
        "/api/vision/result",
        data={"label": "healthy", "image": (io.BytesIO(b""), "leaf.jpg")},
        content_type="multipart/form-data",
        headers=headers,
    )
    assert empty.status_code == 400


def test_uploaded_photo_rejects_non_image_content(client, runtime, monkeypatch):
    def fail_classifier():
        raise AssertionError("classifier must not be called for invalid uploads")

    monkeypatch.setattr(runtime.models, "classifier", fail_classifier)
    response = client.post("/api/vision", data=b"not an image", headers={"Content-Type": "text/plain"})
    assert response.status_code == 400


def test_vision_request_pending_long_poll(client, anonymous_client):
    headers = {"X-Agri-Device-Token": "test-ingest"}
    assert anonymous_client.get("/api/vision/request/pending?wait=0", headers=headers).get_json() == {
        "ok": True,
        "requested": False,
    }
    assert client.post("/api/vision/request").get_json()["queued"] is True
    assert anonymous_client.get("/api/vision/request/pending?wait=0", headers=headers).get_json() == {
        "ok": True,
        "requested": True,
    }
    # Consumed: the next poll reports nothing pending.
    assert anonymous_client.get("/api/vision/request/pending?wait=0", headers=headers).get_json()["requested"] is False


def test_vision_request_pending_requires_device_token_and_valid_wait(client):
    assert client.get("/api/vision/request/pending?wait=0", headers={"X-Agri-Device-Token": "wrong"}).status_code == 401
    headers = {"X-Agri-Device-Token": "test-ingest"}
    assert client.get("/api/vision/request/pending?wait=nope", headers=headers).status_code == 400
    assert client.get("/api/vision/request/pending?wait=99", headers=headers).status_code == 400


def test_wait_vision_request_wakes_immediately(runtime):
    def ask():
        time.sleep(0.2)
        runtime.request_vision()

    thread = threading.Thread(target=ask)
    started = time.monotonic()
    thread.start()
    assert runtime.wait_vision_request(5) is True
    assert time.monotonic() - started < 2
    thread.join()
    assert runtime.wait_vision_request(0) is False


def test_vision_frames_are_pruned_to_the_newest_50(store):
    """Photo checks every ~10 min must not grow the blob table without bound."""
    for i in range(55):
        store.insert_vision(
            {"t": f"2026-12-15 07:{i:02d}:00", "label": "healthy", "confidence": 0.9},
            b"\xff\xd8\xff" + bytes([i]),
        )
    with store.connect() as con:
        count = con.execute("SELECT COUNT(*) AS c FROM vision_frames").fetchone()["c"]
        newest = con.execute(
            "SELECT label FROM vision_frames ORDER BY id DESC LIMIT 1"
        ).fetchone()["label"]
    assert count == 50
    assert newest == "healthy"
    assert store.latest_vision_frame().endswith(bytes([54]))
