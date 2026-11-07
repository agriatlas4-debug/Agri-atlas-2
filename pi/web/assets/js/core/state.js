/* ==========================================================================
   State — persistent farm data (localStorage) and runtime sensor state.
   ========================================================================== */

import { PARAMS } from "./config.js";
import { stageForDay } from "./spec.js";

export const LS = "agri-atlas-kinigi-v1";

const today = new Date();
// demo default: day 55, tuber initiation
const defaultPlanting = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 54);
const iso = (d) => d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");

const DEFAULTS = {
  settings: {
    farm: "Kinigi greenhouse A",
    manager: "Jean Paul",
    planting: iso(defaultPlanting),
    source: "http",
    url: (location.origin || "http://localhost:8000") + "/api/readings",
    interval: 3,
    rootDepth: 22,
    theme: "auto"
  },
  overrides: {},
  events: [],
  stock: [
    { id: 1, name: "Kinigi seed tubers", cat: "Seed", qty: 420, unit: "kg", min: 100 },
    { id: 2, name: "NPK 17-17-17", cat: "Fertiliser", qty: 85, unit: "kg", min: 50 },
    { id: 3, name: "DAP (18-46-0)", cat: "Fertiliser", qty: 40, unit: "kg", min: 25 },
    { id: 4, name: "Muriate of potash (KCl)", cat: "Fertiliser", qty: 30, unit: "kg", min: 40 },
    { id: 5, name: "Mancozeb fungicide", cat: "Crop protection", qty: 6, unit: "kg", min: 4 },
    { id: 6, name: "Pesticide (cypermethrin)", cat: "Crop protection", qty: 5, unit: "L", min: 10 },
    { id: 7, name: "Elemental sulphur (acidifier)", cat: "pH correction", qty: 18, unit: "kg", min: 10 },
    { id: 8, name: "Agricultural lime (alkaliniser)", cat: "pH correction", qty: 50, unit: "kg", min: 20 }
  ],
  users: [
    { id: 1, name: "Jean Paul", role: "Admin", email: "jeanpaul@agri-atlas.rw", active: true },
    { id: 2, name: "Aline Uwase", role: "Agronomist", email: "aline@agri-atlas.rw", active: true },
    { id: 3, name: "Eric Habimana", role: "Field operator", email: "eric@agri-atlas.rw", active: true }
  ],
  inspections: []
};

let stored = null;
try {
  stored = JSON.parse(localStorage.getItem(LS));
} catch (e) {
  stored = null;
}

export const S = Object.assign(structuredClone(DEFAULTS), stored || {});
S.settings = Object.assign({}, DEFAULTS.settings, S.settings || {});
// Older builds persisted photo predictions in the field-inspection list. Keep
// only human field assessments; current camera predictions remain in memory.
S.inspections = (Array.isArray(S.inspections) ? S.inspections : []).filter(
  (item) => !String(item?.result || "").startsWith("AI:")
);

// When served by the Pi, the live feed is the source of truth.
if (/^https?:$/.test(location.protocol) && location.port === "8000") {
  S.settings.source = "http";
  S.settings.url = location.origin + "/api/readings";
  try { localStorage.setItem(LS, JSON.stringify(persisted())); } catch (e) { /* storage may be full or blocked */ }
}

/** Runtime-only state; rebuilt on each page load. */
export const R = {
  ai: null,
  vision: null,
  readings: {},
  history: {},
  scenario: "normal",
  page: "overview",
  live: {},
  actions: {},
  remoteActuators: null,
  hits: [],
  lastLevels: {},
  wsOpen: false,
  source: { ok: true, msg: S.settings.source === "mock" ? "Simulator running" : "Connecting…" },
  chartKey: "airTemp",
  chartRange: 24
};

function persisted() {
  return {
    settings: S.settings,
    overrides: S.overrides,
    events: S.events.slice(0, 200),
    stock: S.stock,
    users: S.users,
    inspections: S.inspections.slice(0, 100)
  };
}

export function save() {
  try {
    localStorage.setItem(LS, JSON.stringify(persisted()));
  } catch (e) {
    /* ignore quota / private-mode failures — the session still works in memory */
  }
}

export function dayNow() {
  const planted = new Date(S.settings.planting + "T00:00:00");
  return Math.floor((Date.now() - planted.getTime()) / 864e5) + 1;
}

export function stageNow() {
  return stageForDay(dayNow());
}

/** Add an alert once per 30 minutes for the same key and level. */
export function pushEvent(level, title, detail, key) {
  const recent = S.events.some(
    (e) => !e.ack && e.key === key && e.level === level && Date.now() - e.t < 30 * 60e3
  );
  if (recent) return;
  S.events.unshift({ id: Date.now() + Math.random(), t: Date.now(), level, title, detail, key, ack: false });
  if (S.events.length > 200) S.events.length = 200;
}

export const unackCount = () => S.events.filter((e) => !e.ack && e.level !== "info").length;

/** Reset transient readings and levels when the planting date changes. */
export function resetReadings() {
  R.readings = {};
  R.lastLevels = {};
  for (const p of PARAMS) R.live[p.k] = { lvl: "none", why: "" };
}

/** Keep browser controls aligned with the Pi's authoritative relay state. */
export function syncActuators(actuators) {
  if (!actuators || typeof actuators !== "object") return;
  R.actions = actuators;
  R.remoteActuators = actuators;
  let changed = false;
  for (const [key, state] of Object.entries(actuators)) {
    if (!state || !["auto", "on", "off"].includes(state.mode)) continue;
    const previous = S.overrides[key] || "auto";
    if (previous === state.mode) continue;
    if (state.mode === "auto") delete S.overrides[key];
    else S.overrides[key] = state.mode;
    changed = true;
  }
  if (changed) save();
}
