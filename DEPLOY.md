# Deploy — Vercel (dashboard) + Railway (Flask API)

The Pi stays the edge: `pi/agent.py` keeps reading sensors and driving relays.
What changes is where the Flask API and the dashboard live.

```
Browser ── HTTPS ──> Vercel   (static/Next dashboard)
        └─ HTTPS ──> Railway  (Flask + models/, SSE /api/stream)
Pi      ── HTTPS ──> Railway  (POST /api/ingest, token in the header)
```

The repo already contains everything Railway needs:

| File | Purpose |
|---|---|
| `Dockerfile` | Python 3.13 + requirements + `models/` |
| `.dockerignore` | keeps the image small (no `node_modules`, no `apps/web`) |
| `railway.json` | Dockerfile builder, `/api/health` healthcheck, restart policy |
| `apps/api/run.py` | binds `0.0.0.0` and honours `PORT` |

---

## 1. Railway — API

### 1.1 Create the service

1. <https://railway.com/new> → **Deploy from GitHub repo** → `agriatlas4-debug/Agri-atlas-2`.
2. Railway reads `railway.json` and builds the `Dockerfile`. Do **not** set a
   root directory — `config.py` resolves models as `parents[3]`, so the image
   must keep the repo layout (`/app/models`, `/app/apps/api/...`).

### 1.2 Add PostgreSQL

Project → **+ New** → **Database** → **PostgreSQL**.

Railway runs containers on an ephemeral filesystem: without Postgres, the
SQLite file and `sensor_log.csv` are wiped on every deploy.

### 1.3 Variables

Service → **Variables** → add (`.env.example` in the repo mirrors this list):

| Variable | Value |
|---|---|
| `AGRI_DATABASE_URL` | `${{Postgres.DATABASE_URL}}` (reference, not a copy) |
| `AGRI_INGEST_TOKEN` | `openssl rand -hex 32` — the Pi sends the same value |
| `AGRI_BOOTSTRAP_INVITE` | one-time code for the first Admin, then delete it |
| `AGRI_PLANTING` | `2026-08-10` |
| `AGRI_SEASON` | `1` |
| `AGRI_COOKIE_SECURE` | `1` |
| `AGRI_COOKIE_SAMESITE` | `lax` on one domain, **`none`** for `*.vercel.app` + `*.up.railway.app` |
| `AGRI_CORS_ORIGINS` | `https://<your-dashboard-domain>` (comma-separated, no trailing slash) |
| `AGRI_DASHBOARD_URL` | `https://<your-dashboard-domain>` so `/` on the API redirects to Vercel |

Optional: `AGRI_STALE_SECONDS` (900), `AGRI_LOG_SECONDS` (300),
`AGRI_STREAM_SECONDS` (1).

### 1.4 Public domain

Service → **Settings** → **Networking** → **Generate Domain**
(`agri-atlas-api-production.up.railway.app`), or attach `api.example.rw`.

### 1.5 Deploy and verify

```bash
curl -s https://<railway-domain>/api/health | jq '{ok, database, models, device}'
```

Expected: `"database": {"backend": "postgres", ...}`, `"models": {"forecast": true, "vision": true}`.
First boot runs `store.migrate()`, so tables are created automatically.

### 1.6 Create the first administrator

`/api/auth/register` requires an allowed `Origin`, so send it explicitly:

```bash
curl -s -X POST https://<railway-domain>/api/auth/register \
  -H 'Content-Type: application/json' \
  -H "Origin: https://<your-dashboard-domain>" \
  -d '{
    "firstName": "Jean",
    "lastName": "Paul",
    "username": "jp",
    "email": "jp@example.rw",
    "password": "a-12-character-password",
    "inviteCode": "<AGRI_BOOTSTRAP_INVITE>"
  }'
```

Then remove `AGRI_BOOTSTRAP_INVITE` from Railway (it is only for account #1);
later accounts come from Users → Invites.

---

## 2. Vercel — dashboard

1. **Add New → Project → Import** the same repo.
2. Settings:

| Field | Value |
|---|---|
| Framework Preset | Next.js |
| Root Directory | repo root (leave empty) |
| Build Command | `pnpm build:web` |
| Output Directory | default (no `out` override) |
| Env | `NEXT_PUBLIC_API_BASE=https://<railway-domain>` |

`NEXT_PUBLIC_*` is inlined at build time — change it, then **redeploy**.

The dashboard is a normal Next build on Vercel. The static export
(`pnpm build:web:static` → `apps/web/out`) is only for the Pi.

---

## 3. Pi — point the agent at Railway

`/etc/agri-atlas/agent.env`:

```
AGRI_API_BASE=https://<railway-domain>
AGRI_INGEST_TOKEN=<same value as Railway>
```

```bash
sudo systemctl restart agri-atlas-agent
journalctl -u agri-atlas-agent -n 20 --no-pager
```

The agent is outbound-only, so no tunnel or port-forward is needed. Keep the
local dashboard (`agri-atlas-2.service`, port 8000) if you want an offline copy;
it reads the same Pi-local SQLite file.

After the first successful ingest, rotate the device token in
Settings → Device token (the DB value overrides the env fallback).

---

## 4. Check the whole path

| Check | Expected |
|---|---|
| `GET /api/health` | `ok: true`, `backend: postgres` |
| Dashboard sign-in | persists after refresh |
| Overview page | live values, not "No data" |
| `GET /api/forecast` | `503` until 13 real rows exist, then `200` |
| Photo upload (Health) | returns a label (onnxruntime is in the image) |
| Relay toggle (Controls) | Pi journal shows the command applied |

---

## Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| Build fails: `No matching distribution` | Python version has no wheel for a pin | keep `python:3.13-slim` (matches the pins) |
| **502 `connection refused` on every path** | nothing is listening: startup crash, or the `/api/health` check returns 401 | read the deploy logs; `/api/health` is public since `7217f9a`, make sure the deployed commit includes it |
| `/api/health` 502 after deploy | app not listening on `$PORT` | `run.py` handles `PORT`; check the deploy logs |
| Login succeeds but session is lost | cookie dropped cross-site | `AGRI_COOKIE_SAMESITE=none` (forces `Secure`) |
| Login 403 "origin is not allowed" | CORS list | add the exact dashboard origin |
| Every page "Failed to fetch" | `NEXT_PUBLIC_API_BASE` unset | set it, redeploy Vercel |
| `forecast: false` in health | model file missing | keep the repo root as build context |
| Data disappears after redeploy | no database attached | `AGRI_DATABASE_URL` must point at Postgres |
| `database.backend` says `sqlite` though the variable is set | Postgres unreachable at boot | read `database.fallback_reason` in `/api/health`; set `AGRI_DB_FALLBACK=0` to make it fatal |
| password visible in `/api/health` | malformed DSN (quotes, unresolved `${{...}}`) | paste the reference without quotes; it now prints `<invalid dsn>` instead |
| `no pq wrapper available` | psycopg without binary wheel | `psycopg[binary]` is in requirements |
| SSE reconnects every second | proxy buffering | talk to Railway directly, not through Vercel rewrites |

## Costs / limits to expect

- Railway image is ~700 MB (onnxruntime + pandas + LightGBM). If you never
  upload photos from the dashboard, dropping `onnxruntime` and `pillow` from
  `apps/api/requirements.txt` cuts it roughly in half; `/api/vision` then
  returns 503 and the Pi keeps classifying locally.
- Upload body limit is 16 MB (`MAX_CONTENT_LENGTH`).
- `GET /api/stream` is a long-lived SSE connection; one per open dashboard tab.
