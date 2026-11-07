/* ==========================================================================
   Data layer — live Pi feed, built-in simulator, AI forecast and vision.
   ========================================================================== */

import { PARAMS, SCENARIOS } from "./config.js";
import { S, R, save, pushEvent, stageNow, syncActuators } from "./state.js";
import { baseTarget } from "./spec.js";
import { fmt } from "./ui.js";
import { refresh } from "./refresh.js";

/** Base URL of the Pi API, derived from the configured readings endpoint. */
export const apiBase = () =>
  S.settings.url.replace(/\/api\/readings.*$/, "").replace(/\/$/, "");

/** Normalise a raw Pi readings payload into the PARAMS shape the UI uses. */
export function normalizeReadings(json = {}) {
  const out = {};
  for (const p of PARAMS) {
    const value = parseFloat(json ? json[p.k] : undefined);
    out[p.k] = isNaN(value) ? null : value;
  }
  return out;
}

/** Explain which channels are real hardware and which are simulator fallbacks. */
export function updateSourceMetadata(payload = {}) {
  const meta = payload?._meta;
  if (!meta) {
    R.source = { ok: true, msg: "Raspberry Pi connected" };
    return;
  }
  const simulated = Array.isArray(meta.simulated_channels) ? meta.simulated_channels : [];
  const unavailable = Array.isArray(meta.not_measured_channels) ? meta.not_measured_channels : [];
  const suffix = (simulated.length ? " · simulator: " + simulated.join(", ") : "")
    + (unavailable.length ? " · not measured: " + unavailable.join(", ") : "");
  R.source = { ok: true, msg: "Raspberry Pi connected" + suffix };
}

/* ------------------------------------------------------------------ simulator */

function target(key) {
  const stage = stageNow().id;
  let value = baseTarget(key, stage > 4 ? 4 : stage);
  const effect = SCENARIOS[R.scenario].fx[key];
  if (typeof effect === "number") value = effect;
  else if (typeof effect === "string") value += parseFloat(effect);
  return value;
}

const noise = () => (Math.random() + Math.random() + Math.random() - 1.5) / 1.5;

export function simStep() {
  const out = {};
  for (const p of PARAMS) {
    const previous = R.readings[p.k];
    const goal = target(p.k);
    let value = previous == null ? goal : previous + (goal - previous) * .3 + noise() * p.noise;
    if (p.noise === 0 && goal === 0) value = 0;
    if (["nh3", "gas", "rh", "moist"].includes(p.k)) value = Math.max(0, value);
    if (p.k === "rh" || p.k === "moist") value = Math.min(100, value);
    out[p.k] = value;
  }
  return out;
}

/** Seed 24 h of plausible history so charts and trend tiles are useful on load. */
export function seedHistory() {
  const now = Date.now();
  const stage = stageNow().id;
  for (const p of PARAMS) {
    const points = [];
    const goal = baseTarget(p.k, stage > 4 ? 4 : stage);
    for (let i = 48; i >= 1; i--) {
      const ts = now - i * 30 * 60 * 1000;
      const date = new Date(ts);
      const hour = date.getHours() + date.getMinutes() / 60;
      const daylight = Math.sin(((hour - 9) / 24) * 2 * Math.PI); // warm afternoon
      let value = goal;
      if (p.k === "airTemp") value = goal + daylight * 1.3;
      else if (p.k === "soilTemp") value = goal + daylight * .7;
      else if (p.k === "rh") value = goal - daylight * 3;
      else if (p.k === "co2") value = goal - daylight * 40;
      value += noise() * p.noise * .6;
      if (p.noise === 0 && goal === 0) value = 0;
      if (value < 0) value = 0;
      points.push({ t: ts, v: value });
    }
    R.history[p.k] = points;
  }
}

/* ------------------------------------------------------------------ live feed */

/**
 * Read one sample.
 *  mock -> built-in simulator (scenario demos)
 *  http -> GET JSON from the Pi, e.g.
 *          {"airTemp":17.2,"rh":66,"co2":950,...}
 *  Missing keys are shown as "no data".
 */
export async function readSource() {
  if (S.settings.source === "mock") {
    R.source = { ok: true, msg: "Simulator running" };
    return simStep();
  }

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 4000);
    let res;
    try {
      res = await fetch(S.settings.url, { signal: controller.signal, cache: "no-store" });
    } finally {
      clearTimeout(timeout);
    }
    if (!res.ok) throw new Error("HTTP " + res.status);

    const json = await res.json();
    updateSourceMetadata(json);
    if (!R.wsOpen) {
      try {
        const actuatorResponse = await fetch(apiBase() + "/api/actuators", { cache: "no-store" });
        if (actuatorResponse.ok) syncActuators(await actuatorResponse.json());
      } catch { /* readings remain usable when the actuator endpoint is unavailable */ }
    }
    return normalizeReadings(json);
  } catch (e) {
    const reason = e.name === "AbortError" ? "timeout" : e.message;
    R.source = { ok: false, msg: "Can't reach " + S.settings.url + " (" + reason + ")" };
    return null;
  }
}

/* ------------------------------------------------------------------ AI models */

/** 1 h / 3 h forecast, early warnings and sensor-fault nowcasts. */
export async function fetchAI() {
  if (S.settings.source !== "http") {
    R.ai = null;
    return;
  }
  try {
    const res = await fetch(apiBase() + "/api/forecast", { cache: "no-store" });
    const json = await res.json();
    R.ai = res.ok ? json : { ok: false, error: json.error || "Forecast service returned HTTP " + res.status };
    if (R.ai.ok) {
      (R.ai.warnings || []).forEach((w) =>
        pushEvent(w.level, "AI forecast: " + w.action, w.message, "ai:" + w.message.slice(0, 40))
      );
      (R.ai.sensor_faults || []).forEach((f) =>
        pushEvent(
          "warn",
          f.sensor === "system" ? "Several sensors changed at once" : f.label + " sensor may be faulty",
          f.sensor === "system"
            ? f.reading + ". Check the logger and power."
            : "Reading " + f.reading + ", expected about " + f.expected + ". It " + f.reasons.join(" and ") + ".",
          "fault:" + f.sensor
        )
      );
      save();
    }
  } catch (e) {
    R.ai = { ok: false, error: "Can't reach the AI service at " + apiBase() };
  }
  refresh(true);
}

/** Classify one leaf photo with the on-Pi ONNX model. */
export async function classifyPhoto(file) {
  R.vision = { busy: true };
  refresh(false);
  try {
    const res = await fetch(apiBase() + "/api/vision", {
      method: "POST",
      headers: { "Content-Type": file.type || "application/octet-stream" },
      body: file
    });
    const result = await res.json();
    if (!res.ok) throw new Error(result.error || "Photo analysis returned HTTP " + res.status);
    recordVisionResult(result, "Uploaded photo");
  } catch (e) {
    R.vision = { error: e.name === "TypeError" ? "Can't reach the AI service at " + apiBase() : e.message };
  }
  refresh(false);
}

/** Capture a still from the Pi camera and run it through the same classifier. */
export async function captureCameraPhoto() {
  R.vision = { busy: true };
  refresh(false);
  try {
    const res = await fetch(apiBase() + "/api/vision/camera", { cache: "no-store" });
    const result = await res.json();
    if (!res.ok) throw new Error(result.error || "Camera check returned HTTP " + res.status);
    recordVisionResult(result, "Pi camera capture");
  } catch (e) {
    R.vision = { error: e.name === "TypeError" ? "Can't reach the camera service at " + apiBase() : e.message };
  }
  refresh(false);
}

function recordVisionResult(result, source) {
  R.vision = { ...result, source, analyzedAt: Date.now() };
}

/** Send a manual actuator mode to the Pi; the server performs the relay write. */
export async function setActuatorMode(actuator, mode) {
  let token = "";
  try { token = sessionStorage.getItem("agri-control-token") || ""; } catch { /* storage may be unavailable */ }
  const res = await fetch(apiBase() + "/api/actuators", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Agri-Control-Token": token },
    body: JSON.stringify({ actuator, mode })
  });
  const json = await res.json();
  if (!res.ok || !json.ok) throw new Error(json.error || "Actuator command failed (HTTP " + res.status + ")");
  return json.actuators;
}

/** Current readings as a pretty JSON sample for the Settings page. */
export function readingsSample() {
  return JSON.stringify(
    Object.fromEntries(PARAMS.map((p) => [p.k, +fmt(p.k, R.readings[p.k]) || 0])),
    null,
    2
  );
}
