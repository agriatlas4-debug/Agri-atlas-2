/* ==========================================================================
   Boot — mount one page, seed data, start the live loop and AI refresh.
   Every page module calls bootPage() as its single entry point.
   ========================================================================== */

import { PARAMS, PAGE_BY_KEY, PAGES, LIVE_PAGES } from "./config.js";
import { S, R, save, stageNow, syncActuators } from "./state.js";
import { classify } from "./spec.js";
import { applyTheme, toast, isEditingContent } from "./ui.js";
import { renderShell, bindShell, renderChrome } from "./shell.js";
import { bindActions } from "./actions.js";
import { seedHistory } from "./api.js";
import { evaluate, tick, startTimer } from "./live.js";
import { startSocket } from "./socket.js";
import { fetchAI } from "./api.js";
import { soilNowHTML } from "./components.js";
import { setRefresher } from "./refresh.js";

let pageKey = "overview";
let pageRender = () => "";

/** Render the active page. Soft renders skip text inputs so typing survives. */
export function render(soft = false) {
  if (soft && (!LIVE_PAGES.has(pageKey) || isEditingContent())) {
    renderChrome(pageKey);
    updateLiveBits();
    return;
  }
  const view = document.getElementById("view");
  if (view) view.innerHTML = pageRender();
  renderChrome(pageKey);
}

function updateLiveBits() {
  const timestamp = document.getElementById("camTs");
  if (timestamp) timestamp.textContent = new Date().toLocaleTimeString();

  const soil = document.getElementById("soilNow");
  if (soil) soil.innerHTML = soilNowHTML();
}

/** Seed last-known levels so a normal start does not flood the alert log. */
function primeLevels() {
  const readings = {};
  for (const p of PARAMS) {
    const history = R.history[p.k];
    readings[p.k] = history[history.length - 1].v;
  }
  R.readings = readings;

  const stage = stageNow().id;
  for (const p of PARAMS) {
    R.lastLevels[p.k] = classify(p.k, readings[p.k], stage, R.history[p.k]).lvl;
  }

  if (!S.events.length) {
    S.events.push({
      id: 1,
      t: Date.now() - 3600e3,
      level: "info",
      title: "Monitoring started",
      detail: "Kinigi module v2 loaded with " + PARAMS.length + " sensor channels.",
      key: "boot",
      ack: false
    });
  }
}

/** If served by the Pi on another port, adopt its live feed automatically. */
async function autoConnect() {
  if (new URLSearchParams(location.search).get("demo") === "1") return;
  if (!/^https?:$/.test(location.protocol)) return;
  if (S.settings.source === "http" && S.settings.url === location.origin + "/api/readings") return;

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 2500);
    const res = await fetch(location.origin + "/api/actuators", { signal: controller.signal });
    clearTimeout(timeout);
    if (!res.ok) return;
    syncActuators(await res.json());

    S.settings.source = "http";
    S.settings.url = location.origin + "/api/readings";
    save();
    startTimer();
    tick(false);
    startSocket();
    fetchAI();
    toast("Connected to the Raspberry Pi");
  } catch (e) {
    /* stay on the configured source */
  }
}

/**
 * @param {string} key  page key from config.js PAGES
 * @param {{ render: () => string, actions?: Record<string, Function> }} definition
 */
export function bootPage(key, definition) {
  const page = PAGE_BY_KEY[key] || PAGES[0];
  pageKey = page.key;
  R.page = page.key;

  applyTheme(S.settings.theme);
  renderShell(page.key);
  pageRender = definition.render;
  setRefresher(render);
  bindShell();
  bindActions({ page: page.key, render, actions: definition.actions || {} });

  seedHistory();
  primeLevels();
  evaluate();
  save();
  render(false);

  tick(true);
  startTimer();
  startSocket();
  fetchAI();
  setInterval(fetchAI, 60000);
  autoConnect();
}
