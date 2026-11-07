/* ==========================================================================
   Page: Settings — farm identity, crop clock, data source and reset.
   ========================================================================== */

import { bootPage } from "../core/boot.js";
import { S, R } from "../core/state.js";
import { readingsSample } from "../core/api.js";
import { ic, esc } from "../core/ui.js";

function render() {
  const s = S.settings;
  let controlToken = "";
  try { controlToken = sessionStorage.getItem("agri-control-token") || ""; } catch { /* storage may be unavailable */ }

  return `<div class="card"><div class="card-head"><h2>${ic("gear", 18)} Farm and crop</h2></div><form id="setForm" class="grid g-3" onsubmit="return false">
    <label class="f">Farm or block name <input class="inp" name="farm" value="${esc(s.farm)}"></label>
    <label class="f">Manager <input class="inp" name="manager" value="${esc(s.manager)}"></label>
    <label class="f">Planting date (day 1) <input class="inp" name="planting" type="date" value="${esc(s.planting)}"></label>
    <label class="f">Root zone depth (cm) <input class="inp" name="rootDepth" type="number" min="0" max="80" value="${esc(s.rootDepth)}"></label>
    <label class="f">Theme <select class="inp" name="theme">${["auto", "light", "dark"].map((t) => `<option ${s.theme === t ? "selected" : ""}>${t}</option>`).join("")}</select></label>
  </form></div>
  <div class="card"><div class="card-head"><h2>${ic("chip", 18)} Data source</h2><div class="right small"><span class="dot ${R.source.ok ? (s.source === "mock" ? "warn" : "") : "crit"}"></span>${esc(R.source.msg)}</div></div>
  <form id="srcForm" class="grid g-3" onsubmit="return false">
    <label class="f">Source <select class="inp" name="source"><option value="mock" ${s.source === "mock" ? "selected" : ""}>Simulator (mock data)</option><option value="http" ${s.source === "http" ? "selected" : ""}>Raspberry Pi (live WebSocket)</option></select></label>
    <label class="f" style="grid-column:span 1">Endpoint URL <input class="inp" name="url" value="${esc(s.url)}"></label>
    <label class="f">Fallback refresh every (seconds) <input class="inp" name="interval" type="number" min="1" max="300" value="${esc(s.interval)}"></label>
  </form>
  <p class="small muted">The Pi pushes readings over WebSocket (<code>/ws</code>) and also answers a GET with the same JSON. Missing keys show as no data. This published link can't reach devices on your network. Run pi/server.py on the Pi and open http://&lt;pi-address&gt;:8000 instead: the dashboard connects to the sensors and AI models automatically.</p>
  <form id="controlForm" class="grid g-3" onsubmit="return false">
    <label class="f">Manual-control token <input class="inp" name="controlToken" type="password" autocomplete="off" value="${esc(controlToken)}" placeholder="Set AGRI_CONTROL_TOKEN on the Pi first"></label>
    <p class="small muted" style="margin:0">Required for physical relay overrides. The token is kept only in this browser session. Manual controls stay disabled until the Pi is configured with the same <code>AGRI_CONTROL_TOKEN</code>.</p>
  </form>
  <div class="code">${esc(readingsSample())}</div></div>
  <div class="card"><div class="card-head"><h2>Reset</h2></div><p class="small muted" style="margin-top:0">Clears alerts, stock, users, inspections and settings saved on this device.</p><button class="btn" id="resetAll" type="button">Reset all data</button></div>`;
}

bootPage("settings", { render });
