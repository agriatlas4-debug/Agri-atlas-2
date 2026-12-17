/* ==========================================================================
   Specification helpers — pure functions over the Kinigi spec.
   ========================================================================== */

import { SPEC, STAGES, param, type RangeSpec, type Stage } from "./config";

export interface Point {
  t: number;
  v: number;
}

export type Level = "none" | "good" | "warn" | "crit";

export interface Classification {
  lvl: Level;
  why: string;
  t?: string;
}

/** Crop stage for a 1-based day number (day 0 = not planted). */
export function stageForDay(day: number): Stage {
  if (!Number.isFinite(day) || day < 1) {
    return {
      id: 0,
      name: "Not planted",
      from: 0,
      to: 0,
      focus: "Set a planting date in Settings to start the crop clock.",
    };
  }
  return (
    STAGES.find((s) => day >= s.from && day <= s.to) ?? {
      id: 5,
      name: "Ready to harvest",
      from: 116,
      to: 999,
      focus: "Cycle complete. Lift tubers once skins are set.",
    }
  );
}

/** Optimal/critical entry for one channel at one stage, or null. */
export function specFor(key: string, stageId: number): RangeSpec | null {
  const spec = SPEC[key];
  if (!spec || !stageId || stageId > 4) return null;
  return spec[stageId] ?? null;
}

/** Classify a reading against the stage spec. */
export function classify(key: string, value: number | null | undefined, stageId: number, history?: Point[]): Classification {
  const spec = specFor(key, stageId);
  if (!spec || value == null || Number.isNaN(value)) {
    return { lvl: "none", why: "No range in spec for this stage" };
  }

  for (const [op, threshold, label] of spec.c) {
    if ((op === "<" && value < threshold) || (op === ">" && value > threshold)) {
      return { lvl: "crit", why: label, t: op + " " + threshold };
    }
  }

  if (spec.fluct && history && history.length > 3) {
    // Compare against the last 24 h of samples (the history mixes 1-minute
    // live points and the 5-minute persisted cadence).
    const latestT = history[history.length - 1]?.t ?? 0;
    const since = latestT - 24 * 3600e3;
    const values = history
      .filter((h) => h.t >= since && Number.isFinite(h.v))
      .map((h) => h.v);
    if (values.length > 3) {
      const swing = Math.max(...values) - Math.min(...values);
      if (swing > spec.fluct) {
        return { lvl: "crit", why: "Moisture swing " + swing.toFixed(0) + "% in 24 h (knobs / cracks)" };
      }
    }
  }

  if (value >= spec.g[0] - 1e-9 && value <= spec.g[1] + 1e-9) {
    return { lvl: "good", why: "Within optimal range" };
  }
  return { lvl: "warn", why: value < spec.g[0] ? "Below optimal range" : "Above optimal range" };
}

/** Human-readable optimal range, e.g. "75–80 % FC". */
export function fmtRange(key: string, stageId: number): string {
  const spec = specFor(key, stageId);
  if (!spec) return "No range in spec";
  const [lo, hi] = spec.g;
  const unit = param(key).unit;
  if (lo === 0 && hi === 0) return "0 " + unit;
  if (lo === 0) return "< " + hi + " " + unit;
  return lo + "–" + hi + " " + unit;
}
