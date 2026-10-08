"""Feature engineering shared by training (train_forecast.py) and the Pi runtime (predict_forecast.py).
Input: 5-minute sensor log with columns ts, day, stage, <sensors>, <actuators>."""
import numpy as np, pandas as pd

STEP_MIN = 5
SENSORS = ["airTemp", "rh", "co2", "soilTemp", "moist", "ph", "ec", "soilO2"]
ACTUATORS = ["irrig", "fans", "dehum", "shade", "mist", "rootcool"]
TARGETS = ["moist", "soilTemp", "airTemp", "rh"]
HORIZONS = {"1h": 12, "3h": 36}           # steps of 5 min
ANOM_SENSORS = ["airTemp", "rh", "soilTemp", "moist", "co2"]
MOIST_LOW = {1: 60, 2: 70, 3: 75, 4: 75}
WARMUP = 36                               # rows of history needed (3 h)


def _base(df):
    df = df.copy()
    ts = pd.to_datetime(df["ts"])
    h = ts.dt.hour + ts.dt.minute / 60
    df["h_sin"], df["h_cos"] = np.sin(2 * np.pi * h / 24), np.cos(2 * np.pi * h / 24)
    for a in ACTUATORS:
        df[a] = df[a].astype(float) if a in df else 0.0
    df["moist_gap"] = df["moist"] - df["stage"].map(MOIST_LOW).fillna(75)
    return df


def forecast_features(df):
    """One row per timestamp; uses only past and present values."""
    df = _base(df); out = {}
    for c in ["h_sin", "h_cos", "day", "stage", "moist_gap"] + ACTUATORS + SENSORS:
        out[c] = df[c]
    for t in TARGETS:
        s = df[t]
        for L in (3, 6, 12, 24, 36):
            out[f"{t}_d{L}"] = s - s.shift(L)
        out[f"{t}_m12"] = s.rolling(12, min_periods=1).mean()
        out[f"{t}_m36"] = s.rolling(36, min_periods=1).mean()
        out[f"{t}_s12"] = s.rolling(12, min_periods=2).std()
    for a in ("irrig", "fans", "shade"):
        out[f"{a}_frac12"] = df[a].rolling(12, min_periods=1).mean()
    return pd.DataFrame(out)


def forecast_targets(df):
    """Change in each target h steps ahead (delta is easier to learn than level)."""
    y = {}
    for t in TARGETS:
        for name, h in HORIZONS.items():
            y[f"{t}_{name}"] = df[t].shift(-h) - df[t]
    return pd.DataFrame(y)


def nowcast_features(df, target):
    """Predict a sensor from the OTHER sensors, so a faulty sensor disagrees with its neighbours."""
    df = _base(df); out = {}
    for c in ["h_sin", "h_cos", "stage"] + ACTUATORS:
        out[c] = df[c]
    for s in SENSORS:
        if s == target:
            continue
        out[s] = df[s]; out[f"{s}_d12"] = df[s] - df[s].shift(12); out[f"{s}_m36"] = df[s].rolling(36, min_periods=1).mean()
    # the target's own slow context (3-12 h ago) helps without exposing the current, possibly faulty, value
    out[f"{target}_lag36"] = df[target].shift(36); out[f"{target}_lag144"] = df[target].shift(144)
    return pd.DataFrame(out)


def anomaly_signals(df, nowcasts):
    """Per-sensor signals: nowcast residual, step change, flat-line indicator."""
    sig = {}
    for s in ANOM_SENSORS:
        x = df[s]
        sig[f"{s}_res"] = (x - nowcasts[s]).abs()
        sig[f"{s}_jump"] = (x - x.shift(1)).abs()
        sig[f"{s}_flat"] = -np.log10(x.rolling(24, min_periods=6).std().fillna(0) + 1e-4)
        sig[f"{s}_missing"] = x.isna().astype(float)
    return pd.DataFrame(sig)
