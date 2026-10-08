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
pi/server.py                  HTTP API + dashboard + 5-min logger + rule engine
pi/controller.py              Kinigi rules R1–R7 → relays (gpiozero)
pi/sensors.py                 hardware readers with simulator fallback
pi/capture_dataset.py         collect labelled Kinigi photos
pi/static/agri-atlas.html     dashboard (auto-connects when served from the Pi)
models/                       trained models (ready to use)
```

## Run on the Raspberry Pi

```bash
pip install -r requirements-pi.txt
AGRI_PLANTING=2026-08-10 python pi/server.py        # add AGRI_SIMULATE=1 to test without sensors
# open http://<pi-address>:8000
```

The dashboard switches to the live feed by itself and shows the **AI forecast** card (Overview) and **AI photo check** (Camera & plant health). Forecasts need at least 1 hour of logged data; 12 hours gives the fault detector full context.

API: `GET /api/readings`, `GET /api/forecast`, `POST /api/vision` (image bytes), `GET /api/vision/camera`, `GET /api/actuators`.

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
