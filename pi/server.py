"""
Agri-Atlas Raspberry Pi server (Python standard library HTTP server)

  GET  /                    dashboard (pi/static/agri-atlas.html)
  GET  /api/readings        latest sensor values (JSON, keys match the dashboard)
  GET  /api/forecast        AI: 1 h / 3 h forecast, early warnings, sensor faults
  POST /api/vision          AI: classify a leaf photo (raw image bytes in the body)
  GET  /api/vision/camera   AI: capture from the Pi camera and classify
  GET  /api/actuators       current actuator states and why

Every LOG_SECONDS (default 300) it reads the sensors, runs the Kinigi control
rules, drives the relays and appends a row to data/sensor_log.csv. That log is
the training data for the next model version.

Env:  AGRI_PLANTING=2026-08-10  AGRI_SEASON=1  AGRI_PORT=8000  AGRI_LOG_SECONDS=300  AGRI_SIMULATE=1
Run:  python pi/server.py
"""
import csv, io, json, os, sys, threading, time, datetime as dt
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path[:0] = [os.path.join(ROOT, "pi"), os.path.join(ROOT, "forecast"), os.path.join(ROOT, "vision")]
import sensors, controller

PLANTING = dt.date.fromisoformat(os.environ.get("AGRI_PLANTING", "2026-08-10"))
SEASON = int(os.environ.get("AGRI_SEASON", "1"))
PORT = int(os.environ.get("AGRI_PORT", "8000"))
LOG_SECONDS = int(os.environ.get("AGRI_LOG_SECONDS", "300"))
LOG = os.path.join(ROOT, "data", "sensor_log.csv")
FIELDS = ["ts", "greenhouse", "day", "stage", "airTemp", "rh", "co2", "o2", "nh3", "gas", "soilTemp", "moist", "ph",
          "ec", "soilO2", "n", "p", "k"] + controller.ACTUATORS

state = {"readings": {}, "actuators": {}, "lock": threading.Lock()}
_models = {}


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
    r = sensors.read_all(); d, s = day_stage()
    acts = controller.apply(r, s)
    with state["lock"]:
        state["readings"], state["actuators"] = r, acts
    if log:
        os.makedirs(os.path.dirname(LOG), exist_ok=True)
        new = not os.path.exists(LOG)
        with open(LOG, "a", newline="") as f:
            w = csv.DictWriter(f, fieldnames=FIELDS, extrasaction="ignore")
            if new:
                w.writeheader()
            row = {"ts": dt.datetime.now().strftime("%Y-%m-%d %H:%M:%S"), "greenhouse": SEASON, "day": d, "stage": s, **r}
            row.update({k: int(v["on"]) for k, v in acts.items()})
            w.writerow(row)
    return r


def logger():
    while True:
        try:
            sample(log=True)
        except Exception as e:
            print("[logger]", e)
        time.sleep(LOG_SECONDS)


class H(BaseHTTPRequestHandler):
    def _send(self, code, body, ctype="application/json"):
        data = body if isinstance(body, bytes) else json.dumps(body, ensure_ascii=False).encode()
        self.send_response(code); self.send_header("Content-Type", ctype)
        self.send_header("Access-Control-Allow-Origin", "*"); self.send_header("Content-Length", str(len(data)))
        self.end_headers(); self.wfile.write(data)

    def do_OPTIONS(self):
        self.send_response(204)
        for k, v in (("Access-Control-Allow-Origin", "*"), ("Access-Control-Allow-Methods", "GET, POST"),
                     ("Access-Control-Allow-Headers", "Content-Type")):
            self.send_header(k, v)
        self.end_headers()

    def do_GET(self):
        p = self.path.split("?")[0]
        try:
            if p in ("/", "/index.html"):
                return self._send(200, open(os.path.join(ROOT, "pi", "static", "agri-atlas.html"), "rb").read(), "text/html; charset=utf-8")
            if p == "/api/readings":
                return self._send(200, sample(log=False))
            if p == "/api/actuators":
                return self._send(200, state["actuators"])
            if p == "/api/forecast":
                import pandas as pd
                if not os.path.exists(LOG):
                    return self._send(200, {"ok": False, "error": "no sensor log yet"})
                df = pd.read_csv(LOG, parse_dates=["ts"]).tail(200)
                return self._send(200, forecaster().run(df))
            if p == "/api/vision/camera":
                from picamera2 import Picamera2
                cam = Picamera2(); cam.start(); time.sleep(1.5); img = cam.capture_image(); cam.close()
                return self._send(200, classifier().predict(img))
            return self._send(404, {"error": "not found"})
        except Exception as e:
            return self._send(500, {"ok": False, "error": str(e)})

    def do_POST(self):
        if self.path.split("?")[0] != "/api/vision":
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


if __name__ == "__main__":
    threading.Thread(target=logger, daemon=True).start()
    print(f"Agri-Atlas server on http://0.0.0.0:{PORT}  (planting {PLANTING}, log every {LOG_SECONDS}s)")
    ThreadingHTTPServer(("0.0.0.0", PORT), H).serve_forever()
