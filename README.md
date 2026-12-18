# Agri-Atlas AI: Kinigi potato models

Two trained models, a Raspberry Pi edge agent and the server that run them behind the Agri-Atlas dashboard. The Pi only reads sensors, drives relays and classifies leaf photos; the API holds the rules, the database and the forecasts, and serves the Next.js dashboard.

| Model | What it does | Trained on | Test result |
|---|---|---|---|
| **Plant photo classifier** (MobileNetV3-Large, ONNX) | Leaf photo → healthy / early blight / late blight, with advice | PlantVillage potato leaves, 2,152 real photos | **99.1% accuracy** on 323 held-out photos |
| **Sensor forecaster** (8 LightGBM models) | Soil moisture, soil temp, air temp, humidity **1 h and 3 h ahead**, plus early warnings against the Kinigi spec | Synthetic greenhouse data (6 seasons × 115 days, 5-min) | 39–91% lower error than "no change" baseline |
| **Sensor-fault detector** (5 LightGBM nowcast models + calibrated thresholds) | Names the sensor that is stuck, drifting, spiking or silent | Same synthetic data, faults injected | 45/45 injected faults caught, ~0.5 false alarms/day |

## Read this first: what the results do and don't mean

- **Photo model.** The data is real, but PlantVillage photos are single leaves on plain backgrounds in good light. Expect lower accuracy on field photos of whole Kinigi plants. It detects **disease**, not water stress: no public water-stress dataset exists. `pi/capture_dataset.py` collects Kinigi photos with the labels from your PLANTS_HEALTH deck (`healthy`, `early_stress`, `advanced_stress`). Retrain with the same script once you have ~300 photos per class.
- **Forecaster and fault detector.** These were trained on **simulated** data, because no real logs exist yet. The numbers prove the pipeline works end to end, not that the model is accurate in your greenhouse. The API logs every ingested reading to `apps/api/data/sensor_log.csv` in the exact training format. After 3–4 weeks of real data, retrain (see below) and trust the new metrics, not these.

## Results in detail

**Photo classifier** (`models/vision/vision_meta.json`), test split 150 / 23 / 150:

| | early blight | healthy | late blight |
|---|---|---|---|
| precision | 1.00 | 0.88 | 1.00 |
| recall | 0.99 | 1.00 | 0.99 |

Confusion matrix (rows = truth): early `[149, 1, 0]`, healthy `[0, 23, 0]`, late `[0, 2, 148]`. The three errors all predicted "healthy" for a diseased leaf. At runtime the classifier averages several crops and mirror images (TTA), rejects dark, flat, blurry or leaf-less frames with a "retake" answer, and reports the ranked top two classes. It answers "uncertain" below 60% confidence or when the top two classes are within 15 points. The deployed bundle predates temperature calibration, so it still reports raw softmax scores; retraining fits a temperature on the validation split, stores it in `vision_meta.json` and reports calibrated NLL plus macro-F1 and per-class recall.

**Forecaster** (`models/forecast/forecast_metrics.json`), held-out season 5. MAE is in the sensor's unit; "skill" is error reduction versus assuming no change:

| Target | 1 h MAE | skill | 3 h MAE | skill |
|---|---|---|---|---|
| Soil moisture (% FC) | 0.39 | 50% | 0.85 | 39% |
| Soil temp (°C) | 0.06 | 88% | 0.12 | 91% |
| Air temp (°C) | 0.19 | 83% | 0.38 | 88% |
| Humidity (%) | 0.86 | 63% | 1.42 | 77% |

**Fault detector**: dropout 12/12, stuck 9/9, spike 13/13, drift 11/11; point precision 0.70, recall 0.76; 0.51 false alarms per day on clean data. At runtime, residual-only accusations (drift / disagrees with neighbours) must stay over threshold for 3 consecutive samples (15 min) before a sensor is named, so a single noisy point does not raise an alarm.

## Project layout

```
vision/train_vision.py        train + export ONNX (--mode head on CPU, --mode finetune on GPU)
vision/predict_vision.py      onnxruntime inference (no PyTorch on the Pi)
forecast/simulate_data.py     synthetic Kinigi greenhouse generator (bootstrap only)
forecast/features.py          features shared by training and runtime
forecast/train_forecast.py    forecaster + fault detector training and evaluation
forecast/predict_forecast.py  runtime: forecasts, early warnings, sensor faults
pi/agent.py                   edge agent: reads sensors → POST /api/ingest → applies the returned commands
pi/controller.py              relay driver only (GPIO); the rules live in the API
pi/sensors.py                 hardware readers; unreadable channels report null
pi/capture_dataset.py         collect labelled Kinigi photos
pi/camera.py                  CSI/USB capture used by the agent for photo checks
apps/api/                     Flask API: ingest, rules, SQLite/PostgreSQL + CSV log, SSE, forecast, vision, records
apps/api/data/                SQLite runtime store: agri-atlas.db (untracked) + sensor_log.csv (tracked export)
apps/api/scripts/             one-off tools (SQLite → PostgreSQL copy)
apps/web/                     Next.js dashboard (Vercel or local/static build served by Flask)
packages/contracts/           shared TypeScript wire contract
data/                         training/capture scratch (setup_data.sh, vision/, forecast/, pi/capture_dataset.py)
models/                       trained models (ready to use)
```

## How the pieces talk

```
Pi (edge)                         Server (apps/api)                Browser (apps/web)
pi/agent.py  -- readings -->  POST /api/ingest
             <-- commands --  rules R1-R7 + interlocks
                              SQLite or PostgreSQL + sensor_log.csv
                              GET /api/stream (SSE)  -->  Next.js dashboard
```

The Pi has no control rules of its own: it reads the sensors, posts a frame and
drives the relays to whatever states the API answers with. If the API stays
unreachable for `AGRI_FAILSAFE_SECONDS` (default 180) the agent switches every
relay off. Frames the API cannot accept are buffered to
`data/agent_queue.jsonl` and replayed in order; the API ignores a timestamp it
already stored, so a replay cannot duplicate rows.

## Dashboard pages

| URL | Page |
|---|---|
| `/` | Overview: crop cycle, headline readings, trend, AI forecast, camera |
| `/monitoring` | Every sensor channel against the Kinigi spec, stage by stage |
| `/controls` | Actuator states, manual overrides, rule set |
| `/health` | Latest Pi snapshot, AI leaf-photo check and field assessment log |
| `/analytics` | History, optimal-band tracking and summary statistics |
| `/users` | Team members, roles and access state |
| `/settings` | Farm identity, planting date, theme and data source |

`/stock` is retired: it still builds, but has no nav entry and `route-frame.tsx`
redirects it to the overview, so there is no way in from the dashboard. The face
of the app is farming/greenhouse only.

The pages are React components in `apps/web/components/pages/`, one route per
directory under `apps/web/app/`, and the wire types come from
`@agri/contracts`. `pnpm build:web` makes a normal Next build (`.next`) for
Vercel; `pnpm build:web:static` exports the site to `apps/web/out` for a
Pi-local Flask build. The Railway `Dockerfile` packages only the API and
models; the dashboard deploys separately on Vercel against that API.

## Accounts and access

The dashboard uses invite-only username/email and password accounts. The first
account becomes the farm administrator. Each user row carries a reusable,
email-bound `invite_code` column: an Admin sets it in **Users** (PATCH
`/api/users/<id>` with `inviteCode`), and registering with that code and the
user's email creates the account with that user's role. For the very first
account on a fresh database, set the seeded administrator's code directly:

```sql
UPDATE users SET invite_code = 'KINIGI-XXXXXXXX' WHERE email = 'you@example.rw';
```

then register at `/auth/create-account` with that email and code. As a fallback for
a brand-new deployment with no code in the database yet, the one-time
`AGRI_BOOTSTRAP_INVITE` environment variable still creates the first Admin:

```bash
AGRI_BOOTSTRAP_INVITE='paste-the-generated-code-here' \
AGRI_INGEST_TOKEN='replace-with-a-long-random-secret' \
AGRI_PLANTING=2026-08-10 python apps/api/run.py
```

After the administrator signs in, create email-bound, single-use invitations
from **Users → Invite an account**. Invite codes expire after seven days.
Passwords are stored as scrypt hashes; sessions use HttpOnly cookies and expire
after 12 hours. Set `AGRI_COOKIE_SECURE=1` when the API is served over HTTPS;
leave it unset for local HTTP development.

Dashboard API routes require a signed-in account. Viewer accounts are
read-only; only Admin accounts can manage users, invitations and farm reset.
The Pi continues to use `X-Agri-Device-Token` for ingest and photo results. Manual
actuator changes use the signed-in dashboard session (no separate control token). Google sign-in
is still unavailable; it needs a separate OAuth integration.

**Forgot password.** With email configured (`AGRI_RESEND_API_KEY`, or
`AGRI_SMTP_HOST` plus `AGRI_SMTP_FROM`/`AGRI_SMTP_USER`), "Forgot password?" on
the sign-in page emails a single-use `/auth/reset-password/?token=…` link valid
for `AGRI_RESET_TTL_MINUTES` (default 30). Resend uses HTTPS and works on
Railway Free/Hobby/Trial, where outbound SMTP is blocked; when both providers
are set Resend wins. Saving the new password signs out every existing session
for that account. Without either provider the page reports that reset email is
not configured.

Sign-in, registration and both password-reset endpoints share a DB-backed
throttle: 10 failed attempts per IP and per account/token in 15 minutes by
default (`AGRI_AUTH_RATE_LIMIT`, `AGRI_AUTH_RATE_WINDOW_SECONDS`). The counters
live in `auth_rate_limits`, so restarts and extra workers see the same state.
Behind Railway set `AGRI_PROXY_DEPTH=1` so the real client IP is used instead of
the proxy address.

**SMS alerts.** Set `AGRI_OPENSMS_API_KEY` on the API to enable SMS through a
paired [OpenSMS](https://opensms.dev) gateway. Administrators save E.164 phone
numbers in **Settings → SMS notifications**; new `warn` and `crit` alerts queue
one message per active number, while deduped alerts and `info`/`good` alerts do
not send. Each send carries a stable `Idempotency-Key`, and the OpenSMS job id
and status are stored in `sms_messages` for the dashboard log. `AGRI_OPENSMS_BASE_URL`
defaults to `https://opensms.dev`; `AGRI_SMS_TIMEOUT_SECONDS` (default 8) bounds
the network call. A missing key disables SMS without affecting in-app alerts.
OpenSMS status `sent` means the paired phone accepted the handoff, not that the
message was delivered to the handset.

**Email alerts.** The same email settings (Resend HTTPS or `AGRI_SMTP_*`) used
for password reset also send alert email to farmers and managers with a
smartphone. Administrators save addresses in **Settings → Email notifications**;
new `warn` and `crit` alerts send one plain-text email per active address with
the full alert detail, while deduped and `info`/`good` alerts do not. Each
attempt is stored in `email_messages` for the dashboard log and email failures
never fail the alert POST. Without either provider email is disabled and
in-app alerts still work.

**Styling.** Tailwind CSS v4 (through `@tailwindcss/turbopack`, the Next 16
default) plus shadcn/ui primitives in `apps/web/components/ui/`
(`Button`, `Card`, `Badge`, `ToggleGroup`, `Table`, `Dialog`, `Input`,
`Skeleton`, `ConfirmAction`). Two rules keep it coherent:

- `apps/web/app/globals.css` imports Tailwind's `theme` and `utilities`
  layers only — **not** preflight, because `styles/base.css` is already the
  reset for this dashboard.
- `@theme inline` maps Tailwind's colour/radius names onto the existing CSS
  variables in `styles/tokens.css`, so `bg-card`, `text-ink-2`, `border-line`
  and shadcn's `bg-background`/`text-foreground` all resolve to the same palette
  in light and dark mode. There is one palette, in one file.

Bespoke visuals (the crop-cycle strip, chart wrapper, camera frame, result
panels, checkboxes) stay in `styles/components.css`. To add a shadcn component,
run `pnpm dlx shadcn@latest add <name>` inside `apps/web`; `components.json`
already points at `@/components/ui` and this stylesheet.

Live readings arrive over SSE (`/api/stream`) every `AGRI_STREAM_SECONDS`
(default `1`); the dashboard reconnects automatically and falls back to HTTP
polling if the stream drops. `/api/readings` carries `_meta.stale` and
`_meta.last_seen`, so the UI can say "Pi offline" instead of showing old numbers
as live.

## Run it

Two processes. The API runs on a server (or a laptop while developing):

```bash
pip install -r apps/api/requirements.txt
AGRI_INGEST_TOKEN='replace-with-a-long-random-secret' \
AGRI_PLANTING=2026-08-10 python apps/api/run.py     # http://<server>:8000
# For an HTTPS deployment also set AGRI_COOKIE_SECURE=1.
```

and the agent runs on the Pi:

```bash
pip install -r requirements-pi.txt
AGRI_API_BASE=https://farm.example.com \
AGRI_INGEST_TOKEN='replace-with-a-long-random-secret' \
python pi/agent.py
# one frame and exit:            python pi/agent.py --once
# read the sensors, no network:  python pi/agent.py --check
# periodic photo check:          AGRI_VISION_SECONDS=3600
```

### Hosted (Railway API + Vercel dashboard)

`Dockerfile`, `railway.json` and `.dockerignore` deploy the API and models to
Railway. The Next.js dashboard deploys separately on Vercel, configured with
`NEXT_PUBLIC_API_BASE` pointing at the Railway API (it defaults to
`https://agri-atlas-api.up.railway.app` when left unset on Vercel). Set
`AGRI_CORS_ORIGINS` to the Vercel origin, `AGRI_COOKIE_SAMESITE=none`,
`AGRI_COOKIE_SECURE=1`, and `AGRI_DASHBOARD_URL` to the Vercel dashboard so `/`
on Railway redirects there. Railway needs the Postgres plugin
(`AGRI_DATABASE_URL`) because the container filesystem is ephemeral.
Step-by-step instructions: [`DEPLOY.md`](DEPLOY.md).

`AGRI_POST_SECONDS` overrides the sampling interval; otherwise the agent follows
the `interval_s` the API sends (default `AGRI_LOG_SECONDS`, 300). When
`AGRI_INGEST_TOKEN` is unset the API only accepts ingest from loopback, so apublic deployment cannot be written to anonymously.

Forecasts need at least 1 hour of logged data (13 samples at 5-minute
intervals). Between 1 and 3 hours the endpoint holds the current values
(`method: "persistence"`, `limited_history: true`) and the dashboard says it is
warming up; the LightGBM 1 h / 3 h forecast starts once the 3-hour warm-up
window is full. 12 hours gives the fault detector full context. Channels the
hardware cannot read are reported as `null` and shown as "No data" — there is no
simulator, so a value on screen is a measured value.

API: `POST /api/ingest` (device frames, `X-Agri-Device-Token`), `GET /api/device`,
`GET /api/readings`, `GET /api/stream` (SSE), `GET /api/history`, `GET /api/forecast`,
`GET /api/actuators`, `POST /api/actuators` (manual mode; requires
`X-Agri-Control-Token`), `POST /api/vision` (uploaded photo), `POST /api/vision/result`
(the Pi posts its classification + snapshot), `GET /api/vision/latest`,
`GET /api/vision/frame`, `POST /api/vision/request`, `GET /api/auth/session`,
`POST /api/auth/login`, `POST /api/auth/register`, `POST /api/auth/logout`,
and Admin-only invitation routes at `/api/auth/invites`.

Enter the same `AGRI_CONTROL_TOKEN` on the Settings page to enable physical manual controls; the browser keeps it only for the current session. Controls are disabled if the token is unset. The override is stored by the API and reaches the Pi on its next ingest, so no inbound connection to the Pi is ever needed. Irrigation has a hard interlock when soil O₂ is below 8% or unavailable, and acid/alkali cannot run together. Readings are stored in `apps/api/data/agri-atlas.db` (or in PostgreSQL when `AGRI_DATABASE_URL` is set) and exported to the CSV `apps/api/data/sensor_log.csv` (that one is tracked, the database is not).

Photo checks run on the Pi: the agent captures a frame, classifies it with the ONNX model and posts the label, confidence, class probabilities and JPEG to `/api/vision/result`, where they are stored. An uploaded photo is classified by the API instead. The Frame view always shows the newest stored snapshot, not a live video feed.

For the systemd services, put the secrets in drop-ins so they stay out of git:

```ini
# server, /etc/systemd/system/agri-atlas-2.service
[Service]
Environment="AGRI_INGEST_TOKEN=replace-with-a-long-random-secret"
Environment="AGRI_COOKIE_SECURE=1"

# Pi, /etc/systemd/system/agri-atlas-agent.service
[Service]
Environment="AGRI_API_BASE=https://farm.example.com"
Environment="AGRI_INGEST_TOKEN=replace-with-a-long-random-secret"
```

Then `sudo systemctl daemon-reload && sudo systemctl restart agri-atlas-2` (and
`agri-atlas-agent` on the Pi) and enter that control token on the Settings page.
Do not commit the real tokens to the repository.

Edit `pi/sensors.py` (register maps, calibration) and `RELAY_PINS` in
`pi/controller.py` to match your wiring.

## Database

SQLite is the default and needs no service: `apps/api/data/agri-atlas.db`. Point
`AGRI_DATABASE_URL` at a PostgreSQL server to move the same data into
PostgreSQL — nothing else changes, the Pi and the dashboard keep the same API:

```bash
# production: a managed or self-hosted PostgreSQL
export AGRI_DATABASE_URL='postgresql://agri:password@db.example.com:5432/agri'
python apps/api/run.py           # creates the schema on first boot, then seeds defaults
```

The API picks the engine at boot: `postgres` when `AGRI_DATABASE_URL` is set,
`sqlite` otherwise. If the URL is set but the server is **not reachable** (no
local PostgreSQL running, a managed instance still booting, a wrong host), the
API probes it once, keeps working on the SQLite file and says so — in the boot
log and in `/api/health`:

```bash
curl -s localhost:8000/api/health | jq .database
# {"backend":"sqlite","path":".../agri-atlas.db","readable":true,
#  "requested":"postgres","fallback_reason":"connection refused ..."}
```

Set `AGRI_DB_FALLBACK=0` to turn that off and make an unreachable PostgreSQL a
startup error instead; do that on a hosted deploy, where the fallback file lives
on a filesystem the platform wipes. `/api/health` reports which engine answered,
with the password stripped from the URL. Everything below applies to both:

- **Schema** — `SCHEMA` (SQLite) and `SCHEMA_POSTGRES` (PostgreSQL) live side by
  side in `apps/api/agri_api/services/store.py`; a test fails when the two drift
  apart. Create/manage tables by starting the API, not by hand.
- **Portability** — queries are written once with `?` placeholders. The shim in
  `services/db.py` translates placeholders, types, generated ids (`RETURNING id`),
  write locks and integrity errors. Add a query there, not with engine-specific
  SQL.
- **camelCase columns** (`airTemp`, `soilTemp`, `soilO2`) are quoted in the
  PostgreSQL DDL so the JSON payload and CSV keep their names.
- **Migrations** — a schema change must be added to both DDL strings. There is no
  migration runner: new tables appear on boot, but a new column on an existing
  table needs an `ALTER TABLE` in both engines (SQLite and PostgreSQL accept the
  same `ALTER TABLE ... ADD COLUMN`).
- **Moving existing rows** — copy the SQLite file into an empty PostgreSQL
  database once, then retire it:

  ```bash
  python apps/api/scripts/migrate_sqlite_to_postgres.py \
      --sqlite apps/api/data/agri-atlas.db --database-url "$AGRI_DATABASE_URL" --dry-run
  # drop --dry-run to copy; safe to re-run, it skips rows that already exist
  ```

  It keeps primary keys, copies the device token in `app_config` (so the Pi does
  not need re-pairing), moves identity sequences past the copied ids, and compares
  row counts at the end.
- **Connection use** — one short-lived connection per call, same as SQLite. On a
  remote server that means a TLS handshake per request; keep the API and the
  database on the same network, or introduce a pool before raising the sampling
  rate.
- **Tests** — the suite runs on SQLite. `AGRI_TEST_DATABASE_URL` (database name
  must contain `test`) enables `apps/api/tests/test_postgres_live.py`, which
  truncates its tables and covers ingest, ids, auth and invites against the real
  engine.

## Retrain

```bash
pip install -r requirements-train.txt
./setup_data.sh                                   # weights, PlantVillage, synthetic logs

# photo model: same command for your Kinigi water-stress photos
python vision/train_vision.py --data data/images --out models/vision
python vision/train_vision.py --data data/kinigi_images --out models/vision --mode finetune --epochs 25   # GPU

# prints the per-class report, macro-F1, per-class recall and the fitted temperature;
# vision_meta.json stores them (temperature + calibrated flag are picked up by the runtime)

# forecaster on real logs (take apps/api/data/sensor_log.csv from the API host; needs 3+ seasons
# or blocks in the 'greenhouse' column for the train/val/test split)
cd forecast && python train_forecast.py --data ../apps/api/data/sensor_log.csv --faults none --out ../models/forecast
```

Copy the new `models/` folder to the API host (forecast) and to the Pi (vision),
then restart both services. Keep `scikit-learn` and `lightgbm` versions the same
wherever they are imported.

Sources: Kinigi thresholds from *SPEC-KINIGI-AIR-002* and *Soil Conditions Specification v2.0*; visual signs from *PLANTS_HEALTH*; leaf images from the PlantVillage dataset (Hughes & Salathé, 2015; github.com/spMohanty/PlantVillage-Dataset, check its license before commercial use).
