import assert from "node:assert/strict";
import test from "node:test";

import {
  buildHistoryCsv,
  computeStats,
  downsamplePoints,
  latestPointTime,
  sliceWindow,
  statusForValue,
  statusToneText,
} from "./analytics.ts";

const spec = { g: [15, 20], c: [["<", 8, "Dormancy"], [">", 25, "Weak growth"]] };

test("statusForValue classifies optimal, warning and critical values", () => {
  assert.deepEqual(statusForValue(spec, 17.2), { tone: "good", label: "Within optimal range" });
  assert.deepEqual(statusForValue(spec, 22), { tone: "warn", label: "Above optimal range" });
  assert.deepEqual(statusForValue(spec, 14), { tone: "warn", label: "Below optimal range" });
  assert.deepEqual(statusForValue(spec, 6), { tone: "crit", label: "Dormancy" });
  assert.equal(statusForValue(null, 17).tone, "none");
  assert.equal(statusToneText({ tone: "warn", label: "Above optimal range" }), "Out of range");
});

test("sliceWindow keeps points inside the window ending at latest", () => {
  const hour = 3600_000;
  const points = Array.from({ length: 12 }, (_, i) => ({ t: i * hour, v: i }));
  const latest = 11 * hour;
  assert.deepEqual(
    sliceWindow(points, latest, 6).map((p) => p.v),
    [5, 6, 7, 8, 9, 10, 11],
  );
  assert.deepEqual(sliceWindow(points, 0, 6), []);
  assert.equal(latestPointTime({ a: points, b: [{ t: 99 * hour, v: 1 }] }), 99 * hour);
});

test("computeStats summarises the window against the stage range", () => {
  const points = [
    { t: 1, v: 14 },
    { t: 2, v: 17 },
    { t: 3, v: 21 },
    { t: 4, v: 19 },
  ];
  const stats = computeStats(points, spec);
  assert.equal(stats.count, 4);
  assert.equal(stats.average, 17.75);
  assert.deepEqual(stats.min, { t: 1, v: 14 });
  assert.deepEqual(stats.max, { t: 3, v: 21 });
  assert.equal(stats.delta, 5);
  assert.equal(stats.inRange, 2);
  assert.equal(stats.below, 1);
  assert.equal(stats.above, 1);
  assert.equal(stats.inPct, 50);
  assert.equal(stats.belowPct, 25);
  assert.equal(stats.abovePct, 25);
  assert.equal(computeStats([], spec).inPct, null);
  assert.equal(computeStats([{ t: 1, v: 17 }], spec).delta, null);
  const noSpec = computeStats(points, null);
  assert.equal(noSpec.inPct, null);
  assert.equal(noSpec.inRange, 0);
});

test("downsamplePoints averages into bounded buckets and keeps short input intact", () => {
  const short = [
    { t: 0, v: 1 },
    { t: 1000, v: 2 },
  ];
  assert.equal(downsamplePoints(short, 10), short);

  const points = Array.from({ length: 1000 }, (_, i) => ({ t: i * 1000, v: i % 2 ? 20 : 10 }));
  const reduced = downsamplePoints(points, 50);
  assert.ok(reduced.length <= 50 && reduced.length > 0);
  assert.ok(reduced[0].t >= 0 && reduced[reduced.length - 1].t <= 1000 * 999);
  for (const point of reduced) assert.ok(point.v >= 10 && point.v <= 20);
  assert.equal(downsamplePoints([{ t: 5, v: 3 }], 1).length, 1);
  assert.equal(downsamplePoints(points, 0), points);
});

test("buildHistoryCsv escapes labels and annotates status", () => {
  const csv = buildHistoryCsv('Soil moisture, "4 cm"', "% FC", [{ t: 0, v: 17.5 }, { t: 3600_000, v: 22 }], spec);
  const lines = csv.trim().split("\r\n");
  assert.equal(lines[0], "timestamp,channel,value,unit,status");
  assert.equal(lines[1], '1970-01-01T00:00:00.000Z,"Soil moisture, ""4 cm""",17.5,% FC,Within optimal range');
  assert.equal(lines[2], '1970-01-01T01:00:00.000Z,"Soil moisture, ""4 cm""",22,% FC,Above optimal range');
  assert.ok(lines[1].includes("% FC"));
  assert.ok(csv.endsWith("\r\n"));
});
