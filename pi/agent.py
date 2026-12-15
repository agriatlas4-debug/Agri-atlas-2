"""
Agri-Atlas Pi agent.

The Pi reads the sensors, posts each frame to the backend and applies the
actuator states the backend answers with. It has no control logic of its own,
only a fail-safe: if the API stays unreachable for AGRI_FAILSAFE_SECONDS every
relay is switched off.

    AGRI_API_BASE=https://farm.example.com \
    AGRI_INGEST_TOKEN=<shared secret> \
    python pi/agent.py

Every frame is buffered in data/agent_queue.jsonl while the backend is down and
replayed oldest-first afterwards. The API ignores a frame whose timestamp it
already stored, so replay is safe.

Environment:
  AGRI_API_BASE          backend URL (default http://127.0.0.1:8000)
  AGRI_INGEST_TOKEN      shared secret, sent as X-Agri-Device-Token
  AGRI_DEVICE_ID         device name in the dashboard (default hostname)
  AGRI_POST_SECONDS      override the backend interval (default: server value)
  AGRI_VISION_SECONDS    periodic photo check; 0 = only on dashboard request
  AGRI_FAILSAFE_SECONDS  drop all relays after this long offline (default 180)
  AGRI_QUEUE_PATH        buffer file (default <repo>/data/agent_queue.jsonl)
  plus every AGRI_* variable understood by sensors.py and camera.py

Usage:
  python pi/agent.py             # run forever
  python pi/agent.py --once      # one frame, useful for a smoke test
  python pi/agent.py --check     # read the sensors and print, no network
"""
import argparse
import io
import json
import os
import socket
import sys
import threading
import time
import uuid
from urllib import error as urlerror
from urllib import request as urlrequest

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, HERE)

# Load local .env for development (real env vars / systemd EnvironmentFile win).
try:
    from dotenv import load_dotenv

    load_dotenv(os.path.join(ROOT, ".env"))
except Exception:
    pass

import camera  # noqa: E402  (Pi camera helper)
import controller  # noqa: E402  (relay driver only - rules live in the API)
import sensors  # noqa: E402


def _log(message):
    print(f"[agent {time.strftime('%H:%M:%S')}] {message}", flush=True)


def _post_json(base, path, payload, token, timeout):
    body = json.dumps(payload).encode("utf-8")
    headers = {"Content-Type": "application/json"}
    if token:
        headers["X-Agri-Device-Token"] = token
    req = urlrequest.Request(base.rstrip("/") + path, data=body, headers=headers, method="POST")
    with urlrequest.urlopen(req, timeout=timeout) as response:
        return json.loads(response.read().decode("utf-8") or "{}")


def _get_json(base, path, token, timeout):
    headers = {}
    if token:
        headers["X-Agri-Device-Token"] = token
    req = urlrequest.Request(base.rstrip("/") + path, headers=headers, method="GET")
    with urlrequest.urlopen(req, timeout=timeout) as response:
        return json.loads(response.read().decode("utf-8") or "{}")


def _post_multipart(base, path, fields, files, token, timeout):
    """Minimal multipart/form-data POST with the standard library."""
    boundary = "----agri" + uuid.uuid4().hex
    buffer = io.BytesIO()
    for name, value in fields.items():
        buffer.write(f"--{boundary}\r\n".encode())
        buffer.write(f'Content-Disposition: form-data; name="{name}"\r\n\r\n'.encode())
        buffer.write(str(value).encode("utf-8") + b"\r\n")
    for name, (filename, content, content_type) in files.items():
        buffer.write(f"--{boundary}\r\n".encode())
        buffer.write(f'Content-Disposition: form-data; name="{name}"; filename="{filename}"\r\n'.encode())
        buffer.write(f"Content-Type: {content_type}\r\n\r\n".encode())
        buffer.write(content + b"\r\n")
    buffer.write(f"--{boundary}--\r\n".encode())

    headers = {"Content-Type": f"multipart/form-data; boundary={boundary}"}
    if token:
        headers["X-Agri-Device-Token"] = token
    req = urlrequest.Request(base.rstrip("/") + path, data=buffer.getvalue(), headers=headers, method="POST")
    with urlrequest.urlopen(req, timeout=timeout) as response:
        return json.loads(response.read().decode("utf-8") or "{}")


class FrameQueue:
    """JSONL buffer of frames the backend has not accepted yet."""

    def __init__(self, path, limit=5000):
        self.path = path
        self.limit = limit
        os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)

    def __len__(self):
        if not os.path.exists(self.path):
            return 0
        with open(self.path, encoding="utf-8") as handle:
            return sum(1 for line in handle if line.strip())

    def add(self, payload):
        lines = self._read()
        lines.append(payload)
        self._write(lines[-self.limit:])

    def flush(self, send):
        """Replay buffered frames oldest-first. Returns how many were delivered."""
        lines = self._read()
        if not lines:
            return 0
        delivered = 0
        for index, payload in enumerate(lines):
            try:
                send(payload)
            except Exception:  # noqa: BLE001 - keep the rest for the next tick
                self._write(lines[index:])
                return delivered
            delivered += 1
        self._write([])
        return delivered

    def _read(self):
        if not os.path.exists(self.path):
            return []
        frames = []
        with open(self.path, encoding="utf-8") as handle:
            for line in handle:
                line = line.strip()
                if not line:
                    continue
                try:
                    frames.append(json.loads(line))
                except ValueError:
                    continue
        return frames

    def _write(self, frames):
        if not frames:
            if os.path.exists(self.path):
                os.remove(self.path)
            return
        with open(self.path, "w", encoding="utf-8") as handle:
            for frame in frames:
                handle.write(json.dumps(frame, default=str) + "\n")


class Agent:
    def __init__(self, base, token, device=None, post_seconds=None, vision_seconds=0,
                 failsafe_seconds=180, queue_path=None, use_vision=True):
        self.base = base
        self.token = token
        self.device = device or os.environ.get("AGRI_DEVICE_ID") or socket.gethostname()
        self.post_seconds = post_seconds
        self.vision_seconds = vision_seconds
        self.failsafe_seconds = failsafe_seconds
        self.queue = FrameQueue(queue_path or os.path.join(ROOT, "data", "agent_queue.jsonl"))
        self.use_vision = use_vision
        self.interval = post_seconds or 60.0
        self._last_ok = None
        self._last_vision = 0.0
        self._classifier = None
        self._relays_off = True
        self._photo_lock = threading.Lock()
        self._watch_stop = threading.Event()

    # ------------------------------------------------------------------ network

    def _send(self, payload, timeout=15):
        result = _post_json(self.base, "/api/ingest", payload, self.token, timeout)
        if not result.get("ok", True):
            raise RuntimeError(result.get("error") or "ingest refused")
        return result

    def _apply(self, states):
        applied = controller.apply_states(states or {})
        if applied:
            self._relays_off = not any(applied.values())

    def _failsafe(self):
        if self._relays_off:
            return
        age = None if self._last_ok is None else time.monotonic() - self._last_ok
        if age is None or age > self.failsafe_seconds:
            controller.all_off()
            self._relays_off = True
            _log(f"backend unreachable for {int(age or 0)}s - all relays off (fail-safe)")

    # -------------------------------------------------------------------- frame

    def tick(self) -> dict:
        readings = sensors.read_all()
        payload = {
            "device": self.device,
            "ts": time.strftime("%Y-%m-%d %H:%M:%S"),
            "readings": readings,
            "queued": len(self.queue),
        }
        delivered = 0
        try:
            result = self._send(payload)
        except (urlerror.URLError, urlerror.HTTPError, OSError, ValueError, RuntimeError) as exc:
            self.queue.add(payload)
            self._failsafe()
            raise RuntimeError(f"post failed ({exc}); frame buffered") from exc

        self._last_ok = time.monotonic()
        if len(self.queue):
            try:
                delivered = self.queue.flush(self._send)
                if delivered:
                    _log(f"replayed {delivered} buffered frame(s)")
            except Exception as exc:  # noqa: BLE001 - the fresh frame already landed
                _log(f"replay interrupted ({exc})")

        commands = result.get("commands") or {}
        self._apply(commands.get("actuators"))
        interval = commands.get("interval_s")
        self.interval = float(self.post_seconds or interval or self.interval)
        self.interval = max(10.0, min(self.interval, 3600.0))

        if self.use_vision:
            wanted = bool(commands.get("vision_request"))
            due = self.vision_seconds > 0 and (time.monotonic() - self._last_vision) >= self.vision_seconds
            if wanted or due:
                self.photo_check()

        return {
            "ok": True,
            "stage": result.get("stage"),
            "stored": result.get("stored"),
            "buffered": len(self.queue),
            "replayed": delivered,
        }

    # ------------------------------------------------------------------- vision

    def _get_classifier(self):
        if self._classifier is not None:
            return self._classifier
        vision_dir = os.environ.get("AGRI_VISION_DIR") or os.path.join(ROOT, "vision")
        if vision_dir not in sys.path:
            sys.path.insert(0, vision_dir)
        from predict_vision import PlantClassifier

        self._classifier = PlantClassifier()
        return self._classifier

    def photo_check(self) -> bool:
        """Capture, classify on the Pi, and post the result with the frame.

        Guarded so the ingest tick and the long-poll watcher thread cannot
        capture at the same time; a duplicate trigger while busy is dropped.
        """
        if not self._photo_lock.acquire(blocking=False):
            return False
        try:
            return self._photo_check_locked()
        finally:
            self._photo_lock.release()

    def _photo_check_locked(self) -> bool:
        self._last_vision = time.monotonic()
        try:
            image = camera.capture_image()
            result = self._get_classifier().predict(image)
            # Classification uses the full frame; the posted copy is display-size
            # only (the dashboard card is ~400 px wide), keeping stored blobs
            # and farm-uplink bytes small.
            display = image.convert("RGB")
            display.thumbnail((900, 900))
            buffer = io.BytesIO()
            display.save(buffer, format="JPEG", quality=82)
            _post_multipart(
                self.base,
                "/api/vision/result",
                {
                    "label": result.get("label", ""),
                    "confidence": result.get("confidence", ""),
                    "advice": result.get("advice", ""),
                    "probs": json.dumps(result.get("probs") or {}),
                },
                {"image": ("snapshot.jpg", buffer.getvalue(), "image/jpeg")},
                self.token,
                timeout=60,
            )
            _log(f"photo check: {result.get('label')} ({result.get('confidence')})")
            return True
        except Exception as exc:  # noqa: BLE001 - a camera fault must not stop sampling
            _log(f"photo check failed ({exc})")
            return False

    def _vision_watcher(self):
        """Long-poll for dashboard photo requests so checks start immediately
        instead of waiting for the next ingest tick to deliver the flag."""
        while not self._watch_stop.is_set():
            try:
                result = _get_json(
                    self.base, "/api/vision/request/pending?wait=25", self.token, timeout=35
                )
            except Exception:  # noqa: BLE001 - watcher failures never block sampling
                self._watch_stop.wait(5)
                continue
            if result.get("requested"):
                _log("photo check requested (long-poll)")
                self.photo_check()

    # --------------------------------------------------------------------- loop

    def run(self, once=False) -> int:
        """Loop forever, or run one tick and return a shell exit code."""
        _log(f"posting to {self.base} as {self.device}")
        if self.use_vision and not once:
            # Warm camera (no cold-start settle delay) + long-poll watcher so
            # a dashboard photo request is acted on within ~a second.
            camera.hold_csi()
            threading.Thread(target=self._vision_watcher, name="vision-watcher", daemon=True).start()
        failed = False
        while True:
            try:
                outcome = self.tick()
                failed = False
                if outcome["ok"]:
                    _log(
                        f"frame stored={outcome['stored']} stage={outcome['stage']} "
                        f"buffered={outcome['buffered']} next={int(self.interval)}s"
                    )
            except Exception as exc:  # noqa: BLE001 - keep sampling, keep buffering
                failed = True
                _log(f"tick failed: {exc}")
            if once:
                return 1 if failed else 0
            try:
                time.sleep(self.interval)
            except KeyboardInterrupt:
                break
        self._watch_stop.set()
        if self.use_vision and not once:
            camera.release_csi()
        controller.all_off()
        return 0


def main() -> int:
    parser = argparse.ArgumentParser(description="Agri-Atlas Pi agent")
    parser.add_argument("--base", default=os.environ.get("AGRI_API_BASE", "http://127.0.0.1:8000"))
    parser.add_argument("--token", default=os.environ.get("AGRI_INGEST_TOKEN", ""))
    parser.add_argument("--device", default=os.environ.get("AGRI_DEVICE_ID", ""))
    parser.add_argument("--once", action="store_true", help="post one frame and exit")
    parser.add_argument("--check", action="store_true", help="read the sensors and print, no network")
    parser.add_argument("--no-vision", action="store_true", help="never take photo checks")
    options = parser.parse_args()

    if options.check:
        print(json.dumps(sensors.read_all(), indent=2, default=str))
        return 0

    post_seconds = os.environ.get("AGRI_POST_SECONDS")
    agent = Agent(
        base=options.base,
        token=options.token,
        device=options.device or None,
        post_seconds=float(post_seconds) if post_seconds else None,
        vision_seconds=float(os.environ.get("AGRI_VISION_SECONDS", "0")),
        failsafe_seconds=float(os.environ.get("AGRI_FAILSAFE_SECONDS", "180")),
        queue_path=os.environ.get("AGRI_QUEUE_PATH"),
        use_vision=not options.no_vision,
    )
    try:
        return agent.run(once=options.once)
    except KeyboardInterrupt:
        controller.all_off()
        return 0


if __name__ == "__main__":
    sys.exit(main())
