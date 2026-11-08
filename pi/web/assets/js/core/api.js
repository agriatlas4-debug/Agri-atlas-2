/* ==========================================================================
   Data layer — live Pi feed, AI forecast and vision.
   ========================================================================== */

import { PARAMS } from "./config.js";
import { S, R, save, pushEvent, syncActuators } from "./state.js";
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

/** Report which channels are missing so the UI can say so plainly. */
export function updateSourceMetadata(payload = {}) {
  const meta = payload?._meta;
  if (!meta) {
    R.source = { ok: true, msg: "Raspberry Pi connected" };
    return;
  }
  const missing = Array.isArray(meta.missing_channels) ? meta.missing_channels : [];
  const absent = Array.isArray(meta.not_measured_channels) ? meta.not_measured_channels : [];
  // Keep the header short: the full lists stay available in the API payload.
  const brief = missing.length > 6
    ? missing.slice(0, 6).join(", ") + ` +${missing.length - 6}`
    : missing.join(", ");
  const suffix = (missing.length ? " · no data: " + brief : "")
    + (absent.length ? ` · no sensor: ${absent.length} channels` : "");
  R.source = { ok: true, msg: (suffix ? "Raspberry Pi connected" + suffix : "Raspberry Pi connected") };
}

/* ------------------------------------------------------------------ live feed */

/**
 * Read one sample from the Pi:
 *   GET /api/readings -> {"airTemp":17.2,"rh":66,...,"_meta":{...}}
 * Missing keys arrive as null and are shown as "no data". There is no
 * simulator: what the hardware cannot measure is reported as absent.
 */
export async function readSource() {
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
