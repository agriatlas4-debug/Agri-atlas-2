# Agri-Atlas — Project aims

Working document. Grounded in the current system (`README.md`, `apps/`, `pi/`, `forecast/`, `vision/`) and the Propel / AANDA pitch deck.

## The problem we are answering

Farmers in Rwanda run their fields by hand and by habit, whatever they grow:

- Only 0.1% of farming households use farm technology and 14.1% irrigate (NISR AHS 2024).
- Water, soil and crop health are checked manually, so problems are found late.
- Fertiliser, water and pesticides are applied without knowing the exact need.
- By the time disease is visible, part of the harvest is already lost.

## Overall aim

Give farmers an affordable edge-AI field kit — sensors, a camera and a controller on a Raspberry Pi, backed by a server that applies crop rules — so they can see field conditions live, catch problems early, act before a loss is locked in, and cut wasted inputs. The platform is crop-agnostic: potato, maize, beans, tomato and any other crop whose thresholds can be expressed as a rule profile.

## Specific objectives

1. **Monitor the field live.** Read air temperature and humidity, CO₂, flammable gas/smoke, and soil nitrogen, phosphorus and potassium every 5 minutes and show them on a dashboard with a clear offline/stale state. Hardware that cannot read a channel reports "No data", never a made-up number.
2. **Detect crop disease from a leaf photo.** Classify a photo on the Pi and post the result with a snapshot to the dashboard; abstain ("uncertain") below 60% confidence. The shipped model covers potato healthy / early blight / late blight at 99.1% on PlantVillage; the aim is to re-measure on field photos and extend the classifier to other crops as labelled data is collected.
3. **Forecast and warn.** Predict soil moisture, soil temperature, air temperature and humidity 1 h and 3 h ahead, raise early warnings against the active crop's spec, and flag sensors that are stuck, drifting, spiking or silent, so a bad reading never turns into a bad decision.
4. **Act automatically and safely, per crop.** Store one rule profile per crop and evaluate the active crop's profile to drive fans, dehumidifier, shade, mist, root cooling, drain, irrigation, acid and alkali relays; keep the hard interlocks (irrigation off when soil O₂ is below 8% or unreadable, acid and alkali never together); switch everything off if the API is unreachable for 180 s; buffer and replay frames without duplicating readings.
5. **Turn data into decisions for the farmer.** One dashboard for overview, monitoring, controls, crop health, analytics, per-crop rule profiles and alerts (in-app plus SMS for `warn`/`crit`), with history export and role-based access (Admin / Viewer, invite-only accounts).
6. **Make it affordable and deployable on a farm.** Use low-cost hardware and a setup that works with intermittent connectivity: the Pi needs no Node runtime or inbound connection, the server can run on SQLite or PostgreSQL, and the same kit can serve a single greenhouse or a multi-site, multi-crop pilot.

## How we will judge success

| Outcome | Measure | Status today |
|---|---|---|
| Live monitoring works on real hardware | Readings arrive at the 5-minute log cadence; stale/offline shown within `AGRI_STALE_SECONDS` | Built and tested without hardware; field uptime not yet measured |
| Disease is caught early | ≥ 95% field accuracy on potato photos; uncertain answers only on poor photos; a second crop covered with field-labelled data | 99.1% on PlantVillage lab photos; field data and extra crops not yet collected |
| Forecasts beat "no change" | ≥ 39% lower error at 1 h and 3 h on real logs, for any crop | Proven on synthetic data; needs 3–4 weeks of real logs and a retrain |
| Faults are named, not hidden | Injected stuck/drift/spike/silent/dropout faults caught with ~0.5 false alarms/day or fewer | 45/45 caught on synthetic data; to be confirmed on real logs |
| Control is safe | No irrigation with soil O₂ < 8% or unreadable; acid/alkali mutually exclusive; relays fail off when the server is gone | Built and covered by tests |
| Farmers adopt it | Pilot farms running the kit across at least two crops; unit sales and subscriptions at the price points in the pitch | Price points and demand are assumptions; pilot data pending |

## Scope boundaries (what this project is not, for now)

- **Not a farm ERP or compliance platform.** The deck mentions traceable produce and automated tax reporting; the shipped dashboard is deliberately farming-only and retired non-farming sections. Treat traceability/reporting as a later product decision, not a current aim.
- **Not video surveillance.** The frame view shows the newest stored snapshot; there is no live video feed.
- **Not a water-stress photo detector.** The vision model detects disease only; no public water-stress dataset exists yet.
- **Crop-agnostic platform, potato-first models.** Rules, monitoring, forecasting and fault detection are crop-independent — forecasting and fault detection work from sensors, not from the crop. The photo classifier is trained on potato blights, so other crops get monitoring, forecasts and rule control from day one, and vision as their labelled data arrives.
- **No simulation in production.** A value on screen is a measured value; forecasts refuse to run until real history exists.

## Risks and assumptions to keep in view

- Forecaster and fault-detector numbers come from simulated data; real greenhouse accuracy is unproven until retrained on 3–4 weeks of logs.
- PlantVillage images are lab-style single leaves; field accuracy will be lower and needs farm photos, and the potato model will not recognise other crops' diseases until retrained.
- MQ135 and FC-22 gas readings are approximate and need burn-in and calibration.
- The fitted JXBS-3001-NPK-RS probe reports N, P, K only; the 7-in-1 probe is required for moisture, temperature, pH and EC.
- Farm power and connectivity are the main deployment risks; buffering and fail-safe cover outages but not long-term downtime.
- Check the PlantVillage dataset license before commercial use.
- The pitch's 500-customer / 150M RWF unit-purchase model is an assumption to test with pilot farms.
