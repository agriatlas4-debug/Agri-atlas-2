/* ==========================================================================
   Analytics helpers — pure functions for the sensor-history page.

   No React, no DOM and type-only imports so the same code runs in the browser
   and under `node --test` (lib/analytics.test.mjs).
   ========================================================================== */

import type { RangeSpec } from "./config";
import type { Point } from "./spec";

export interface RangeOption {
  hours: number;
  label: string;
}

/** Ranges offered by the Analytics page; the API accepts up to 30 days. */
export const RANGE_OPTIONS: RangeOption[] = [
  { hours: 6, label: "6 h" },
  { hours: 24, label: "24 h" },
  { hours: 168, label: "7 d" },
];

/** Longest history kept in memory by the provider (matches the 7 d option). */
export const ANALYTICS_MAX_HOURS = 168;

/** Chart points kept after downsampling longer windows. */
export const DEFAULT_MAX_POINTS = 480;

export type StatusTone = "good" | "warn" | "crit" | "none";

export interface PointStatus {
  tone: StatusTone;
  label: string;
}

export interface WindowStats {
  count: number;
  average: number | null;
  min: Point | null;
  max: Point | null;
  first: Point | null;
  latest: Point | null;
  delta: number | null;
  inRange: number;
  below: number;
  above: number;
  inPct: number | null;
  belowPct: number | null;
  abovePct: number | null;
}

/** Newest timestamp across every channel, or 0 when history is empty. */
export function latestPointTime(history: Record<string, Point[] | undefined>): number {
  let latest = 0;
  for (const points of Object.values(history)) {
    if (!points || !points.length) continue;
    for (const point of points) {
      if (Number.isFinite(point.t) && point.t > latest) latest = point.t;
    }
  }
  return latest;
}

/** Points inside the window that ends at `latest`. Input must be ascending. */
export function sliceWindow(points: Point[] | undefined, latest: number, hours: number): Point[] {
  if (!points || !points.length || !Number.isFinite(latest) || latest <= 0) return [];
  const span = Math.max(0, hours) * 3600_000;
  const since = latest - span;
  return points.filter((p) => Number.isFinite(p.t) && Number.isFinite(p.v) && p.t >= since && p.t <= latest);
}

/** Classification of one value against a stage range (ignores swing checks). */
export function statusForValue(spec: RangeSpec | null, value: number): PointStatus {
  if (!spec) return { tone: "none", label: "No optimal range for this stage" };
  for (const [operator, threshold, label] of spec.c) {
    if ((operator === "<" && value < threshold) || (operator === ">" && value > threshold)) {
      return { tone: "crit", label };
    }
  }
  if (value >= spec.g[0] && value <= spec.g[1]) return { tone: "good", label: "Within optimal range" };
  return {
    tone: "warn",
    label: value < spec.g[0] ? "Below optimal range" : "Above optimal range",
  };
}

/** Summary statistics for one channel over one window. */
export function computeStats(points: Point[], spec: RangeSpec | null): WindowStats {
  const clean = points.filter((p) => Number.isFinite(p.t) && Number.isFinite(p.v));
  const count = clean.length;
  if (!count) {
    return {
      count: 0,
      average: null,
      min: null,
      max: null,
      first: null,
      latest: null,
      delta: null,
      inRange: 0,
      below: 0,
      above: 0,
      inPct: null,
      belowPct: null,
      abovePct: null,
    };
  }
  const first = clean[0]!;
  const latest = clean[count - 1]!;
  let sum = 0;
  let min = first;
  let max = first;
  let inRange = 0;
  let below = 0;
  let above = 0;
  for (const point of clean) {
    sum += point.v;
    if (point.v < min.v) min = point;
    if (point.v > max.v) max = point;
    if (spec) {
      if (point.v < spec.g[0]) below += 1;
      else if (point.v > spec.g[1]) above += 1;
      else inRange += 1;
    }
  }
  const pct = (part: number) => (part / count) * 100;
  return {
    count,
    average: sum / count,
    min,
    max,
    first,
    latest,
    delta: count > 1 ? latest.v - first.v : null,
    inRange,
    below,
    above,
    inPct: spec ? pct(inRange) : null,
    belowPct: spec ? pct(below) : null,
    abovePct: spec ? pct(above) : null,
  };
}

/**
 * Time-bucket averages so long windows stay readable. Short windows come back
 * untouched; the result keeps the first-to-last time span of the input.
 */
export function downsamplePoints(points: Point[], maxPoints = DEFAULT_MAX_POINTS): Point[] {
  if (points.length <= maxPoints || maxPoints < 1) return points;
  const first = points[0];
  const last = points[points.length - 1];
  if (!first || !last) return points;
  const span = last.t - first.t;
  if (!(span > 0)) return [last];
  const bucketMs = span / maxPoints;
  const buckets = new Map<number, { t: number; v: number; n: number }>();
  for (const point of points) {
    if (!Number.isFinite(point.t) || !Number.isFinite(point.v)) continue;
    const index = Math.min(maxPoints - 1, Math.max(0, Math.floor((point.t - first.t) / bucketMs)));
    const bucket = buckets.get(index);
    if (bucket) {
      bucket.t += point.t;
      bucket.v += point.v;
      bucket.n += 1;
    } else {
      buckets.set(index, { t: point.t, v: point.v, n: 1 });
    }
  }
  return Array.from(buckets.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([, bucket]) => ({ t: Math.round(bucket.t / bucket.n), v: bucket.v / bucket.n }));
}

function csvCell(value: string | number): string {
  const text = String(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** CSV export for the visible window: one row per sample. */
export function buildHistoryCsv(
  label: string,
  unit: string,
  points: Point[],
  spec: RangeSpec | null,
): string {
  const lines = ["timestamp,channel,value,unit,status"];
  for (const point of points) {
    if (!Number.isFinite(point.t) || !Number.isFinite(point.v)) continue;
    const status = statusForValue(spec, point.v);
    lines.push(
      [
        new Date(point.t).toISOString(),
        csvCell(label),
        Number(point.v.toFixed(6)),
        csvCell(unit),
        csvCell(status.label),
      ].join(","),
    );
  }
  return lines.join("\r\n") + "\r\n";
}

/** Short label for a status tone ("Out of range" stays generic). */
export function statusToneText(status: PointStatus): string {
  if (status.tone === "good") return "Optimal";
  if (status.tone === "warn") return "Out of range";
  if (status.tone === "crit") return "Critical";
  return "No range";
}
