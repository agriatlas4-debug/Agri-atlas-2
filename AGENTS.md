# AGENTS.md — Agri-Atlas (Kinigi potato models)

## What this repo is
Two trained models plus the Raspberry Pi server that runs them behind the dashboard:
- Plant photo classifier: MobileNetV3-Large ONNX (`vision/` + `models/vision/`).
- Sensor forecaster / fault detector: LightGBM (`forecast/` + `models/forecast/`).

Read `README.md` first — it documents results, retraining, and sources.

## Commands
- Pi runtime: `pip install -r requirements-pi.txt` → `AGRI_PLANTING=2026-08-10 python pi/server.py` → dashboard/API on port 8000.
- Retrain: `pip install -r requirements-train.txt && ./setup_data.sh`; photo model: `python vision/train_vision.py --data <dir> --out models/vision`; forecaster: `cd forecast && python train_forecast.py --data ../data/sensor_log.csv --faults none --out ../models/forecast`.
- Keep trainer/runtime versions aligned: `scikit-learn==1.8.0`, `lightgbm==4.7.0` (must match the forecast bundle).

## Runtime / service
- systemd unit: `/etc/systemd/system/agri-atlas-2.service` — enabled, active; user `agri-atlas`; working dir `/home/agri-atlas/agri-atlas-2`; ExecStart venv python `pi/server.py`; env `AGRI_PORT=8000`, `AGRI_LOG_SECONDS=300`, `PYTHONUNBUFFERED=1`; `Restart=on-failure`.
- `pi/server.py` self-cleans stale listeners on EADDRINUSE and retries the bind.
- Entry: stdlib `ThreadingHTTPServer`. Endpoints: `GET /ws` (WebSocket live feed, JSON every `AGRI_STREAM_SECONDS`, default 1), `GET /api/readings`, `GET /api/actuators`, `GET /api/forecast`, `POST /api/vision`, `GET /api/vision/camera`, `GET /api/vision/stream?zoom=N` (MJPEG, boundary `frame`). `/ws` is served on the same port and broadcasts only while at least one client is connected.
- Web UI: multi-page static app in `pi/web/` (no build step). HTML pages live in `templates/`; shared CSS in `assets/css/`; shared ES modules in `assets/js/core/`; one module per page in `assets/js/pages/`. Clean URLs map to templates (`/`, `/monitoring`, `/controls`, `/health`, `/stock`, `/alerts`, `/analytics`, `/users`, `/settings`); `/agri-atlas.html` redirects to `/`.

## Hardware (current, Nov 2026)
- In use: DHT11 (GPIO4), MQ135 (D0 GPIO27 + ADS1115 A0; CO2 estimated from MQ135), CSI camera (OV5647 via Picamera2) for vision, gpiozero relays for actuators (`RELAY_PINS` in `pi/controller.py`, active-low).
- No RS485 dongle: an Arduino Nano running `firmware/nano_soil_bridge` bridges the probe to USB instead (`AGRI_NPK_BACKEND=nano`, `AGRI_NANO_PORT=/dev/ttyUSB0`).
- The fitted probe is a **JXBS-3001-NPK-RS** (label: 12-24 V DC): nitrogen, phosphorus and potassium only. Registers `0x001E..0x0020` = N, P, K in mg/kg; `soilTemp`, `moist`, `ph` and `ec` have no sensor and always report null.
- The bridge autodetects the probe map at boot and prints `SOIL,BOOT,map=npk|7in1`. A **JXBS-3001-TR-RS** ("7-in-1") is supported without code changes: registers `0x0000..0x0006` = moisture, temperature, EC, pH, N, P, K (raw; `pi/sensors.py` applies the 0.1 scalings). Jumper A1 to GND forces the NPK map; A0 to GND sweeps the register map at boot.
- Whether a soil channel is "no sensor" or "missing" is now decided per reading: an empty field from the bridge means the probe has no such channel and the channel is listed in `_meta.not_measured_channels`; a null without that marker is a wiring fault.
- Dropped/unused: FC-22, BME280, SCD30, DS18B20.
- Old agri-atlas monitor held GPIO4/GPIO27 — must be stopped before this server can use those pins.
- No simulator exists: a channel that cannot be read is reported as `null`, listed in `_meta.missing_channels`, and shown as "No data" in the dashboard. `/api/forecast` refuses to run until real logs have ≥13 rows.
- NPK probe (HW-97 on the GPIO UART): if `/dev/serial0` cannot be opened or the response fails its CRC check, the probe reports no data (never a made-up value).

## Gotchas
- No tests, CI, lint, typecheck, or pre-commit config exists in this repo.
- `/api/forecast` needs ≥1 h of `data/sensor_log.csv` history; fault detector needs ≥13 rows.
- `AGENTS.md` is intentionally kept minimal; details live in `README.md` and inline module docstrings.
