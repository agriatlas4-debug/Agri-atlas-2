/* ==========================================================================
   Live socket — WebSocket push from the Pi with HTTP polling as fallback.

   The Pi broadcasts a JSON frame every AGRI_STREAM_SECONDS (default 1s) with:
     {"type":"readings","ts":"...","day":N,"stage":N,
      "readings":{"airTemp":..,"rh":.., ...},"actuators":{...}}
   The HTTP /api/readings endpoint remains as a fallback and for other clients.
   ========================================================================== */

import { S, R, syncActuators } from "./state.js";
import { normalizeReadings, updateSourceMetadata } from "./api.js";
import { ingest } from "./live.js";
import { refresh } from "./refresh.js";

const RECONNECT_DELAYS = [1000, 2000, 3000, 5000, 8000, 15000];

let ws = null;
let reconnectTimer = null;
let retryIndex = 0;
let wanted = false;
let generation = 0;

/** Derive the WebSocket URL from the configured readings endpoint. */
export function socketURL() {
  try {
    const url = new URL(S.settings.url, window.location?.href || "/");
    if (url.protocol === "https:") url.protocol = "wss:";
    else if (url.protocol === "http:") url.protocol = "ws:";
    else return null;
    url.pathname = "/ws";
    url.search = "";
    url.hash = "";
    return url.toString();
  } catch {
    return null;
  }
}

export function socketOpen() {
  return Boolean(ws && ws.readyState === WebSocket.OPEN);
}

function scheduleReconnect() {
  if (!wanted || reconnectTimer) return;
  const delay = RECONNECT_DELAYS[Math.min(retryIndex, RECONNECT_DELAYS.length - 1)];
  retryIndex = Math.min(retryIndex + 1, RECONNECT_DELAYS.length - 1);
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    connect();
  }, delay);
}

function connect() {
  if (!wanted) return;

  const url = socketURL();
  if (!url) {
    wanted = false;
    R.wsOpen = false;
    R.source = { ok: false, msg: "Live feed unavailable (bad endpoint URL)" };
    refresh(true);
    return;
  }

  const gen = ++generation;
  let socket;
  try {
    socket = new WebSocket(url);
  } catch (e) {
    R.wsOpen = false;
    R.source = { ok: false, msg: "Can't open live feed (" + (e?.message || e) + ")" };
    scheduleReconnect();
    return;
  }
  ws = socket;

  socket.onopen = () => {
    if (gen !== generation) return;
    retryIndex = 0;
    R.wsOpen = true;
    R.source = { ok: true, msg: "Raspberry Pi connected (live)" };
    refresh(true);
  };

  socket.onmessage = (event) => {
    if (gen !== generation) return;
    let data;
    try {
      data = JSON.parse(event.data);
    } catch {
      return;
    }
    if (!data || data.type !== "readings") return;
    updateSourceMetadata(data.readings || {});
    const readings = normalizeReadings(data.readings || {});
    if (data.actuators) syncActuators(data.actuators);
    ingest(readings, false, data.actuators || null);
  };

  socket.onclose = () => {
    if (gen !== generation) return;
    ws = null;
    R.wsOpen = false;
    R.source = { ok: false, msg: "Live feed disconnected — retrying (HTTP fallback active)" };
    refresh(true);
    scheduleReconnect();
  };

  socket.onerror = () => {
    try {
      socket.close();
    } catch {
      /* onclose reports the failure */
    }
  };
}

/** Close any existing connection without touching the wanted flag. */
function closeSocket() {
  generation += 1;
  clearTimeout(reconnectTimer);
  reconnectTimer = null;
  retryIndex = 0;
  const current = ws;
  ws = null;
  R.wsOpen = false;
  if (!current) return;
  current.onopen = null;
  current.onmessage = null;
  current.onclose = null;
  current.onerror = null;
  try {
    current.close();
  } catch {
    /* already gone */
  }
}

/** Stop reconnecting and close the socket (e.g. when switching to the simulator). */
export function stopSocket() {
  wanted = false;
  closeSocket();
}

/** Connect to the Pi's /ws endpoint if the source is set to the Pi. */
export function startSocket() {
  stopSocket();
  if (S.settings.source !== "http") return;
  if (typeof WebSocket === "undefined") {
    R.source = { ok: true, msg: "Raspberry Pi connected (HTTP; WebSocket unsupported)" };
    return;
  }
  wanted = true;
  connect();
}
