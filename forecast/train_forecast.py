"""
Agri-Atlas sensor forecasting + anomaly detection
-------------------------------------------------
1. Forecaster: LightGBM models predict soil moisture, soil temperature, air
   temperature and humidity 1 h and 3 h ahead, so irrigation / cooling / venting
   can act BEFORE a Kinigi threshold is crossed.
2. Sensor-fault detector: LightGBM "nowcast" models estimate each sensor from
   the other sensors; large disagreement, sudden jumps, flat-lines and gaps are
   flagged with calibrated thresholds, naming the faulty sensor.

Split is by greenhouse/season (no time leakage):
  train = seasons 0..N-3, validation = N-2, test = N-1

Usage
  python forecast/train_forecast.py --data data/sim_greenhouse.csv --out models/forecast
  # later, on real Pi logs (same columns, a 'greenhouse' or season id column):
  python forecast/train_forecast.py --data data/sensor_log.csv --faults none
"""
import argparse, json, os, time
import numpy as np, pandas as pd, joblib, lightgbm as lgb
from features import (forecast_features, forecast_targets, nowcast_features, anomaly_signals,
                      TARGETS, HORIZONS, ANOM_SENSORS, WARMUP, STEP_MIN)

LGB = dict(n_estimators=800, learning_rate=0.05, num_leaves=63, min_child_samples=40, subsample=0.8,
           subsample_freq=1, colsample_bytree=0.8, reg_lambda=1.0, verbose=-1, n_jobs=-1)


def by_group(df, fn, *args):
    return pd.concat([fn(g.reset_index(drop=True), *args).set_index(g.index) for _, g in df.groupby("greenhouse")])


def fit(X, y, Xv, yv):
    m = lgb.LGBMRegressor(**LGB)
    m.fit(X, y, eval_set=[(Xv, yv)], eval_metric="l1", callbacks=[lgb.early_stopping(50, verbose=False)])
    return m


def nowcasts(models, df):
    out = {}
    for s in ANOM_SENSORS:
        X = by_group(df, nowcast_features, s)[models[s].feature_name_]
        out[s] = pd.Series(models[s].predict(X), index=df.index)
    return pd.DataFrame(out)


def signals(models, df):
    nc, parts = nowcasts(models, df), []
    for _, g in df.groupby("greenhouse"):
        s = anomaly_signals(g.reset_index(drop=True), nc.loc[g.index].reset_index(drop=True)); s.index = g.index
        parts.append(s)
    sig = pd.concat(parts)
    for s in ANOM_SENSORS:  # smoothed residual catches slow drift
        sig[f"{s}_res12"] = sig[f"{s}_res"].groupby(df["greenhouse"]).transform(lambda x: x.rolling(12, min_periods=1).mean())
    return sig


def flag(sig, thr):
    hit = pd.DataFrame({k: sig[k] > v for k, v in thr.items()})
    any_hit = hit.any(axis=1)
    return any_hit, hit


def load_data(path):
    if str(path).endswith(".db"):
        import sqlite3 as _s, pandas as _pd
        _con = _s.connect(str(path)); df = _pd.read_sql_query("SELECT * FROM readings ORDER BY ts", _con); _con.close()
        df["ts"] = _pd.to_datetime(df["ts"])
        return df.sort_values(["greenhouse", "ts"]).reset_index(drop=True)
    return pd.read_csv(path, parse_dates=["ts"]).sort_values(["greenhouse", "ts"]).reset_index(drop=True)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", default="data/sim_greenhouse.csv")
    ap.add_argument("--faults", default=None, help="labelled fault file for scoring; default <data>_faults.csv; 'none' to skip")
    ap.add_argument("--out", default="models/forecast")
    a = ap.parse_args(); os.makedirs(a.out, exist_ok=True); t0 = time.time()
    df = load_data(a.data)
    ghs = sorted(df.greenhouse.unique()); assert len(ghs) >= 3, "need >= 3 seasons/greenhouses for train/val/test"
    tr_g, va_g, te_g = ghs[:-2], ghs[-2], ghs[-1]
    part = {"train": df[df.greenhouse.isin(tr_g)], "val": df[df.greenhouse == va_g], "test": df[df.greenhouse == te_g]}
    print({k: len(v) for k, v in part.items()}, flush=True)

    # ---------------- forecaster ----------------
    F = {k: by_group(v, forecast_features) for k, v in part.items()}
    Y = {k: by_group(v, forecast_targets) for k, v in part.items()}
    models, metrics = {}, {}
    for t in TARGETS:
        for hn in HORIZONS:
            col = f"{t}_{hn}"
            ok = {k: Y[k][col].notna() & (F[k].index.to_series().groupby(part[k].greenhouse).cumcount() >= WARMUP) for k in F}
            m = fit(F["train"][ok["train"]], Y["train"][col][ok["train"]], F["val"][ok["val"]], Y["val"][col][ok["val"]])
            yt = Y["test"][col][ok["test"]]; p = m.predict(F["test"][ok["test"]])
            mae = float(np.mean(np.abs(p - yt))); base = float(np.mean(np.abs(yt)))  # persistence = "no change"
            metrics[col] = {"mae": round(mae, 3), "persistence_mae": round(base, 3), "skill": round(1 - mae / base, 3),
                            "trees": int(m.best_iteration_ or m.n_estimators)}
            models[col] = m
            print(f"{col:14s} MAE={mae:.3f}  persistence={base:.3f}  skill={1-mae/base:+.0%}", flush=True)

    # ---------------- sensor-fault detector ----------------
    now = {}
    for s in ANOM_SENSORS:
        X = {k: by_group(v, nowcast_features, s) for k, v in part.items()}
        ok = {k: X[k].notna().all(axis=1) & part[k][s].notna() for k in X}
        now[s] = fit(X["train"][ok["train"]], part["train"][s][ok["train"]], X["val"][ok["val"]], part["val"][s][ok["val"]])
        r = np.abs(now[s].predict(X["test"][ok["test"]]) - part["test"][s][ok["test"]])
        metrics[f"nowcast_{s}_mae"] = round(float(r.mean()), 3)
    # thresholds from clean validation season (99.9th percentile + 25% margin)
    sv = signals(now, part["val"]).iloc[WARMUP * 4:]
    # residual/jump: 99.9th pct + 25% margin; flat-line (log scale): std must be ~3x below anything seen when healthy
    thr = {k: float(np.nanquantile(sv[k], 0.999) + 0.5) if k.endswith("_flat") else float(np.nanquantile(sv[k], 0.999) * 1.25)
           for k in sv.columns if not k.endswith("_missing")}
    thr.update({f"{s}_missing": 0.5 for s in ANOM_SENSORS})
    # false alarm rate on the clean test season
    st = signals(now, part["test"]).iloc[WARMUP * 4:]
    fa, _ = flag(st, thr)
    metrics["anomaly_false_alarm_rate"] = round(float(fa.mean()), 5)
    metrics["anomaly_false_alarms_per_day"] = round(float(fa.mean() * 1440 / STEP_MIN), 2)

    fpath = a.faults or a.data.replace(".csv", "_faults.csv")
    if fpath != "none" and os.path.exists(fpath):
        fd = pd.read_csv(fpath, parse_dates=["ts"]).sort_values("ts").reset_index(drop=True)
        sf = signals(now, fd); pred, hit = flag(sf, thr)
        m = fd.index >= WARMUP * 4; y = fd["fault"].astype(bool)
        tp = int((pred & y)[m].sum()); fp = int((pred & ~y)[m].sum()); fn = int((~pred & y)[m].sum())
        # event level: a fault event counts as caught if any row inside it is flagged on the right sensor
        ev = fd[m & y].groupby((fd["fault_type"] != fd["fault_type"].shift()).cumsum())
        caught = {}
        for _, g in ev:
            kind, sensor = g["fault_type"].iloc[0].split(":")
            cols = [c for c in hit.columns if c.startswith(sensor + "_")]
            c = bool(hit.loc[g.index, cols].any(axis=None))
            caught.setdefault(kind, []).append(c)
        metrics["anomaly_point_precision"] = round(tp / max(tp + fp, 1), 3)
        metrics["anomaly_point_recall"] = round(tp / max(tp + fn, 1), 3)
        metrics["anomaly_event_recall"] = {k: f"{sum(v)}/{len(v)}" for k, v in caught.items()}
        print("faults:", metrics["anomaly_event_recall"], "precision", metrics["anomaly_point_precision"], flush=True)

    bundle = {"forecast": models, "nowcast": now, "thresholds": thr,
              "forecast_features": list(F["train"].columns), "targets": TARGETS, "horizons": HORIZONS}
    joblib.dump(bundle, os.path.join(a.out, "forecast_bundle.joblib"), compress=3)
    metrics["data"] = os.path.basename(a.data); metrics["train_seconds"] = round(time.time() - t0)
    metrics["split"] = {"train_seasons": [int(x) for x in tr_g], "val_season": int(va_g), "test_season": int(te_g)}
    json.dump(metrics, open(os.path.join(a.out, "forecast_metrics.json"), "w"), indent=1)
    print(f"saved -> {a.out} in {time.time()-t0:.0f}s", flush=True)


if __name__ == "__main__":
    main()
