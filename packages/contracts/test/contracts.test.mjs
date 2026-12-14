import assert from "node:assert/strict";
import test from "node:test";

import {
  ACTUATOR_KEYS,
  API,
  NOT_MEASURED_CHANNELS,
  PAGES,
  SENSOR_CHANNELS,
} from "../src/index.ts";

test("channel lists have no duplicates", () => {
  assert.equal(new Set(SENSOR_CHANNELS).size, SENSOR_CHANNELS.length);
  assert.equal(new Set(ACTUATOR_KEYS).size, ACTUATOR_KEYS.length);
  assert.equal(new Set(NOT_MEASURED_CHANNELS).size, NOT_MEASURED_CHANNELS.length);
});

test("the nine relays match the controller wiring", () => {
  assert.deepEqual([...ACTUATOR_KEYS], [
    "fans",
    "dehum",
    "shade",
    "mist",
    "irrig",
    "drain",
    "rootcool",
    "acid",
    "alkali",
  ]);
});

test("not-measured channels are a subset of the sensor channels", () => {
  const channels = new Set(SENSOR_CHANNELS);
  for (const channel of NOT_MEASURED_CHANNELS) {
    assert.ok(channels.has(channel), `${channel} is not a sensor channel`);
  }
});

test("api paths are absolute and unique", () => {
  const paths = Object.values(API);
  assert.equal(new Set(paths).size, paths.length);
  for (const path of paths) assert.match(path, /^\/api\//);
});

test("every page has a unique key and href", () => {
  assert.equal(new Set(PAGES.map((p) => p.key)).size, PAGES.length);
  assert.equal(new Set(PAGES.map((p) => p.href)).size, PAGES.length);
});
