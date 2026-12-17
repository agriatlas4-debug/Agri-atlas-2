# Agri-Atlas API + dashboard image for a hosted container (Railway, Fly, any Docker host).
#
# The Pi does not use this file: it runs apps/api/run.py straight from the
# checkout. This image packages the Flask API, the two model bundles in
# models/, and the statically exported Next.js dashboard, which Flask serves on
# the same origin at `/` (apps/api/agri_api/web.py). One deploy, one domain,
# no CORS and no cross-site cookies.
#
# Build:  docker build -t agri-atlas-api .
# Run:    docker run -p 8000:8000 -e AGRI_DATABASE_URL=... agri-atlas-api

# ---- Stage 1: export the dashboard (Next.js static build) -------------------
FROM node:22-bookworm-slim AS web-build

ENV NEXT_TELEMETRY_DISABLED=1
WORKDIR /repo

# pnpm is pinned in package.json; install that exact version into the stage.
RUN npm install -g pnpm@12.6.0

# Workspace manifests first so the dependency layer caches across source edits.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/web/package.json apps/web/package.json
COPY packages/contracts/package.json packages/contracts/package.json
RUN pnpm install --frozen-lockfile --filter @agri/web...

# Source for the dashboard and the shared contracts it imports.
COPY packages/contracts packages/contracts
COPY apps/web apps/web

# NEXT_PUBLIC_API_BASE is deliberately unset: api.ts then calls /api on the
# same origin this container serves.
RUN pnpm build:web:static

# ---- Stage 2: API + models + exported dashboard ------------------------------
FROM python:3.13-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1

# LightGBM and onnxruntime link against libgomp at import time; slim has no
# compiler toolchain, so install just that runtime library.
RUN apt-get update \
 && apt-get install -y --no-install-recommends libgomp1 \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Dependency layer first: it only rebuilds when requirements.txt changes.
COPY apps/api/requirements.txt apps/api/requirements.txt
RUN pip install -r apps/api/requirements.txt

# config.py resolves the repo root as parents[3]; keep the layout intact.
COPY . .

# The exported dashboard Flask serves at `/`. .dockerignore keeps any local
# apps/api/static_build out of the context, so this is always the fresh build.
COPY --from=web-build /repo/apps/web/out apps/api/static_build

EXPOSE 8000

# run.py binds 0.0.0.0 and reads PORT (Railway) or AGRI_PORT (Pi / local).
CMD ["python", "apps/api/run.py"]
