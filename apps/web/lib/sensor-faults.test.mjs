import assert from "node:assert/strict";
import test from "node:test";

import { describeSensorFault } from "./sensor-faults.ts";

test("CO₂ fault is plain-language and actionable, without raw null/expected wording", () => {
  const copy = describeSensorFault({
    sensor: "co2",
    label: "co2",
    reasons: ["looks stuck (no variation)", "is not reporting"],
    expected: 560.71,
    reading: null,
  });
  assert.equal(copy.title, "CO₂ sensor stopped reporting");
  assert.match(copy.detail, /CO₂ sensor has stopped reporting/);
  assert.match(copy.detail, /earlier readings showed no variation/);
  assert.match(copy.detail, /around 561 ppm/);
  assert.match(copy.detail, /MQ135/);
  assert.match(copy.detail, /ADS1115 A0/);
  assert.doesNotMatch(copy.detail, /Reading null|expected about 560|stuck \(no variation\)|is not reporting/);
  assert.ok(copy.detail.length <= 400);
});

test("stuck sensor with a reading names the value and what to check", () => {
  const copy = describeSensorFault({
    sensor: "moist",
    label: "Soil moisture",
    reasons: ["looks stuck (no variation)"],
    expected: 74.2,
    reading: 71.6,
  });
  assert.equal(copy.title, "Soil moisture sensor looks stuck");
  assert.match(copy.detail, /has not changed from 72 % FC/);
  assert.match(copy.detail, /around 74 % FC/);
  assert.match(copy.detail, /soil probe/i);
  assert.ok(copy.detail.length <= 400);
});

test("sudden jump explains the event and suggests checking power or doors", () => {
  const copy = describeSensorFault({
    sensor: "airTemp",
    label: "Air temperature",
    reasons: ["jumped suddenly"],
    expected: 19.4,
    reading: 31.8,
  });
  assert.equal(copy.title, "Air temperature sensor jumped suddenly");
  assert.match(copy.detail, /jumped suddenly to 31\.8 °C/);
  assert.match(copy.detail, /door opening, fan start or power blip/);
  assert.ok(copy.detail.length <= 400);
});

test("drifting/disagreeing sensor compares the reading with the other sensors", () => {
  const disagree = describeSensorFault({
    sensor: "rh",
    label: "Humidity",
    reasons: ["disagrees with the other sensors"],
    expected: 72,
    reading: 54,
  });
  assert.equal(disagree.title, "Humidity sensor may be faulty");
  assert.match(disagree.detail, /reads 54 %, while the other sensors suggest about 72 %/);
  assert.match(disagree.detail, /hygrometer/i);

  const drift = describeSensorFault({
    sensor: "soilTemp",
    label: "Soil temperature",
    reasons: ["is drifting away from expected values"],
    expected: 16.5,
    reading: 19.2,
  });
  assert.equal(drift.title, "Soil temperature sensor may be faulty");
  assert.match(drift.detail, /reads 19\.2 °C and is drifting away from the expected 16\.5 °C/);
});

test("system event lists the affected sensors and checks logger, door, fan and power", () => {
  const copy = describeSensorFault({
    sensor: "system",
    label: "Several sensors",
    reasons: ["changed abruptly at the same time"],
    expected: null,
    reading: "Air temperature, Humidity, CO₂",
  });
  assert.equal(copy.title, "Several sensors changed at once");
  assert.match(copy.detail, /Air temperature, Humidity, CO₂ changed abruptly at the same time/);
  assert.match(copy.detail, /logger power and wiring/);
  assert.match(copy.detail, /door was opened, a fan started or the power blipped/);
  assert.ok(copy.detail.length <= 400);
});

test("unknown reasons and bad data still produce bounded, readable copy", () => {
  const copy = describeSensorFault({
    sensor: "co2",
    label: "co2",
    reasons: ["some new detector reason"],
    expected: null,
    reading: "NaN",
  });
  assert.equal(copy.title, "CO₂ sensor needs checking");
  assert.match(copy.detail, /The fault detector reported: some new detector reason\./);
  assert.doesNotMatch(copy.detail, /NaN|null/);
  assert.ok(copy.detail.length <= 400);
});
