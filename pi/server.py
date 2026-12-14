"""
Agri-Atlas Raspberry Pi server (Python standard library HTTP server)

  GET  /                    dashboard overview (pi/web/templates/index.html)
  GET  /<page>              dashboard page: monitoring, controls, health, stock,
                            alerts, analytics, users or settings
  GET  /assets/...          shared CSS, ES modules and images
  GET  /ws                  live WebSocket feed (JSON readings + actuators)
  GET  /api/readings        latest sensor values (JSON, keys match the dashboard)
  GET  /api/forecast        AI: 1 h / 3 h forecast, early warnings, sensor faults
  POST /api/vision          AI: classify a leaf photo (raw image bytes in the body)
  GET  /api/vision/camera   AI: capture from the Pi camera and classify
  GET  /api/actuators       current actuator states and why

Every LOG_SECONDS (default 300) it reads the sensors, runs the Kinigi control
rules, drives the relays and appends a row to data/sensor_log.csv. That log is
the training data for the next model version.

Env:  AGRI_PLANTING=2026-08-10  AGRI_SEASON=1  AGRI_PORT=8000  AGRI_LOG_SECONDS=300
      AGRI_STREAM_SECONDS=1  AGRI_SIMULATE=1
Run:  python pi/server.py
"""
# If the port is already in use, a stale listener process is terminated automatically
# before retrying the bind (EADDRINUSE cleanup), so a fresh start never has to fail.
import base64, csv, errno, hashlib, hmac, io, json, math, os, queue, signal, sqlite3, struct, subprocess, sys, threading, time, datetime as dt
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler
from urllib.parse import unquote, urlsplit

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path[:0] = [os.path.join(ROOT, "pi"), os.path.join(ROOT, "forecast"), os.path.join(ROOT, "vision")]
import sensors, controller, camera

PLANTING = dt.date.fromisoformat(os.environ.get("AGRI_PLANTING", "2026-08-10"))
SEASON = int(os.environ.get("AGRI_SEASON", "1"))
PORT = int(os.environ.get("AGRI_PORT", "8000"))
LOG_SECONDS = int(os.environ.get("AGRI_LOG_SECONDS", "300"))
STREAM_SECONDS = max(0.2, float(os.environ.get("AGRI_STREAM_SECONDS", "1")))
CONTROL_TOKEN = os.environ.get("AGRI_CONTROL_TOKEN", "").strip()
LOG = os.path.join(ROOT, "data", "sensor_log.csv")
DB = os.path.join(ROOT, "data", "agri-atlas.db")
WEB = os.path.join(ROOT, "pi", "web")
TEMPLATES = os.path.join(WEB, "templates")
ASSETS = os.path.join(WEB, "assets")

# Clean URLs -> template documents. Keep in sync with pi/web/assets/js/core/config.js.
PAGES = {
    "": "index.html",
    "monitoring": "monitoring.html",
    "controls": "controls.html",
    "health": "health.html",
    "stock": "stock.html",
    "alerts": "alerts.html",
    "analytics": "analytics.html",
    "users": "users.html",
    "settings": "settings.html",
}
MIME = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".mjs": "text/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".ico": "image/x-icon",
    ".woff2": "font/woff2",
    ".txt": "text/plain; charset=utf-8",
    ".map": "application/json; charset=utf-8",
}

FIELDS = ["ts", "greenhouse", "day", "stage", "airTemp", "rh", "co2", "o2", "nh3", "gas", "soilTemp", "moist", "ph",
          "ec", "soilO2", "n", "p", "k"] + controller.ACTUATORS

state = {"readings": {}, "actuators": {}, "lock": threading.Lock()}
controller_overrides = {}
_models = {}

# WebSocket live feed (same port as HTTP). Clients register here; a broadcaster
# thread samples the sensors and fans each snapshot out to every connected client.
WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"
WS_CLIENTS = set()
WS_LOCK = threading.Lock()
WS_WAKE = threading.Event()
SAMPLE_LOCK = threading.Lock()


def day_stage():
    d = (dt.date.today() - PLANTING).days + 1
    s = 1 if d <= 21 else 2 if d <= 50 else 3 if d <= 70 else 4
    return d, s


def forecaster():
    if "fc" not in _models:
        from predict_forecast import Forecaster
        _models["fc"] = Forecaster()
    return _models["fc"]


def classifier():
    if "vis" not in _models:
        from predict_vision import PlantClassifier
        _models["vis"] = PlantClassifier()
    return _models["vis"]


def sample(log=True):
    # Serialise sensor reads: the logger, HTTP endpoints and the WebSocket
    # broadcaster all funnel through here.
    with SAMPLE_LOCK:
        return _sample_unlocked(log=log)


def _sample_unlocked(log=True):
    r = sensors.read_all(); d, s = day_stage()
    acts = controller.apply(r, s, controller_overrides)
    with state["lock"]:
        state["readings"], state["actuators"] = r, acts
    if log:
        os.makedirs(os.path.dirname(DB), exist_ok=True)
        con = sqlite3.connect(DB)
        con.execute("""CREATE TABLE IF NOT EXISTS readings (
            ts TEXT, greenhouse REAL, day REAL, stage REAL,
            airTemp REAL, rh REAL, co2 REAL, o2 REAL, nh3 REAL, gas REAL,
            soilTemp REAL, moist REAL, ph REAL, ec REAL, soilO2 REAL, n REAL, p REAL, k REAL,
            fans REAL, dehum REAL, shade REAL, mist REAL, irrig REAL, drain REAL, rootcool REAL, acid REAL, alkali REAL)""")
        row = {"ts": dt.datetime.now().strftime("%Y-%m-%d %H:%M:%S"), "greenhouse": SEASON, "day": d, "stage": s, **r}
        row.update({k: int(v["on"]) for k, v in acts.items()})
        cols = ["ts", "greenhouse", "day", "stage", "airTemp", "rh", "co2", "o2", "nh3", "gas", "soilTemp",
                "moist", "ph", "ec", "soilO2", "n", "p", "k", "fans", "dehum", "shade", "mist", "irrig",
                "drain", "rootcool", "acid", "alkali"]
        con.execute(f"INSERT INTO readings ({','.join(cols)}) VALUES ({','.join('?' * len(cols))})",
                    tuple(row.get(c) for c in cols))
        con.commit(); con.close()
        try:
            os.makedirs(os.path.dirname(LOG), exist_ok=True)
            write_header = not os.path.exists(LOG) or os.path.getsize(LOG) == 0
            with open(LOG, "a", newline="", encoding="utf-8") as fh:
                writer = csv.DictWriter(fh, fieldnames=FIELDS, extrasaction="ignore")
                if write_header:
                    writer.writeheader()
                writer.writerow(row)
        except OSError as e:
            print(f"[logger] CSV export unavailable ({e}); SQLite log is intact")
    return r


def _forecast_history():
    """Load recent history from SQLite, falling back to the CSV export."""
    import pandas as pd

    df = pd.DataFrame()
    if os.path.exists(DB):
        try:
            with sqlite3.connect(DB) as con:
                has_table = con.execute(
                    "SELECT 1 FROM sqlite_master WHERE type='table' AND name='readings'"
                ).fetchone()
                if has_table:
                    df = pd.read_sql_query(
                        "SELECT * FROM readings WHERE greenhouse = ? ORDER BY ts DESC LIMIT 200",
                        con,
                        params=(SEASON,),
                    )
        except sqlite3.Error as e:
            print(f"[forecast] SQLite history unavailable ({e}); trying CSV export")
    if len(df) < 13 and os.path.exists(LOG):
        csv_df = pd.read_csv(LOG, parse_dates=["ts"])
        if "greenhouse" in csv_df.columns:
            csv_df = csv_df[csv_df["greenhouse"] == SEASON]
        if len(csv_df) > len(df):
            df = csv_df
    if not df.empty:
        df["ts"] = pd.to_datetime(df["ts"])
        # Only real samples: rows logged while a sensor was missing are dropped
        # rather than fed to the model as if they were measurements.
        need = [c for c in ("airTemp", "rh", "co2", "soilTemp", "moist") if c in df.columns]
        before = len(df)
        df = df.dropna(subset=need)
        if len(df) != before:
            print(f"[forecast] dropped {before - len(df)} log rows with missing sensor values")
    return df.sort_values("ts").tail(200) if not df.empty else df


def logger():
    while True:
        try:
            sample(log=True)
        except Exception as e:
            print("[logger]", e)
        time.sleep(LOG_SECONDS)


# --------------------------------------------------------------------------- live feed

def _read_exact(stream, n):
    """Read exactly n bytes or return None at end of stream."""
    chunks, remaining = bytearray(), n
    while remaining:
        chunk = stream.read(remaining)
        if not chunk:
            return None
        chunks += chunk
        remaining -= len(chunk)
    return bytes(chunks)


class WebSocketClient:
    """One half of a WebSocket connection: an outbound queue + reader thread."""

    def __init__(self, handler):
        self.handler = handler
        self.connection = handler.connection
        self.rfile = handler.rfile
        self.wfile = handler.wfile
        self.queue = queue.Queue(maxsize=2)
        self.write_lock = threading.Lock()
        self.closed = False

    def offer(self, text):
        """Queue a frame, dropping stale data if the client is falling behind."""
        if self.closed:
            return
        try:
            self.queue.put_nowait(text)
        except queue.Full:
            try:
                self.queue.get_nowait()
            except queue.Empty:
                pass
            try:
                self.queue.put_nowait(text)
            except queue.Full:
                pass

    def send_frame(self, opcode, payload=b""):
        if self.closed:
            return
        header = bytearray([0x80 | opcode])
        n = len(payload)
        if n < 126:
            header.append(n)
        elif n < 65536:
            header.append(126)
            header += struct.pack("!H", n)
        else:
            header.append(127)
            header += struct.pack("!Q", n)
        try:
            with self.write_lock:
                self.wfile.write(bytes(header) + payload)
                self.wfile.flush()
        except Exception:
            self.close()

    def sender_loop(self):
        while not self.closed:
            try:
                text = self.queue.get(timeout=1.0)
            except queue.Empty:
                continue
            self.send_frame(0x1, text.encode("utf-8"))

    def recv_frame(self):
        """Read one client frame, or None on disconnect/protocol error."""
        head = _read_exact(self.rfile, 2)
        if head is None:
            return None
        b1, b2 = head[0], head[1]
        opcode = b1 & 0x0F
        masked = bool(b2 & 0x80)
        n = b2 & 0x7F
        if n == 126:
            ext = _read_exact(self.rfile, 2)
            if ext is None:
                return None
            n = struct.unpack("!H", ext)[0]
        elif n == 127:
            ext = _read_exact(self.rfile, 8)
            if ext is None:
                return None
            n = struct.unpack("!Q", ext)[0]
        if n > 1_000_000:  # client control frames should be tiny; bail out safely
            return None
        if not masked:  # RFC 6455: clients must mask
            return None
        mask = _read_exact(self.rfile, 4)
        if mask is None:
            return None
        payload = _read_exact(self.rfile, n)
        if payload is None:
            return None
        payload = bytearray(payload)
        for i in range(len(payload)):
            payload[i] ^= mask[i % 4]
        return opcode, bytes(payload)

    def close(self):
        if self.closed:
            return
        self.closed = True
        with WS_LOCK:
            WS_CLIENTS.discard(self)
        WS_WAKE.set()
        try:
            self.connection.close()
        except Exception:
            pass


def _ws_snapshot():
    readings = sample(log=False)
    with state["lock"]:
        actuators = state["actuators"]
    day, stage = day_stage()
    return json.dumps(
        {
            "type": "readings",
            "ts": dt.datetime.now().isoformat(timespec="seconds"),
            "day": day,
            "stage": stage,
            "readings": readings,
            "actuators": actuators,
        },
        ensure_ascii=False,
        separators=(",", ":"),
    )


def _broadcast(payload):
    with WS_LOCK:
        clients = list(WS_CLIENTS)
    for client in clients:
        client.offer(payload)


def ws_streamer():
    """Sample sensors and fan readings out while at least one client is connected."""
    while True:
        with WS_LOCK:
            has_clients = bool(WS_CLIENTS)
        if not has_clients:
            WS_WAKE.wait()   # sleep until a client connects
            WS_WAKE.clear()
            continue
        started = time.monotonic()
        try:
            _broadcast(_ws_snapshot())
        except Exception as e:
            print("[ws]", e)
        delay = max(0.05, STREAM_SECONDS - (time.monotonic() - started))
        WS_WAKE.wait(delay)
        WS_WAKE.clear()


class H(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def _send(self, code, body, ctype="application/json", cache="no-store"):
        data = body if isinstance(body, bytes) else json.dumps(body, ensure_ascii=False).encode()
        self.send_response(code); self.send_header("Content-Type", ctype)
        self.send_header("Cache-Control", cache)
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Access-Control-Allow-Origin", "*"); self.send_header("Content-Length", str(len(data)))
        self.end_headers(); self.wfile.write(data)

    def _redirect(self, location):
        self.send_response(302)
        self.send_header("Location", location)
        self.send_header("Content-Length", "0")
        self.end_headers()

    def _asset_path(self, url_path):
        """Resolve an /assets/... URL inside pi/web/assets, rejecting traversal."""
        root = os.path.realpath(ASSETS)
        rel = url_path[len("/assets/"):]
        full = os.path.realpath(os.path.join(root, rel))
        try:
            inside = os.path.commonpath([full, root]) == root
        except ValueError:
            inside = False
        return full if inside and os.path.isfile(full) else None

    def _send_file(self, filename, code=200):
        ext = os.path.splitext(filename)[1].lower()
        with open(filename, "rb") as fh:
            data = fh.read()
        return self._send(code, data, MIME.get(ext, "application/octet-stream"), cache="no-cache")

    def _serve_websocket(self):
        upgrade = (self.headers.get("Upgrade") or "").lower()
        key = self.headers.get("Sec-WebSocket-Key")
        if upgrade != "websocket" or not key:
            return self._send(400, {"error": "expected a WebSocket upgrade request"})
        version = self.headers.get("Sec-WebSocket-Version", "")
        if version and version != "13":
            return self._send(426, {"error": "unsupported Sec-WebSocket-Version"})

        accept = base64.b64encode(hashlib.sha1((key + WS_GUID).encode("ascii")).digest()).decode("ascii")
        self.send_response(101, "Switching Protocols")
        self.send_header("Upgrade", "websocket")
        self.send_header("Connection", "Upgrade")
        self.send_header("Sec-WebSocket-Accept", accept)
        self.end_headers()
        self.close_connection = True

        client = WebSocketClient(self)
        with WS_LOCK:
            WS_CLIENTS.add(client)
        WS_WAKE.set()
        threading.Thread(target=client.sender_loop, name="ws-sender", daemon=True).start()
        try:
            while not client.closed:
                frame = client.recv_frame()
                if frame is None:
                    break
                opcode, payload = frame
                if opcode == 0x8:  # close
                    client.send_frame(0x8, payload[:125])
                    break
                elif opcode == 0x9:  # ping -> pong
                    client.send_frame(0xA, payload[:125])
                # pongs and application frames are ignored for now
        except (ConnectionError, OSError):
            pass
        finally:
            client.close()

    def do_OPTIONS(self):
        self.send_response(204)
        for k, v in (("Access-Control-Allow-Origin", "*"), ("Access-Control-Allow-Methods", "GET, POST"),
                     ("Access-Control-Allow-Headers", "Content-Type")):
            self.send_header(k, v)
        self.end_headers()

    def do_GET(self):
        p = unquote(urlsplit(self.path).path)
        try:
            if p == "/ws" or p == "/ws/":
                return self._serve_websocket()
            if p == "/api/readings":
                return self._send(200, sample(log=False))
            if p == "/api/actuators":
                return self._send(200, state["actuators"])
            if p == "/api/forecast":
                try:
                    df = _forecast_history()
                    if len(df) < 13:
                        return self._send(503, {"ok": False, "error":
                            f"Not enough real sensor history yet: {len(df)} of 13 required samples. "
                            "Waiting for airTemp, rh, co2, soilTemp and moisture to report."})
                    return self._send(200, forecaster().run(df))
                except Exception as e:
                    print(f"[forecast] {e}")
                    return self._send(503, {"ok": False, "error": f"Forecast unavailable: {e}"})
            if p == "/api/vision/camera":
                try:
                    img = camera.capture_image()
                except (RuntimeError, ValueError) as e:
                    return self._send(503, {"ok": False, "error": str(e)})
                return self._send(200, classifier().predict(img))
            if p == "/api/vision/stream":
                zoom = 1.0
                if "?" in self.path:
                    query = self.path.split("?", 1)[1]
                    for part in query.split("&"):
                        if "=" in part:
                            k, v = part.split("=", 1)
                            if k == "zoom":
                                try:
                                    zoom = float(v)
                                except ValueError:
                                    zoom = 1.0
                zoom = min(2.0, max(1.0, zoom)) if math.isfinite(zoom) else 1.0

                # Take one frame before committing to a response. With no
                # camera attached Picamera2() raises, and sending 200 with an
                # empty body would leave <img src=".../stream"> waiting until
                # the socket dies instead of showing an error.
                frames = camera.capture_frames(10, zoom)
                try:
                    first = next(frames, None)
                except Exception as e:
                    frames.close()
                    return self._send(503, {"ok": False, "error": f"Camera unavailable: {e}"})
                if first is None:
                    frames.close()
                    return self._send(503, {"ok": False,
                                            "error": "Camera unavailable: no frame from the CSI camera"})

                # An MJPEG body has no length: parts are delimited by the
                # boundary and the stream ends at EOF, so the connection has to
                # close when the last part is written.
                self.close_connection = True
                self.send_response(200)
                self.send_header("Content-Type", "multipart/x-mixed-replace; boundary=frame")
                self.send_header("Cache-Control", "no-store")
                self.send_header("Connection", "close")
                self.end_headers()
                try:
                    jpg = first
                    while jpg is not None:
                        self.wfile.write(
                            b"--frame\r\nContent-Type: image/jpeg\r\nContent-Length: "
                            + str(len(jpg)).encode() + b"\r\n\r\n" + jpg + b"\r\n")
                        self.wfile.flush()
                        time.sleep(0.1)
                        jpg = next(frames, None)
                except Exception:
                    # The client may disconnect while the MJPEG stream is open.
                    # Do not try to send another HTTP response after headers started.
                    return
                finally:
                    frames.close()
                return
            if p.startswith("/api/"):
                return self._send(404, {"error": "not found"})

            # Legacy single-file dashboard links land on the new overview page.
            if p == "/agri-atlas.html":
                return self._redirect("/")

            # Old /<page>.html links redirect to their canonical clean URL.
            if p.endswith(".html"):
                slug = p.strip("/")[:-5]
                if slug == "index":
                    return self._redirect("/")
                if slug in PAGES:
                    return self._redirect("/" + slug)

            # Clean page URLs such as /monitoring, never /monitoring/.
            slug = p.strip("/")
            if p != "/" and p.endswith("/") and slug in PAGES:
                return self._redirect("/" + slug)
            page = PAGES.get(slug)
            if page:
                return self._send_file(os.path.join(TEMPLATES, page))

            # Shared CSS, ES modules and images.
            if p.startswith("/assets/"):
                filename = self._asset_path(p)
                if filename:
                    return self._send_file(filename)

            return self._send_file(os.path.join(TEMPLATES, "404.html"), 404)
        except Exception as e:
            return self._send(500, {"ok": False, "error": str(e)})

    def do_POST(self):
        path = self.path.split("?", 1)[0]
        if path == "/api/actuators":
            if not CONTROL_TOKEN:
                return self._send(503, {"ok": False, "error": "Manual controls are disabled; set AGRI_CONTROL_TOKEN on the Pi."})
            supplied = self.headers.get("X-Agri-Control-Token", "")
            if not hmac.compare_digest(supplied, CONTROL_TOKEN):
                return self._send(401, {"ok": False, "error": "Invalid or missing control token."})
            try:
                size = int(self.headers.get("Content-Length", 0))
                if size <= 0 or size > 4096:
                    return self._send(400, {"ok": False, "error": "Send a small JSON actuator command."})
                payload = json.loads(self.rfile.read(size))
                if not isinstance(payload, dict):
                    return self._send(400, {"ok": False, "error": "Actuator command must be a JSON object."})
                actuator, mode = payload.get("actuator"), payload.get("mode")
                if actuator not in controller.ACTUATORS or mode not in ("auto", "on", "off"):
                    return self._send(400, {"ok": False, "error": "Unknown actuator or mode."})
                if mode == "auto":
                    controller_overrides.pop(actuator, None)
                else:
                    controller_overrides[actuator] = mode
                sample(log=False)
                with state["lock"]:
                    actuators = dict(state["actuators"])
                return self._send(200, {"ok": True, "actuators": actuators})
            except (ValueError, TypeError, json.JSONDecodeError) as e:
                return self._send(400, {"ok": False, "error": f"Invalid actuator command: {e}"})
            except Exception as e:
                return self._send(500, {"ok": False, "error": str(e)})

        if path != "/api/vision":
            return self._send(404, {"error": "not found"})
        try:
            n = int(self.headers.get("Content-Length", 0))
            if not n or n > 15_000_000:
                return self._send(400, {"error": "send one image, under 15 MB"})
            return self._send(200, classifier().predict(io.BytesIO(self.rfile.read(n))))
        except Exception as e:
            return self._send(500, {"ok": False, "error": str(e)})

    def log_message(self, *a):
        pass


def _stale_pids(port):
    """PIDs of processes currently listening on `port` (best effort via fuser)."""
    try:
        res = subprocess.run(["fuser", "-v", f"{port}/tcp"], capture_output=True, text=True, timeout=10)
        pids = []
        for line in res.stdout.splitlines():
            for tok in line.split():
                if tok.isdigit() and int(tok) > 1:
                    pids.append(int(tok))
                    break
        return pids
    except Exception:
        return []


def _kill_port(port):
    """Terminate stale listeners on `port` (e.g. a previous server run still holding it)."""
    for pid in _stale_pids(port):
        try:
            os.kill(pid, signal.SIGTERM)
            print(f"[server] terminated stale process {pid} holding port {port}")
        except Exception as e:
            print(f"[server] could not terminate pid {pid}: {e}")


if __name__ == "__main__":
    threading.Thread(target=logger, daemon=True, name="logger").start()
    threading.Thread(target=ws_streamer, daemon=True, name="ws-streamer").start()
    print(f"Agri-Atlas server on http://0.0.0.0:{PORT}  (planting {PLANTING}, log every {LOG_SECONDS}s, live stream every {STREAM_SECONDS:g}s)")
    try:
        httpd = ThreadingHTTPServer(("0.0.0.0", PORT), H)
    except OSError as e:
        if e.errno != errno.EADDRINUSE:
            raise
        print(f"[server] port {PORT} already in use - killing stale listener(s) and retrying")
        _kill_port(PORT)
        time.sleep(2)
        httpd = ThreadingHTTPServer(("0.0.0.0", PORT), H)
    httpd.serve_forever()
