# Deploy — Railway (API + dashboard)

The Pi stays the edge: `pi/agent.py` keeps reading sensors and driving relays.
Railway runs the Flask API, the models, and the statically exported Next.js
dashboard on one HTTPS domain:

```
Browser ── HTTPS ──> Railway  (Flask + models/ + dashboard at /)
Pi      ── HTTPS ──> Railway  (POST /api/ingest, token in the header)
```

`Dockerfile` is multi-stage: a Node stage runs `pnpm build:web:static` and the
Python stage copies `apps/web/out` to `apps/api/static_build`, which Flask
serves on the same origin (`apps/api/agri_api/web.py`). Same-origin hosting
means no CORS list and no cross-site cookies.

## 1. Railway — API + dashboard

### 1.1 Create the service

1. <https://railway.com/new> → **Deploy from GitHub repo**.
2. Railway reads `railway.json` and builds the multi-stage `Dockerfile`. Do
   **not** set a root directory — `config.py` resolves models as `parents[3]`
   and the web build runs from the workspace root, so the image must keep the
   repo layout.
3. Redeploy after pushing to the connected branch. The dashboard is rebuilt
   with every image build; there is no separate frontend deploy.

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
| `AGRI_COOKIE_SAMESITE` | `lax` (dashboard and API share one domain) |
| `AGRI_DB_FALLBACK` | `0` (fail loudly if Postgres is unreachable) |

With the dashboard on the same origin these are no longer required:
`AGRI_CORS_ORIGINS` (same-origin requests need no CORS) and
`AGRI_DASHBOARD_URL` (only used to redirect `/` when no dashboard build is
present). Leave them unset.

Optional: `AGRI_STALE_SECONDS` (900), `AGRI_LOG_SECONDS` (300),
`AGRI_STREAM_SECONDS` (1).

### 1.4 Public domain

Service → **Settings** → **Networking** → **Generate Domain**
(`agri-atlas-api-production.up.railway.app`), or attach `api.example.rw`.
The dashboard is at that domain's `/` and the API under `/api/*`.

### 1.5 Deploy and verify

```bash
curl -s https://<railway-domain>/api/health | jq '{ok, database, models, device}'
```

Expected: `"database": {"backend": "postgres", ...}`, `"models": {"forecast": true, "vision": true}`.
First boot runs `store.migrate()`, so tables are created automatically.

Open `https://<railway-domain>/` — the dashboard landing page should render.
`/auth/sign-in/`, `/monitoring`, `/controls`, `/health`, `/settings` etc. are
served from `apps/api/static_build`.

### 1.6 Create the first administrator

`/api/auth/register` requires an allowed `Origin`, so send it explicitly:

```bash
curl -s -X POST https://<railway-domain>/api/auth/register \
  -H 'Content-Type: application/json' \
  -H "Origin: https://<railway-domain>" \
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

## 2. Pi — point the agent at Railway

`/etc/agri-atlas/agent.env`:

```
AGRI_API_BASE=https://<railway-domain>
AGRI_INGEST_TOKEN=<same value as Railway>
```

```bash
sudo systemctl restart agri-atlas-agent
journalctl -u agri-atlas-agent -n 20 --no-pager
```

The agent is outbound-only, so no tunnel or port-forward is needed. Frames it
cannot deliver are buffered in `data/agent_queue.jsonl` and replayed
idempotently when Railway responds again.

After the first successful ingest, rotate the device token in
Settings → Device token (the DB value overrides the env fallback).

If the Pi also serves a local offline dashboard (`agri-atlas-2.service`, port
8000), it reads its own Pi-local SQLite file. That copy is separate from
Railway; build it with `pnpm build:web:static` and copy `apps/web/out` to
`apps/api/static_build` on the Pi as before.

---

## 3. Check the whole path

| Check | Expected |
|---|---|
| `GET /` on the Railway domain | Dashboard landing page HTML |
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
| Build fails in web stage: `No matching distribution` / Node errors | wrong Node version | keep `node:22-bookworm-slim` (package.json needs Node >= 20.9) |
| Build fails: `ERR_PNPM_OUTDATED_LOCKFILE` | lockfile changed without being committed | run `pnpm install` locally, commit `pnpm-lock.yaml` |
| Build fails: `/bin/sh: pnpm: not found` | pnpm layer missing | keep the `npm install -g pnpm@12.6.0` line in the `web-build` stage |
| Deploy succeeds but `/` redirects to a Vercel URL | `AGRI_DASHBOARD_URL` still set, meaning no `static_build` in the image | remove `AGRI_DASHBOARD_URL`; check the `COPY --from=web-build` line and that `.dockerignore` does not exclude the source needed by `web-build` |
| `/` returns the JSON error "This host serves the Agri-Atlas API only" | same as above: image built without the dashboard | verify deploy logs show the `pnpm build:web:static` stage ran |
| **502 `connection refused` on every path** | nothing is listening: startup crash, or the `/api/health` check returns 401 | read the deploy logs; `/api/health` is public since `7217f9a`, make sure the deployed commit includes it |
| `/api/health` 502 after deploy | app not listening on `$PORT` | `run.py` handles `PORT`; check the deploy logs |
| Login succeeds but session is lost | cookie dropped | set `AGRI_COOKIE_SECURE=1`; keep `AGRI_COOKIE_SAMESITE=lax` on the single domain |
| Every page "Failed to fetch" when the dashboard is hosted elsewhere | `NEXT_PUBLIC_API_BASE` unset/wrong for that separate build | set it at build time and redeploy, or serve the dashboard from this container |
| `forecast: false` in health | model file missing | keep the repo root as build context |
| Data disappears after redeploy | no database attached | `AGRI_DATABASE_URL` must point at Postgres |
| `database.backend` says `sqlite` though the variable is set | Postgres unreachable at boot | read `database.fallback_reason` in `/api/health`; set `AGRI_DB_FALLBACK=0` to make it fatal |
| password visible in `/api/health` | malformed DSN (quotes, unresolved `${{...}}`) | paste the reference without quotes; it now prints `<invalid dsn>` instead |
| `no pq wrapper available` | psycopg without binary wheel | `psycopg[binary]` is in requirements |
| Site unreachable from some networks (e.g. `*.vercel.app` blocked locally) | dashboard hosted on a separately deployed provider | Railway serves the dashboard itself; no Vercel deploy is needed |
| SSE reconnects every second | proxy buffering | talk to Railway directly, not through a separate proxy/rewrite |

## Costs / limits to expect

- The image grows by the dashboard export (a few MB of HTML/JS) plus the
  Node build stage runs during builds but is discarded from the final image.
  The web build adds ~1–2 minutes to a cold build.
- Railway image is ~700 MB (onnxruntime + pandas + LightGBM). If you never
  upload photos from the dashboard, dropping `onnxruntime` and `pillow` from
  `apps/api/requirements.txt` cuts it roughly in half; `/api/vision` then
  returns 503 and the Pi keeps classifying locally.
- Upload body limit is 16 MB (`MAX_CONTENT_LENGTH`).
- `GET /api/stream` is a long-lived SSE connection; one per open dashboard tab.
