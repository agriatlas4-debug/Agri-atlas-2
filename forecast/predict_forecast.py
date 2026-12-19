"""
Runtime forecaster + sensor-fault detector for the Raspberry Pi.
Give it the recent sensor log (5-minute rows, ideally the last 12 h) and it
returns 1 h / 3 h forecasts, early warnings against the Kinigi spec, and any
sensor that looks faulty.

  python forecast/predict_forecast.py data/sensor_log.csv
"""
import json, math, os, sys
import numpy as np, pandas as pd, joblib
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from features import forecast_features, nowcast_features, anomaly_signals, ANOM_SENSORS, TARGETS, HORIZONS, WARMUP

# A residual-only accusation must hold for this many consecutive samples
# (3 x 5 min = 15 min); one noisy point is not a broken sensor.
PERSIST_ROWS = 3
PERSIST_METRICS = ("res", "res12")


def _finite_round(value):
    """A rounded float, or None when the value is missing/non-finite."""
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    return round(number, 2) if math.isfinite(number) else None


def sustained(series, threshold, rows=PERSIST_ROWS):
    """True when the signal stayed above the threshold for the last `rows` samples."""
    tail = series.tail(rows)
    return len(tail) >= rows and bool((tail > threshold).all())

HERE = os.path.dirname(os.path.abspath(__file__))
BUNDLE = os.environ.get("AGRI_FORECAST_BUNDLE", os.path.join(HERE, "..", "models", "forecast", "forecast_bundle.joblib"))

# Kinigi optimal ranges for the forecast targets (stage -> (low, high)) and critical limits
OPT = {"moist": {1: (60, 65), 2: (70, 75), 3: (75, 80), 4: (75, 85)},
       "soilTemp": {1: (15, 19), 2: (15, 18), 3: (12, 16), 4: (15, 18)},
       "airTemp": {1: (15, 20), 2: (18, 24), 3: (15, 18), 4: (16, 20)},
       "rh": {1: (70, 80), 2: (65, 75), 3: (60, 70), 4: (50, 65)}}
LABEL = {"moist": "Soil moisture", "soilTemp": "Soil temperature", "airTemp": "Air temperature", "rh": "Humidity", "co2": "CO₂"}
UNIT = {"moist": "% FC", "soilTemp": "°C", "airTemp": "°C", "rh": "%"}
FAULT_TEXT = {"res": "disagrees with the other sensors", "res12": "is drifting away from expected values",
              "jump": "jumped suddenly", "flat": "looks stuck (no variation)", "missing": "is not reporting"}


class Forecaster:
    def __init__(self, path=BUNDLE):
        b = joblib.load(path)
        self.fc, self.now, self.thr = b["forecast"], b["nowcast"], b["thresholds"]
        self.cols = b["forecast_features"]

    def run(self, hist: pd.DataFrame):
        h = hist.sort_values("ts").reset_index(drop=True).tail(200).reset_index(drop=True)
        if len(h) < 13:
            return {"ok": False, "error": f"need at least 1 hour of 5-minute history, have {len(h)} rows"}
        last = h.iloc[-1]; stage = int(last["stage"])
        # Only target channels with a real current value can be forecast or
        # compared with the optimal ranges. The fitted NPK probe has no soil
        # temperature/moisture sensor, so those stay out instead of becoming NaN.
        targets = [t for t in TARGETS if t in h.columns and _finite_round(last[t]) is not None]
        if not targets:
            return {"ok": False, "error": "no forecastable sensor channel in the recent history"}
        limited_history = len(h) < WARMUP
        fc = {t: {"now": _finite_round(last[t])} for t in targets}
        if limited_history:
            # Fewer than WARMUP (3 h) rows: the rolling windows the models were
            # trained on do not exist yet, so show persistence instead of
            # pretending the 1 h / 3 h extrapolation is a real forecast.
            for t in targets:
                for hn in HORIZONS:
                    fc[t][hn] = fc[t]["now"]
            method = "persistence"
        else:
            X = forecast_features(h)[self.cols].iloc[[-1]]
            for t in targets:
                for hn in HORIZONS:
                    predicted = _finite_round(last[t] + float(self.fc[f"{t}_{hn}"].predict(X)[0]))
                    fc[t][hn] = fc[t]["now"] if predicted is None else predicted
            method = "model"

        warnings = []
        def warn(level, msg, action): warnings.append({"level": level, "message": msg, "action": action})
        for t in targets:
            lo, hi = OPT[t].get(stage, OPT[t][4])
            for hn in ("1h", "3h"):
                v = fc[t][hn]
                if lo <= fc[t]["now"] <= hi and not (lo <= v <= hi):
                    d = "drop below" if v < lo else "rise above"
                    warn("warn", f"{LABEL[t]} forecast to {d} the optimal {lo}–{hi} {UNIT[t]} within {hn} ({v} {UNIT[t]}).",
                         {"moist": "Start irrigation now" if v < lo else "Hold irrigation",
                          "soilTemp": "Pre-cool the root zone" if v > hi else "Check heating / cover",
                          "airTemp": "Deploy shade and ventilate early" if v > hi else "Close vents to keep heat",
                          "rh": "Vent / dehumidify early" if v > hi else "Raise humidity (misting)"}[t])
                    break
        # spec-critical forecasts
        if stage == 3 and "soilTemp" in fc and max(fc["soilTemp"]["1h"], fc["soilTemp"]["3h"]) > 21:
            warn("crit", "Root zone forecast above 21 °C during tuber initiation: tuber set failure risk.", "Engage root-zone drip cooling now")
        if stage == 3 and "airTemp" in fc and max(fc["airTemp"]["1h"], fc["airTemp"]["3h"]) > 22:
            warn("crit", "Air temperature forecast above 22 °C during tuber initiation.", "Deploy shade netting and misting early")
        if "rh" in fc and max(fc["rh"]["1h"], fc["rh"]["3h"]) > 85:
            warn("crit", "Humidity forecast above 85%: late blight risk.", "Run exhaust fans and dehumidifier now")

        # sensor faults (latest row); only sensors that actually reported in this
        # history. A probe that was never fitted must not be accused of "missing".
        measured = [s for s in ANOM_SENSORS if s in h.columns and h[s].notna().any()]
        nc = {}
        for s in ANOM_SENSORS:
            if s in measured:
                Xn = nowcast_features(h, s)[self.now[s].feature_name_]
                nc[s] = pd.Series(self.now[s].predict(Xn), index=h.index)
            else:
                nc[s] = pd.Series(np.nan, index=h.index)
        sig = anomaly_signals(h, pd.DataFrame(nc))
        for s in ANOM_SENSORS:
            sig[f"{s}_res12"] = sig[f"{s}_res"].rolling(12, min_periods=1).mean()
        gap = (pd.to_datetime(h["ts"].iloc[-1]) - pd.to_datetime(h["ts"].iloc[-2])).total_seconds() / 60
        if gap > 15:  # logging gap: a step change is expected, not a fault
            for s in ANOM_SENSORS:
                sig[f"{s}_jump"] = 0.0
        row = sig.iloc[-1]; faults = []

        def is_sustained(sensor, metric):
            col = f"{sensor}_{metric}"
            thr = self.thr.get(col)
            if thr is None:
                return False
            return sustained(sig[col], thr)

        # a faulty sensor also skews the nowcasts of its neighbours, so when several sensors only fail the
        # residual tests, blame the one with the largest residual relative to its threshold
        res_ratio = {s: max(row[f"{s}_res"] / self.thr[f"{s}_res"], row[f"{s}_res12"] / self.thr[f"{s}_res12"]) for s in measured}
        own = {s: any(row[f"{s}_{k}"] > self.thr[f"{s}_{k}"] for k in ("jump", "flat", "missing")) for s in measured}
        res_hits = {s: [m for m in PERSIST_METRICS if is_sustained(s, m)] for s in measured}
        res_only = [s for s in measured if res_hits[s] and not own[s]]
        keep = set(s for s in measured if own[s])
        if res_only and not keep:
            keep.add(max(res_only, key=res_ratio.get))
        for s in measured:
            reasons = []
            for k in self.thr:
                if not k.startswith(s + "_"):
                    continue
                metric = k.split("_", 1)[1]
                if metric in PERSIST_METRICS:
                    if metric in res_hits[s]:
                        reasons.append(FAULT_TEXT[metric])
                elif row[k] > self.thr[k]:
                    reasons.append(FAULT_TEXT[metric])
            if reasons and s in keep:
                faults.append({"sensor": s, "label": LABEL.get(s, s), "reasons": reasons,
                               "expected": _finite_round(nc[s].iloc[-1]), "reading": _finite_round(last[s])})
        # many sensors failing together is a system event (logger restart, power, door left open), not 3+ broken probes
        if len(faults) >= 3:
            faults = [{"sensor": "system", "label": "Several sensors", "reasons": ["changed abruptly at the same time"],
                       "expected": None, "reading": ", ".join(f["label"] for f in faults)}]
        return {"ok": True, "ts": str(last["ts"]), "stage": stage, "forecast": fc, "warnings": warnings,
                "sensor_faults": faults, "method": method, "limited_history": limited_history}


if __name__ == "__main__":
    path = sys.argv[1] if len(sys.argv) > 1 else os.path.join(HERE, "..", "data", "sim_greenhouse_faults.csv")
    df = pd.read_csv(path, parse_dates=["ts"])
    if "greenhouse" in df:
        df = df[df.greenhouse == df.greenhouse.iloc[-1]]
    end = int(sys.argv[2]) if len(sys.argv) > 2 else len(df)
    print(json.dumps(Forecaster().run(df.iloc[max(0, end - 200):end]), indent=1, ensure_ascii=False))
