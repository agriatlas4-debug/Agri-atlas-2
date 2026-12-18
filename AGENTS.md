# AGENTS.md — Agri-Atlas (Kinigi potato models)

## What this repo is
Two trained models plus the Raspberry Pi server that runs them behind the dashboard:
- Plant photo classifier: MobileNetV3-Large ONNX (`vision/` + `models/vision/`).
- Sensor forecaster / fault detector: LightGBM (`forecast/` + `models/forecast/`).

Read `README.md` first — it documents results, retraining, and sources.

## Topology
```
Pi (edge)                        Server (apps/api)                Browser (apps/web)
pi/agent.py  -- readings -->  POST /api/ingest
             <-- commands --  rules R1-R7 + interlocks
                              SQLite or PostgreSQL + sensor_log.csv
                              GET /api/stream (SSE)  -->  Next.js dashboard
                              /api/ws (WebSocket, only with AGRI_WS=1)
```
- The Pi has **no control rules**: `pi/agent.py` reads sensors, posts a frame and drives relays to the states the API answers with. Frames that cannot be delivered are buffered in `data/agent_queue.jsonl` and replayed; ingest is idempotent by device `ts`, so replay cannot duplicate rows.
- `AGRI_FAILSAFE_SECONDS` (default 180): all relays off once the API has been unreachable that long.
- Photo classification runs on the Pi (`vision/predict_vision.py`, ONNX); the label + JPEG are posted to `/api/vision/result`. The API only classifies dashboard uploads.
- `apps/api` never touches GPIO, serial or a camera.

## Input style (frontend)
- **One input style everywhere in the project** — the auth/sign-in field style: `.field` in `apps/web/styles/components.css` (54px tall, 8px radius, 15px/500 type, 14px padding, border + focus glow from the `--field-*` tokens in `styles/tokens.css`). The auth fields wear the same class (`auth-input-wrap field` in `styles/auth.css`, with the light `--field-*` values pinned on `.auth-card`) — never reintroduce `.inp` or a second field box.
- Always render fields through `apps/web/components/ui/input.tsx` (`<Input>`) and `apps/web/components/ui/select.tsx` (`SelectTrigger`); both wear `.field`, so an input and a dropdown in one row are the same box by construction. Never write a raw styled `<input>` in a page.
- **Every field must have a placeholder and a leading icon**: pass `icon={...}` (lucide, rendered 19px at stroke 1.7) and `placeholder="..."` — e.g. `<Input icon={Mail} placeholder="name@example.com" />`, `<SelectTrigger icon={ShieldCheck}>`. Number fields take a placeholder too. `className` on `Input`/`SelectTrigger` is for layout only (width, grid column), never colour or size overrides.
- **Date fields use the custom calendar**, never a native `<input type="date">` (its picker is OS-drawn and unthemeable, like a native `<select>`): use `DatePicker` from `apps/web/components/ui/date-picker.tsx` — Radix popover + react-day-picker, trigger wearing `.field` with the calendar icon and placeholder, values as ISO `yyyy-mm-dd` strings converted in local time.

## Data validation (mandatory for every input)
- **Treat every input as untrusted until validated**: Pi telemetry, dashboard forms, API JSON/form/query/path params, uploaded images/files, env/config values, database rows, Cloudinary/external payloads, and incoming SSE/WebSocket frames. Frontend validation is UX only; the Flask API must always re-validate on the server.
- Reuse the shared validators — backend `apps/api/agri_api/services/validation.py`, frontend `apps/web/lib/validation.ts`, and the ranges in `packages/contracts/src/index.ts` (`SENSOR_LIMITS`). Do not add one-off parsing in handlers/components when a shared helper exists.
- Validate required fields, types, ranges, lengths, enums, dates/timestamps, emails/usernames/passwords, numeric bounds, file type/size, device name and queue counts. Trim strings, bound text length, and sanitize labels, filenames and URLs before storage or filesystem use.
- **Never guess bad data**: structurally invalid requests (bad JSON shape, timestamp, device, queue, auth) are rejected. Bad sensor values become `null` and are listed in `_meta.invalid_channels`; unknown telemetry keys are dropped and listed in `_meta.ignored_channels`. Never coerce `NaN`, booleans, empty strings or out-of-range numbers to `0`.
- Keep auth checks with validation: session/CSRF for browser mutations, device token for Pi ingest/vision results, Viewer read-only, Admin-only where the route requires it.
- Dashboard forms must show inline field errors (`FieldError`, `aria-invalid`, `aria-describedby`, focus first invalid field) and incoming API/live sensor data must be range-checked before render. Custom-validated forms use `noValidate` so the shared rules — not browser bubbles — decide.
- Every new endpoint, field, channel or file upload needs tests for valid input plus missing/wrong-type/out-of-range/oversized input (and unauthenticated/forbidden where relevant). A new sensor channel must be added together in the contract, Pi `MEASURED`, backend validation limits, frontend params/spec, and tests.

## Commands
- API (server/laptop): `pip install -r apps/api/requirements.txt` → set `AGRI_INGEST_TOKEN` (first Admin via the seeded user's DB `invite_code`, or the `AGRI_BOOTSTRAP_INVITE` fallback; rotate device token from admin Settings after first login) → `AGRI_PLANTING=2026-08-10 python apps/api/run.py` → API + dashboard on port 8000 (serves the exported `apps/web` build from `apps/api/static_build`). Manual actuator control uses signed-in dashboard roles (Viewer read-only).
- Pi agent: `pip install -r requirements-pi.txt` → `AGRI_API_BASE=... AGRI_INGEST_TOKEN=... python pi/agent.py` (`--once`, `--check`, `--no-vision`).
- Frontend: `pnpm dev:web` (dev), `pnpm build:web` (normal Next build for Vercel) and `pnpm build:web:static` (static export → `apps/web/out`; copy it to `apps/api/static_build` for a Pi-local Flask dashboard). The dashboard deploys separately on Vercel; the Railway `Dockerfile` packages only the API and models.
- Styling: Tailwind v4 via `@tailwindcss/turbopack` (configured in `apps/web/next.config.ts`); shadcn/ui primitives in `apps/web/components/ui/`; tokens bridged through `@theme inline` in `apps/web/app/globals.css`; preflight intentionally not imported (base.css is the reset). Add components with `pnpm dlx shadcn@latest add <name>` inside `apps/web`.
- Tests: `python -m pytest apps/api/tests -q`, `node packages/contracts/test/contracts.test.mjs`, `pnpm typecheck`, `pnpm lint`.
- Database: SQLite by default (`apps/api/data/agri-atlas.db`); set `AGRI_DATABASE_URL` (libpq URL) for PostgreSQL. With the URL set but the server unreachable, the store probes once and keeps running on SQLite (`AGRI_DB_FALLBACK=0` makes that a startup error — use it on hosted deploys); `/api/health` shows `database.requested` + `fallback_reason`. Both DDLs (`SCHEMA`, `SCHEMA_POSTGRES`) live in `services/store.py` and a test fails if they drift. Queries use `?` placeholders and go through `services/db.py`; never write engine-specific SQL or `lastrowid`/`BEGIN IMMEDIATE` in a store method. Copy an existing SQLite database with `python apps/api/scripts/migrate_sqlite_to_postgres.py --database-url "$AGRI_DATABASE_URL"` (idempotent, `--dry-run` first).
- Retrain: `pip install -r requirements-train.txt && ./setup_data.sh`; photo model: `python vision/train_vision.py --data <dir> --out models/vision`; forecaster: `cd forecast && python train_forecast.py --data ../apps/api/data/sensor_log.csv --faults none --out ../models/forecast`.
- Keep trainer/runtime versions aligned: `scikit-learn==1.8.0`, `lightgbm==4.7.0` (must match the forecast bundle).

## Runtime / service
- Deployed on the Pi as **two systemd units**: `agri-atlas-2.service` runs the API (`apps/api/run.py`, waitress, port 8000, serves `apps/api/static_build`) and `agri-atlas-agent.service` runs `pi/agent.py` (GPIO/serial/camera, `After=agri-atlas-2.service`). Both read `/etc/agri-atlas/{api,agent}.env` (`AGRI_INGEST_TOKEN` shared, `AGRI_DEVICE_ID=pi-greenhouse-1`, NPK serial env). `pi/server.py` is the retired single-process entry point and is no longer executed by any unit. **Waitress stays the production server**: the WebSocket feed is opt-in (`AGRI_WS=1`) and only then does `run.py` switch to threaded Werkzeug, since waitress cannot upgrade connections. Installing `flask-sock` alone changes nothing; the dashboard falls back to SSE either way.
- Dashboard build: Next.js deploys on Vercel (`NEXT_PUBLIC_API_BASE`; defaults to the hosted API on Vercel). For a Pi-local dashboard, `pnpm build:web:static` → copy `apps/web/out` to `apps/api/static_build` (`rm -rf apps/api/static_build && cp -r apps/web/out apps/api/static_build`); Flask serves `/` + `/api/*` on one origin. pnpm lives in `~/.local/share/pnpm` (`PNPM_HOME`) on the Pi.
- API: Flask app factory in `apps/api/agri_api/__init__.py`; blueprints in `api/` (`ingest`, `readings`, `actuators`, `forecast`, `vision`, `plant_health`, farm records); pure rules in `services/rules.py`; ingest-driven `Runtime` in `services/sampling.py`; SQLite/PostgreSQL + CSV in `services/store.py` (driver shim in `services/db.py`); live feed in `live.py` (`GET /api/stream` SSE, event `readings`; `/api/ws` WebSocket when `AGRI_WS=1`); static export served by `web.py`. Runtime state lives in `apps/api/data/` (`agri-atlas.db` untracked, `sensor_log.csv` tracked) or in the database at `AGRI_DATABASE_URL`.
- Endpoints: dashboard requests require a user session; auth uses `GET /api/auth/session`, `POST /api/auth/login`, `POST /api/auth/register`, `POST /api/auth/logout`, `POST /api/auth/forgot-password`, `POST /api/auth/reset-password`, and Admin-only `/api/auth/invites` / `/api/auth/device-token*`. `POST /api/ingest` and `POST /api/vision/result` use the Pi's `X-Agri-Device-Token` (DB-managed token overrides `AGRI_INGEST_TOKEN` env fallback). `GET /api/plant-health` fuses the newest vision result with late-blight risk from the 1 h / 3 h forecast (`services/disease.py`). `POST /api/actuators` uses the signed-in session (Viewer read-only).
- Auth: each user row carries a reusable, email-bound `invite_code` (Admins set it in Users via `inviteCode`; the first Admin uses the seeded user's DB code, with `AGRI_BOOTSTRAP_INVITE` as a one-time env fallback); Admins also issue single-use invites in Users. Set `AGRI_COOKIE_SECURE=1` for HTTPS. Google login still requires OAuth configuration; password-reset email uses SMTP (`AGRI_SMTP_HOST`, `AGRI_SMTP_PORT`, `AGRI_SMTP_USER`, `AGRI_SMTP_PASSWORD`, `AGRI_SMTP_FROM`, `AGRI_SMTP_SECURITY`, `AGRI_RESET_TTL_MINUTES`, default 30) and is unavailable when `AGRI_SMTP_HOST` is empty. `AGRI_STALE_SECONDS` (default 900) decides when the Pi counts as offline.
- Agent env: `AGRI_API_BASE`, `AGRI_INGEST_TOKEN`, `AGRI_DEVICE_ID`, `AGRI_POST_SECONDS`, `AGRI_VISION_SECONDS`, `AGRI_FAILSAFE_SECONDS`, `AGRI_QUEUE_PATH`, plus every `AGRI_*` read by `pi/sensors.py` and `pi/camera.py`.

## Hardware (current, Nov 2026)
- In use: DHT11 (GPIO4), MQ135 (D0 GPIO27 + ADS1115 A0; CO2 estimated from MQ135), FC-22 (MQ-2 family) flammable-gas/smoke sensor on ADS1115 A1 behind a 1:1 divider (the `gas` channel; approximate ppm, needs burn-in and `AGRI_FC22_R0` tuning), CSI camera (OV5647 via Picamera2) for vision, gpiozero relays for actuators (`RELAY_PINS` in `pi/controller.py`, active-low).
- No RS485 dongle: an Arduino Nano running `firmware/nano_soil_bridge` bridges the probe to USB instead (`AGRI_NPK_BACKEND=nano`, `AGRI_NANO_PORT=/dev/ttyUSB0`).
- The fitted probe is a **JXBS-3001-NPK-RS** (label: 12-24 V DC): nitrogen, phosphorus and potassium only. Registers `0x001E..0x0020` = N, P, K in mg/kg; `soilTemp`, `moist`, `ph` and `ec` have no sensor and always report null.
- The bridge autodetects the probe map at boot and prints `SOIL,BOOT,map=npk|7in1`. A **JXBS-3001-TR-RS** ("7-in-1") is supported without code changes: registers `0x0000..0x0006` = moisture, temperature, EC, pH, N, P, K (the bridge prints them in engineering units, applying the 0.1 scalings itself). Jumper A1 to GND forces the NPK map; A0 to GND sweeps the register map at boot.
- Whether a soil channel is "no sensor" or "missing" is now decided per reading: the bridge prints `no sensor` for a channel the probe does not have and the channel is listed in `_meta.not_measured_channels`; a null without that marker is a wiring fault.
- Dropped/unused: BME280, SCD30, DS18B20.
- Old agri-atlas monitor held GPIO4/GPIO27 — must be stopped before `pi/agent.py` can use those pins.
- No simulator exists: a channel that cannot be read is reported as `null`, listed in `_meta.missing_channels`, and shown as "No data" in the dashboard. `/api/forecast` refuses to run until real logs have ≥13 rows.
- NPK probe (HW-97 on the GPIO UART): if `/dev/serial0` cannot be opened or the response fails its CRC check, the probe reports no data (never a made-up value).

## Gotchas
- Tests: `python -m pytest apps/api/tests -q` (Flask test client, no hardware), `node packages/contracts/test/contracts.test.mjs`, `pnpm typecheck`. No CI or pre-commit config.
- `/api/forecast` needs ≥1 h of `apps/api/data/sensor_log.csv` history; fault detector needs ≥13 rows. Rows are written by ingest, so history only exists once the agent is posting.
- `apps/api/tests/test_vision.py` posts multipart frames; keep `pillow` and `onnxruntime` out of the required path (the classifier is only constructed for an uploaded photo).
- `AGENTS.md` is intentionally kept minimal; details live in `README.md` and inline module docstrings.
