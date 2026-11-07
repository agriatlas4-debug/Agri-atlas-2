/* ==========================================================================
   Specification helpers — pure functions over the Kinigi spec.
   ========================================================================== */

import { SPEC, STAGES, P, FALLBACK } from "./config.js";

/** Crop stage for a 1-based day number (day 0 = not planted). */
export function stageForDay(day) {
  if (day < 1) {
    return { id: 0, name: "Not planted", from: 0, to: 0, focus: "Set a planting date in Settings to start the crop clock." };
  }
  return STAGES.find((s) => day >= s.from && day <= s.to) || {
    id: 5,
    name: "Ready to harvest",
    from: 116,
    to: 999,
    focus: "Cycle complete. Lift tubers once skins are set."
  };
}

/** Optimal/critical entry for one channel at one stage, or null. */
export function specFor(key, stageId) {
  const spec = SPEC[key];
  if (!spec || !stageId || stageId > 4) return null;
  return spec[stageId] || null;
}

/** Classify a reading against the stage spec. */
export function classify(key, value, stageId, history) {
  const spec = specFor(key, stageId);
  if (!spec || value == null || isNaN(value)) {
    return { lvl: "none", why: "No range in spec for this stage" };
  }

  for (const [op, threshold, label] of spec.c) {
    if ((op === "<" && value < threshold) || (op === ">" && value > threshold)) {
      return { lvl: "crit", why: label, t: op + " " + threshold };
    }
  }

  if (spec.fluct && history && history.length > 3) {
    const values = history.slice(-48).map((h) => h.v);
    const swing = Math.max(...values) - Math.min(...values);
    if (swing > spec.fluct) {
      return { lvl: "crit", why: "Moisture swing " + swing.toFixed(0) + "% in 24 h (knobs / cracks)" };
    }
  }

  if (value >= spec.g[0] - 1e-9 && value <= spec.g[1] + 1e-9) {
    return { lvl: "good", why: "Within optimal range" };
  }
  return { lvl: "warn", why: value < spec.g[0] ? "Below optimal range" : "Above optimal range" };
}

/** Human-readable optimal range, e.g. "75–80 % FC". */
export function fmtRange(key, stageId) {
  const spec = specFor(key, stageId);
  if (!spec) return "No range in spec";
  const [lo, hi] = spec.g;
  const unit = P[key].unit;
  if (key === "soilO2") return "> 15 %";
  if (lo === 0 && hi === 0) return "0 " + unit;
  if (lo === 0) return "< " + hi + " " + unit;
  return lo + "–" + hi + " " + unit;
}

/** Mid-range target used by the built-in simulator. */
export function baseTarget(key, stageId) {
  const spec = specFor(key, stageId || 3);
  if (!spec) return FALLBACK[key] ?? 0;
  const [lo, hi] = spec.g;
  if (key === "soilO2") return 18;
  if (lo === 0 && hi === 0) return 0;
  if (lo === 0) return +(hi * .35).toFixed(2);
  return (lo + hi) / 2;
}
