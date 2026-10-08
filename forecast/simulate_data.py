"""
Synthetic Kinigi greenhouse generator (bootstrap data only)
-----------------------------------------------------------
Produces 5-minute sensor logs with the SAME columns the Raspberry Pi logger
writes (pi/server.py -> data/sensor_log.csv), so the forecasting pipeline can be
built and tested before real data exists.

The physics are simplified on purpose: highland diurnal climate, solar gain,
first-order lags for air/soil temperature, evapotranspiration by growth stage,
an irrigation controller that follows the Kinigi moisture ranges, and the
R1-R5 actuator rules. Sensor faults (spike, stuck, drift, dropout) are
injected with a label column so the anomaly detector can be scored.

Models trained on this data are a starting point only. Retrain on real logs.

Usage
  python forecast/simulate_data.py --seasons 6 --out data/sim_greenhouse.csv
"""
import argparse
import numpy as np, pandas as pd

STEP_MIN = 5
STAGES = [(1, 21, 1), (22, 50, 2), (51, 70, 3), (71, 115, 4)]
MOIST = {1: (60, 65), 2: (70, 75), 3: (75, 80), 4: (75, 85)}
NPK = {1: (35, 90, 55), 2: (135, 45, 90), 3: (35, 105, 110), 4: (40, 70, 130)}
KC = {1: .35, 2: .8, 3: 1.05, 4: .9}  # crop coefficient by stage


def stage_of(day):
    for a, b, s in STAGES:
        if a <= day <= b:
            return s
    return 4


def season(gh, rng, days=115):
    n = days * 24 * 60 // STEP_MIN
    t0 = pd.Timestamp("2025-01-01") + pd.Timedelta(days=int(rng.integers(0, 330)))
    ts = pd.date_range(t0, periods=n, freq=f"{STEP_MIN}min")
    hour = ts.hour.values + ts.minute.values / 60
    day = (np.arange(n) * STEP_MIN // 1440) + 1
    dt = STEP_MIN / 60  # hours

    # weather: daily anomaly + cloud AR(1)
    daily = np.repeat(rng.normal(0, 1.6, days + 1), 1440 // STEP_MIN)[:n]
    daily = pd.Series(daily).rolling(72, min_periods=1).mean().values
    cloud = np.zeros(n); c = .4
    for i in range(n):
        c = np.clip(c + rng.normal(0, .03) + (.45 - c) * .01, 0, 1); cloud[i] = c
    solar = np.clip(np.sin(np.pi * (hour - 6) / 12), 0, None) * (1 - .7 * cloud)
    t_out = 14.5 + 4.8 * np.sin(2 * np.pi * (hour - 9) / 24) + daily

    cols = {k: np.zeros(n) for k in ["airTemp", "rh", "co2", "o2", "nh3", "gas", "soilTemp", "moist", "ph", "ec",
                                      "soilO2", "n", "p", "k", "irrig", "fans", "dehum", "shade", "mist", "rootcool"]}
    T, RH, CO2, ST, M = 16., 75., 600., 15., 70.
    PH, EC = rng.uniform(5.6, 6.1), 1.2
    irrigating, irr_target = False, 0
    gh_gain = rng.uniform(5, 7.5)  # greenhouse-specific solar gain
    for i in range(n):
        s = stage_of(day[i]); lo, hi = MOIST[s]; canopy = {1: .2, 2: .7, 3: 1., 4: .85}[s]
        # actuator rules (same thresholds as the dashboard)
        fans = RH > 85 or (s == 4 and RH > 65) or T > 24
        dehum = RH > 85
        shade = (s == 3 and (T > 22 or ST > 21)) or solar[i] > .85
        mist = s == 3 and T > 22
        rootcool = s == 3 and ST > 21
        # air temperature
        T_tgt = t_out[i] + 3.0 + gh_gain * solar[i] * (1 - .45 * shade) - 1.8 * fans - 1.2 * mist
        T += (T_tgt - T) * dt / .5 + rng.normal(0, .05)
        # humidity
        RH_tgt = 80 - 2.3 * (T - 14) + 9 * cloud[i] + 6 * irrigating + 4 * mist - 9 * fans - 12 * dehum + 5 * canopy
        RH += (RH_tgt - RH) * dt / .7 + rng.normal(0, .3)
        RH = float(np.clip(RH, 25, 99))
        # CO2: photosynthesis draws down in daylight, respiration at night
        CO2_tgt = 950 - 520 * solar[i] * canopy + 120 * (1 - solar[i]) - 300 * fans
        CO2 += (CO2_tgt - CO2) * dt / .8 + rng.normal(0, 4)
        # soil temperature (4 cm) lags air, pulled toward deep-soil temp
        ST_tgt = .55 * T + .45 * 13.5 - 2.5 * rootcool - .8 * shade
        ST += (ST_tgt - ST) * dt / 3 + rng.normal(0, .02)
        # soil moisture balance (% field capacity)
        vpd = max(0, .6108 * np.exp(17.27 * T / (T + 237.3)) * (1 - RH / 100))
        et = KC[s] * (.12 + 1.6 * solar[i]) * (.6 + .9 * vpd)
        if not irrigating and M < lo + rng.uniform(-1, 1):
            irrigating, irr_target = True, (lo + hi) / 2 + rng.uniform(0, 2)
        if irrigating and M >= irr_target:
            irrigating = False
        if rng.random() < .0004:  # occasional manual flood watering
            M += rng.uniform(8, 15)
        drain = max(0, M - 88) * .35
        M += (-et + 14 * irrigating - drain) * dt + rng.normal(0, .05)
        M = float(np.clip(M, 20, 100))
        soilO2 = 21.5 - .32 * max(0, M - 72) + rng.normal(0, .15)
        # slow chemistry
        if i % (1440 // STEP_MIN * 3) == 0:
            EC = {1: 1.2, 2: 1.6, 3: 1.8, 4: 1.9}[s] + rng.normal(0, .05)
        PH += (5.85 - PH) * .0005 + rng.normal(0, .002)
        Nt, Pt, Kt = NPK[s]
        for key, v in (("n", Nt), ("p", Pt), ("k", Kt)):
            prev = cols[key][i - 1] if i else v
            cols[key][i] = prev + (v - prev) * .002 + rng.normal(0, .15)
        for key, v in (("airTemp", T), ("rh", RH), ("co2", CO2), ("soilTemp", ST), ("moist", M), ("ph", PH),
                       ("ec", EC + rng.normal(0, .01)), ("soilO2", soilO2), ("o2", 20.6 + rng.normal(0, .05)),
                       ("nh3", max(0, .3 + rng.normal(0, .05))), ("gas", 0.), ("irrig", irrigating), ("fans", fans),
                       ("dehum", dehum), ("shade", shade), ("mist", mist), ("rootcool", rootcool)):
            cols[key][i] = v
    df = pd.DataFrame(cols); df.insert(0, "ts", ts); df.insert(1, "greenhouse", gh)
    df.insert(2, "day", day); df.insert(3, "stage", [stage_of(d) for d in day])
    return df


def inject_faults(df, rng, rate=4):
    """Add labelled sensor faults: spike, stuck, drift, dropout."""
    df = df.copy(); df["fault"] = 0; df["fault_type"] = ""
    sensors = ["airTemp", "rh", "soilTemp", "moist", "co2"]
    n = len(df); count = int(rate * n / (1440 // STEP_MIN * 10))  # ~rate faults per 10 days
    for _ in range(count):
        col = rng.choice(sensors); kind = rng.choice(["spike", "stuck", "drift", "dropout"])
        i = int(rng.integers(100, n - 300)); sd = df[col].std()
        if kind == "spike":
            L = 1; df.loc[i, col] += rng.choice([-1, 1]) * rng.uniform(4, 8) * sd
        elif kind == "stuck":
            L = int(rng.integers(24, 72)); df.loc[i:i + L - 1, col] = df.loc[i, col]
        elif kind == "drift":
            L = int(rng.integers(72, 144)); df.loc[i:i + L - 1, col] += np.linspace(0, rng.choice([-1, 1]) * 2.5 * sd, L)
        else:
            L = int(rng.integers(3, 24)); df.loc[i:i + L - 1, col] = np.nan
        df.loc[i:i + L - 1, "fault"] = 1; df.loc[i:i + L - 1, "fault_type"] = kind + ":" + col
    return df


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--seasons", type=int, default=6)
    ap.add_argument("--out", default="data/sim_greenhouse.csv")
    ap.add_argument("--seed", type=int, default=7)
    a = ap.parse_args()
    rng = np.random.default_rng(a.seed)
    clean = [season(g, rng) for g in range(a.seasons)]
    df = pd.concat(clean, ignore_index=True)
    df.to_csv(a.out, index=False)
    # the last season again, with labelled sensor faults, for scoring the anomaly detector
    faulty = inject_faults(clean[-1], rng)
    fout = a.out.replace(".csv", "_faults.csv")
    faulty.to_csv(fout, index=False)
    print(f"wrote {len(df):,} clean rows -> {a.out}")
    print(f"wrote {len(faulty):,} rows, {faulty.fault.mean()*100:.2f}% faulty -> {fout}")
