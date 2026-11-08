# Agri-Atlas AI: Kinigi potato models

Two trained models plus the Raspberry Pi server that runs them behind the Agri-Atlas dashboard.

| Model | What it does | Trained on | Test result |
|---|---|---|---|
| **Plant photo classifier** (MobileNetV3-Large, ONNX) | Leaf photo → healthy / early blight / late blight, with advice | PlantVillage potato leaves, 2,152 real photos | **99.1% accuracy** on 323 held-out photos |
| **Sensor forecaster** (8 LightGBM models) | Soil moisture, soil temp, air temp, humidity **1 h and 3 h ahead**, plus early warnings against the Kinigi spec | Synthetic greenhouse data (6 seasons × 115 days, 5-min) | 39–91% lower error than "no change" baseline |
| **Sensor-fault detector** (5 LightGBM nowcast models + calibrated thresholds) | Names the sensor that is stuck, drifting, spiking or silent | Same synthetic data, faults injected | 45/45 injected faults caught, ~0.5 false alarms/day |

## Read this first: what the results do and don't mean

- **Photo model.** The data is real, but PlantVillage photos are single leaves on plain backgrounds in good light. Expect lower accuracy on field photos of whole Kinigi plants. It detects **disease**, not water stress: no public water-stress dataset exists. `pi/capture_dataset.py` collects Kinigi photos with the labels from your PLANTS_HEALTH deck (`healthy`, `early_stress`, `advanced_stress`). Retrain with the same script once you have ~300 photos per class.
- **Forecaster and fault detector.** These were trained on **simulated** data, because no real logs exist yet. The numbers prove the pipeline works end to end, not that the model is accurate in your greenhouse. The Pi server logs every reading to `data/sensor_log.csv` in the exact training format. After 3–4 weeks of real data, retrain (see below) and trust the new metrics, not these.

## Results in detail

**Photo classifier** (`models/vision/vision_meta.json`), test split 150 / 23 / 150:

| | early blight | healthy | late blight |
|---|---|---|---|
| precision | 1.00 | 0.88 | 1.00 |
| recall | 0.99 | 1.00 | 0.99 |

Confusion matrix (rows = truth): early `[149, 1, 0]`, healthy `[0, 23, 0]`, late `[0, 2, 148]`. The three errors all predicted "healthy" for a diseased leaf. Below 60% confidence the model answers "uncertain" and asks for a better photo.

**Forecaster** (`models/forecast/forecast_metrics.json`), held-out season 5. MAE is in the sensor's unit; "skill" is error reduction versus assuming no change:

| Target | 1 h MAE | skill | 3 h MAE | skill |
|---|---|---|---|---|
| Soil moisture (% FC) | 0.39 | 50% | 0.85 | 39% |
| Soil temp (°C) | 0.06 | 88% | 0.12 | 91% |
| Air temp (°C) | 0.19 | 83% | 0.38 | 88% |
| Humidity (%) | 0.86 | 63% | 1.42 | 77% |

**Fault detector**: dropout 12/12, stuck 9/9, spike 13/13, drift 11/11; point precision 0.70, recall 0.76; 0.51 false alarms per day on clean data.

## Project layout

```
vision/train_vision.py        train + export ONNX (--mode head on CPU, --mode finetune on GPU)
vision/predict_vision.py      onnxruntime inference (no PyTorch on the Pi)
forecast/simulate_data.py     synthetic Kinigi greenhouse generator (bootstrap only)
forecast/features.py          features shared by training and runtime
forecast/train_forecast.py    forecaster + fault detector training and evaluation
forecast/predict_forecast.py  runtime: forecasts, early warnings, sensor faults
pi/server.py                  HTTP API + WebSocket live feed + dashboard + 5-min logger + rule engine
pi/controller.py              Kinigi rules R1–R7 → relays (gpiozero)
pi/sensors.py                 hardware readers; unreadable channels report null
pi/capture_dataset.py         collect labelled Kinigi photos
pi/web/templates/             HTML pages (index, monitoring, controls, …)
pi/web/assets/css/            design tokens, base, layout and component styles
pi/web/assets/js/core/        shared state, spec, API, rules, charts and shell
pi/web/assets/js/pages/       one ES module per page
models/                       trained models (ready to use)
```

## Dashboard pages

| URL | Page |
|---|---|
| `/` | Overview: crop cycle, headline readings, trend, AI forecast, camera |
| `/monitoring` | Every sensor channel against the Kinigi spec, stage by stage |
| `/controls` | Actuator states, manual overrides, rule set |
| `/health` | Live camera, AI leaf-photo check and field assessment log |
| `/stock` | Inventory, minimum levels and low-stock alerts |
| `/alerts` | Out-of-range readings and the acknowledgement log |
| `/analytics` | History, optimal-band tracking and summary statistics |
| `/users` | Team members, roles and access state |
| `/settings` | Farm identity, planting date, theme and data source |

The pages share `pi/web/assets/css/` and `pi/web/assets/js/core/`; each page
loads one small module from `pi/web/assets/js/pages/`. The Pi server maps the
clean URLs above to the matching template in `pi/web/templates/` and serves
`/assets/...` directly. See `pi/web/README.md` for the file map and how to add a
page.

Live readings are pushed over WebSocket (`/ws`) every `AGRI_STREAM_SECONDS`
(default `1`); the dashboard reconnects automatically and falls back to HTTP
polling if the socket drops.

## Run on the Raspberry Pi

```bash
pip install -r requirements-pi.txt
# Set a private, long token before enabling physical relay overrides.
AGRI_CONTROL_TOKEN='replace-with-a-long-random-secret' AGRI_PLANTING=2026-08-10 python pi/server.py
# Manual overrides still won't drive relays when no Pi is reachable.
# live WebSocket push interval: AGRI_STREAM_SECONDS=1 (default)
# open http://<pi-address>:8000
```

The dashboard switches to the live feed by itself and shows the **AI forecast** card (Overview) and **AI photo check** (Camera & plant health). Forecasts need at least 1 hour of logged data (13 samples at 5-minute intervals); 12 hours gives the fault detector full context. Channels the hardware cannot read are reported as `null` and shown as "No data" — there is no simulator, so a value on screen is a measured value.

API: `GET /ws` (WebSocket live feed), `GET /api/readings`, `GET /api/forecast`, `GET /api/actuators`, `POST /api/actuators` (manual mode; requires `X-Agri-Control-Token`), `POST /api/vision` (image bytes), `GET /api/vision/camera`, and `GET /api/vision/stream` (MJPEG).

Enter the same `AGRI_CONTROL_TOKEN` on the Settings page to enable physical manual controls; the browser keeps it only for the current session. Controls are disabled if the Pi token is unset. Keep the server on a trusted private network. Irrigation has a hard interlock when soil O₂ is below 8% or unavailable, and acid/alkali cannot run together. The Pi logs readings to both `data/agri-atlas.db` and the CSV export `data/sensor_log.csv`.

Camera analysis runs against a fresh Pi-camera capture or an uploaded photo. The current label, confidence, class probabilities and advice are held in browser memory only; neither images nor camera predictions are written to disk. The live video stream itself is not continuously classified.

For the systemd service, add the token with `sudo systemctl edit agri-atlas-2`:

```ini
[Service]
Environment="AGRI_CONTROL_TOKEN=replace-with-a-long-random-secret"
```

Then run `sudo systemctl daemon-reload && sudo systemctl restart agri-atlas-2` and enter that token in the dashboard Settings page. Do not commit the real token to the repository.

Edit `pi/sensors.py` (register maps, calibration) and `RELAY_PINS` in `pi/controller.py` to match your wiring.

## Retrain

```bash
pip install -r requirements-train.txt
./setup_data.sh                                   # weights, PlantVillage, synthetic logs

# photo model: same command for your Kinigi water-stress photos
python vision/train_vision.py --data data/images --out models/vision
python vision/train_vision.py --data data/kinigi_images --out models/vision --mode finetune --epochs 25   # GPU

# forecaster on real logs (copy data/sensor_log.csv from the Pi; needs 3+ seasons or blocks
# in the 'greenhouse' column for the train/val/test split)
cd forecast && python train_forecast.py --data ../data/sensor_log.csv --faults none --out ../models/forecast
```

Copy the new `models/` folder to the Pi and restart the server. Keep `scikit-learn` and `lightgbm` versions the same on both machines.

Sources: Kinigi thresholds from *SPEC-KINIGI-AIR-002* and *Soil Conditions Specification v2.0*; visual signs from *PLANTS_HEALTH*; leaf images from the PlantVillage dataset (Hughes & Salathé, 2015; github.com/spMohanty/PlantVillage-Dataset, check its license before commercial use).
