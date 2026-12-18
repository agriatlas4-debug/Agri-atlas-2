# Deploy — API on Railway, Next.js dashboard on Vercel

The Pi stays the edge: `pi/agent.py` keeps reading sensors and driving relays.
Railway runs the Flask API and the models; Vercel builds and serves the Next.js
dashboard against that API:

```
Browser ── HTTPS ──> Vercel    (Next.js dashboard)
   │
   └── HTTPS ──────> Railway   (Flask API + models)
Pi      ── HTTPS ──> Railway   (POST /api/ingest, token in the header)
```

`Dockerfile` contains only the Python API and models. The dashboard is built
by Vercel from `apps/web`; cross-site sessions use `AGRI_COOKIE_SAMESITE=none`,
CORS allows the Vercel origin, and `AGRI_DASHBOARD_URL` sends browsers opening
the Railway domain to the Vercel dashboard.

## 1. Railway — API only

### 1.1 Create the service

1. <https://railway.com/new> → **Deploy from GitHub repo**.
2. Railway reads `railway.json` and builds the `Dockerfile`. Do **not** set a
   root directory — `config.py` resolves models as `parents[3]`, so the image
   must keep the repo layout.
3. Redeploy after pushing to the connected branch.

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
| `AGRI_COOKIE_SAMESITE` | `none` (dashboard on Vercel, API on Railway) |
| `AGRI_CORS_ORIGINS` | your Vercel origin, e.g. `https://your-app.vercel.app` |
| `AGRI_DASHBOARD_URL` | the Vercel dashboard URL; `/` on Railway redirects there |
| `AGRI_PROXY_DEPTH` | `1` on Railway |
| `AGRI_DB_FALLBACK` | `0` (fail loudly if Postgres is unreachable) |
| `AGRI_RESEND_API_KEY` | Resend HTTPS API key — required for email on Railway Free/Hobby/Trial, since outbound SMTP is blocked |
| `AGRI_SMTP_FROM` | verified sender address for Resend (or SMTP sender) |

Optional: `AGRI_STALE_SECONDS` (900), `AGRI_LOG_SECONDS` (300),
`AGRI_STREAM_SECONDS` (1).

### 1.4 Public domain

Service → **Settings** → **Networking** → **Generate Domain**
(`agri-atlas-api.up.railway.app`), or attach `api.example.rw`.

### 1.5 Deploy and verify

```bash
curl -s https://<railway-domain>/api/health | jq '{ok, database, models, device}'
```

Expected: `"database": {"backend": "postgres", ...}`, `"models": {"forecast": true, "vision": true}`.
First boot runs `store.migrate()`, so tables are created automatically.

### 1.6 Create the first administrator

`/api/auth/register` requires an allowed `Origin`, so send the Vercel origin
explicitly:

```bash
curl -s -X POST https://<railway-domain>/api/auth/register \
  -H 'Content-Type: application/json' \
  -H "Origin: https://your-app.vercel.app" \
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

## 2. Vercel — Next.js dashboard

1. Import this repository into Vercel (pnpm workspace; Next.js app lives in
   `apps/web`).
2. Set `NEXT_PUBLIC_API_BASE=https://<railway-domain>` in the Vercel project
   environment. If it is left unset on Vercel, `next.config.ts` defaults to
   `https://agri-atlas-api.up.railway.app`; local dev still uses
   `http://localhost:8000` and Pi static exports stay same-origin.
3. Deploy. The dashboard and API are on different origins, so keep
   `AGRI_COOKIE_SAMESITE=none`, `AGRI_COOKIE_SECURE=1`, and the Vercel origin
   in `AGRI_CORS_ORIGINS` on Railway.
4. Update `AGRI_CORS_ORIGINS` and `AGRI_DASHBOARD_URL` whenever the Vercel
   domain changes, then redeploy/restart Railway.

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

## 4. Check the whole path

| Check | Expected |
|---|---|
| `GET /` on the Railway domain | redirect to the Vercel dashboard |
| `GET /api/health` | `ok: true`, `backend: postgres` |
| Vercel dashboard sign-in | persists after refresh |
| Overview page | live values, not "No data" |
| `GET /api/forecast` | `200` once the core climate channels have real rows |
| Photo upload (Health) | returns a label (onnxruntime is in the image) |
| Relay toggle (Controls) | Pi journal shows the command applied |

---

## Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| Deploy succeeds but `/` redirects to a Vercel URL | expected on the API-only Railway deploy | open the Vercel dashboard URL instead |
| `/` returns the JSON error "This host serves the Agri-Atlas API only" | `AGRI_DASHBOARD_URL` is unset | set `AGRI_DASHBOARD_URL` to the Vercel dashboard URL |
| **502 `connection refused` on every path** | nothing is listening: startup crash, or the `/api/health` check returns 401 | read the deploy logs; `/api/health` is public since `7217f9a`, make sure the deployed commit includes it |
| `/api/health` 502 after deploy | app not listening on `$PORT` | `run.py` handles `PORT`; check the deploy logs |
| Every page "Failed to fetch" | `NEXT_PUBLIC_API_BASE` unset/wrong for the Vercel build | set it in Vercel and redeploy |
| Login succeeds but session is lost across origins | cookie dropped by cross-site rules | set `AGRI_COOKIE_SECURE=1`, `AGRI_COOKIE_SAMESITE=none`, and include the exact Vercel origin in `AGRI_CORS_ORIGINS` |
| Email fails with `[Errno 101] Network is unreachable` | outbound SMTP is blocked on Railway Free/Hobby/Trial | set `AGRI_RESEND_API_KEY` and a verified `AGRI_SMTP_FROM`; Resend sends over HTTPS port 443 and takes priority over SMTP |
| `Resend returned HTTP 403/422` | sender domain/address not verified for the API key | verify the sender domain in Resend and use an address from it in `AGRI_SMTP_FROM` |
| CORS error in the browser console | Vercel origin not in `AGRI_CORS_ORIGINS` | add the exact origin (scheme + host, no trailing slash) and redeploy Railway |
| `forecast: false` in health | model file missing | keep the repo root as build context |
| Data disappears after redeploy | no database attached | `AGRI_DATABASE_URL` must point at Postgres |
| `database.backend` says `sqlite` though the variable is set | Postgres unreachable at boot | read `database.fallback_reason` in `/api/health`; set `AGRI_DB_FALLBACK=0` to make it fatal |
| password visible in `/api/health` | malformed DSN (quotes, unresolved `${{...}}`) | paste the reference without quotes; it now prints `<invalid dsn>` instead |
| `no pq wrapper available` | psycopg without binary wheel | `psycopg[binary]` is in requirements |
| SSE reconnects every second | proxy buffering | talk to Railway directly, not through a separate proxy/rewrite |

## Costs / limits to expect

- Railway image is ~700 MB (onnxruntime + pandas + LightGBM). If you never
  upload photos from the dashboard, dropping `onnxruntime` and `pillow` from
  `apps/api/requirements.txt` cuts it roughly in half; `/api/vision` then
  returns 503 and the Pi keeps classifying locally.
- Vercel builds and serves the Next.js dashboard separately; the Railway image
  does not include a Node build stage.
- Upload body limit is 16 MB (`MAX_CONTENT_LENGTH`).
- `GET /api/stream` is a long-lived SSE connection; one per open dashboard tab.
