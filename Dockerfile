# Agri-Atlas API image for a hosted container (Railway, Fly, any Docker host).
#
# The Pi does not use this file: it runs apps/api/run.py straight from the
# checkout. The Next.js dashboard is deployed separately on Vercel; this image
# packages only the Flask API and the two model bundles in models/. With
# AGRI_DASHBOARD_URL set, `/` redirects to the Vercel dashboard.
#
# Build:  docker build -t agri-atlas-api .
# Run:    docker run -p 8000:8000 -e AGRI_DATABASE_URL=... agri-atlas-api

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

EXPOSE 8000

# run.py binds 0.0.0.0 and reads PORT (Railway) or AGRI_PORT (Pi / local).
CMD ["python", "apps/api/run.py"]
