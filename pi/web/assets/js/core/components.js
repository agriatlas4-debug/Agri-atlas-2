/* ==========================================================================
   Shared UI components — reused by more than one page.
   ========================================================================== */

import { P, STAGES, CYCLE_END, ACTUATORS, ON_WORD } from "./config.js";
import { S, R, dayNow, stageNow } from "./state.js";
import { fmtRange, specFor, stageForDay } from "./spec.js";
import { ic, fmt, esc, tm, LVL_TXT } from "./ui.js";
import { lineChart } from "./charts.js";

export function tile(key) {
  const p = P[key];
  const status = R.live[key] || { lvl: "none" };
  const stage = stageNow().id;
  const cls = status.lvl === "crit" ? "is-crit" : status.lvl === "warn" ? "is-warn" : "";
  return `<div class="card tile ${p.grp === "soil" ? "soil" : ""} ${cls}">
    <div class="ic">${ic(p.icon, 20)}</div>
    <div style="min-width:0"><div class="lbl">${p.label}</div>
      <div class="val num">${fmt(key, R.readings[key])}<small>${p.unit}</small></div>
      <div class="st ${status.lvl}">${LVL_TXT[status.lvl]}</div>
      <div class="rng">Optimal ${fmtRange(key, stage)}</div></div></div>`;
}

export function cycleCard() {
  const day = dayNow();
  const stage = stageForDay(day);
  const pct = Math.max(0, Math.min(1, (day - .5) / CYCLE_END));
  const harvest = new Date(new Date(S.settings.planting + "T00:00:00").getTime() + (CYCLE_END - 1) * 864e5);

  const segments = STAGES.map((s) => {
    const width = (s.to - s.from + 1) / CYCLE_END * 100;
    const cls = day > s.to ? "done" : day >= s.from ? "now" : "next";
    const fill = cls === "now"
      ? `<div class="fill" style="width:${((day - s.from + 1) / (s.to - s.from + 1) * 100).toFixed(1)}%"></div>`
      : "";
    return `<div class="seg ${cls}" style="width:${width}%">${fill}<b>${s.name}</b><span>Days ${s.from}–${s.to}</span></div>`;
  }).join("");

  const dayText = day < 1
    ? `<div class="cycle-day">–${1 - day}<small>days to planting</small></div>`
    : day > CYCLE_END
      ? `<div class="cycle-day">${day}<small>days</small></div>`
      : `<div class="cycle-day num">${day}<small>of ${CYCLE_END} days</small></div>`;

  return `<section class="card cycle" aria-label="Crop cycle">
    <div class="cycle-top">${dayText}
      <div><div class="cycle-stage">${stage.id && stage.id <= 4 ? "Stage " + stage.id + ": " : ""}${stage.name}</div><div class="cycle-focus">${stage.focus}</div></div>
      <div class="cycle-meta">Kinigi, ${esc(S.settings.farm)}<br>Planted ${new Date(S.settings.planting + "T00:00:00").toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" })}, harvest from ${harvest.toLocaleDateString([], { day: "numeric", month: "short" })}</div></div>
    <div class="track-wrap"><div class="track">${segments}</div>${day >= 1 && day <= CYCLE_END ? `<div class="marker" style="left:calc(${(pct * 100).toFixed(2)}% - 1px)" title="Today"></div>` : ""}</div>
    <div class="track-scale"><span>Day 1</span><span>Day 115</span></div></section>`;
}

export function alertRows(list, max = 4) {
  if (!list.length) return `<div class="empty">No alerts. Every reading is inside the Kinigi spec.</div>`;
  return `<div class="list">${list.slice(0, max).map((e) => `<div class="row"><div class="aic ${e.level}">${e.level === "info" ? "i" : "!"}</div>
    <div class="grow"><div class="t">${esc(e.title)}</div><div class="d">${esc(e.detail)}</div></div>
    <div class="tiny muted num" style="text-align:right">${tm(e.t)}<br><span class="pill ${e.level}" style="margin-top:4px">${e.level === "crit" ? "Critical" : e.level === "warn" ? "Warning" : "Info"}</span></div></div>`).join("")}</div>`;
}

export function camCard(compact) {
  return `<div class="card"><div class="card-head"><h2>${ic("cam", 18)} Camera view</h2><div class="right"><span class="small"><span class="dot ${S.settings.source === "mock" ? "warn" : ""}"></span>${S.settings.source === "mock" ? "Simulated feed" : "Live"}</span></div></div>
    <div class="cam" id="cam"><img id="camImg" src="/api/vision/stream" alt="Live camera"><div class="cam-tag">${ic("cam", 15)} Kinigi block A, rows 1–14</div><div class="cam-ts num" id="camTs">${new Date().toLocaleTimeString()}</div></div>
    ${compact ? `<div style="margin-top:12px;display:flex;gap:8px;flex-wrap:wrap"><a class="btn" href="/health">${ic("leaf", 16)} Run plant health check</a></div>` : ""}
    <div style="margin-top:10px;display:flex;gap:8px;flex-wrap:wrap">
      <button class="btn sm" id="camZoomOut" type="button">Zoom out</button>
      <button class="btn sm" id="camZoomIn" type="button">Zoom in</button>
    </div>
  </div>`;
}

export function healthCard() {
  const pi = S.settings.source === "mock"
    ? { t: "Simulator", s: "Mock data", l: "warn" }
    : R.source.ok
      ? { t: "Raspberry Pi", s: "Online", l: "good" }
      : { t: "Raspberry Pi", s: "Unreachable", l: "crit" };

  const items = [
    ["chip", pi.t, pi.s, pi.l],
    ["db", "Local storage", "Saving on this device", "good"],
    ["cam", "Camera module", S.settings.source === "mock" ? "Pi camera not connected in simulator" : "See camera view for stream status", "info"],
    ["wifi", "Network", navigator.onLine ? "Connected" : "Offline", navigator.onLine ? "good" : "crit"]
  ];

  return `<div class="card"><div class="card-head"><h2>${ic("shield", 18)} System health</h2></div><div class="health">${items.map(([icon, title, state, level]) => `<div class="hbox">${ic(icon, 20)}<div><div class="t">${title}</div><div class="tiny"><span class="dot ${level === "good" ? "" : level}"></span>${state}</div></div></div>`).join("")}</div></div>`;
}

export function trendCard() {
  const keys = ["airTemp", "rh", "soilTemp", "moist", "ph"];
  const key = keys.includes(R.chartKey) ? R.chartKey : "airTemp";
  const stage = stageNow().id;
  const spec = specFor(key, stage);
  return `<div class="card"><div class="card-head"><h2>${ic("chart", 18)} Last 24 hours</h2><div class="right"><div class="seg-ctl" role="group" aria-label="Trend parameter">${keys.map((k) => `<button type="button" data-chart="${k}" aria-pressed="${k === key}">${P[k].label.replace(" (4 cm)", "").replace("Air temperature", "Air temp")}</button>`).join("")}</div></div></div>
  ${lineChart({ series: [{ color: P[key].grp === "soil" ? "var(--soil)" : "var(--leaf)", pts: R.history[key] || [] }], band: spec?.g && key !== "soilO2" ? spec.g : null, yLabel: P[key].label })}
  <div class="tiny muted">${P[key].label} in ${P[key].unit || "pH units"}. Shaded band is the optimal range for stage ${stage || "–"}.</div></div>`;
}

export function activeActs() {
  const on = ACTUATORS.filter((a) => R.actions[a.k]?.on);
  return `<div class="card"><div class="card-head"><h2>${ic("sliders", 18)} Automation</h2><div class="right"><a class="btn ghost sm" href="/controls">Open controls</a></div></div>
    ${on.length ? `<div class="grid g-2">${on.map((a) => `<div class="act on"><div class="grow"><div class="t">${a.label}: ${ON_WORD[a.k]}</div><div class="why">${esc(R.actions[a.k].why.join(", "))}</div></div></div>`).join("")}</div>` : `<div class="small muted">All actuators idle. Nothing needs correcting right now.</div>`}</div>`;
}

export function aiCard() {
  const head = `<div class="card-head"><h2>${ic("chart", 18)} AI forecast</h2><div class="right tiny muted">1 h and 3 h ahead, from the Pi model</div></div>`;
  if (S.settings.source !== "http") {
    return `<div class="card">${head}<p class="small muted" style="margin:0">Forecasts and sensor-fault detection run on the Raspberry Pi server. Switch the data source to your Pi in Settings to see them here.</p></div>`;
  }

  const ai = R.ai;
  if (!ai) return `<div class="card">${head}<p class="small muted" style="margin:0">Loading forecast…</p></div>`;
  if (!ai.ok) return `<div class="card">${head}<p class="small" style="margin:0;color:var(--warn)">${esc(ai.error)}</p></div>`;

  const keys = ["moist", "soilTemp", "airTemp", "rh"];
  const arrow = (now, future) => {
    const delta = future - now;
    return Math.abs(delta) < .05 ? "→" : delta > 0 ? "↑" : "↓";
  };

  const warnings = ai.warnings || [];
  const faults = ai.sensor_faults || [];

  return `<div class="card">${head}<div class="tbl-wrap"><table><thead><tr><th>Parameter</th><th>Now</th><th>In 1 h</th><th>In 3 h</th></tr></thead><tbody>
    ${keys.map((key) => {
      const f = ai.forecast[key];
      const spec = specFor(key, ai.stage);
      const outOfRange = (v) => spec && (v < spec.g[0] || v > spec.g[1]) ? 'style="color:var(--warn);font-weight:700"' : "";
      return `<tr><td><b>${P[key].label}</b></td><td class="num">${fmt(key, f.now)}</td><td class="num" ${outOfRange(f["1h"])}>${arrow(f.now, f["1h"])} ${fmt(key, f["1h"])}</td><td class="num" ${outOfRange(f["3h"])}>${arrow(f.now, f["3h"])} ${fmt(key, f["3h"])} ${P[key].unit}</td></tr>`;
    }).join("")}
  </tbody></table></div>
  ${warnings.length ? `<div class="list" style="margin-top:8px">${warnings.map((w) => `<div class="row"><div class="aic ${w.level}">!</div><div class="grow"><div class="t">${esc(w.action)}</div><div class="d">${esc(w.message)}</div></div></div>`).join("")}</div>` : `<div class="small muted" style="margin-top:8px">No threshold crossings expected in the next 3 hours.</div>`}
  ${faults.length ? `<div class="note" style="margin-top:8px;background:var(--warn-bg);display:block">${faults.map((f) => `<b>${esc(f.label)}</b> ${esc(f.reasons.join(" and "))}${f.sensor === "system" ? " (" + esc(f.reading) + "). Check the logger and power, or whether a door was opened." : " (reads " + f.reading + ", expected about " + f.expected + "). Check the probe."}`).join("<br>")}</div>` : ""}</div>`;
}

export function photoCard() {
  const vision = R.vision;
  const body = S.settings.source !== "http"
    ? `<p class="small muted" style="margin:0">The photo model runs on the Raspberry Pi server. Switch the data source to your Pi in Settings to use it.</p>`
     : `<p class="small muted" style="margin:0 0 10px">Analyze the current Pi camera frame or upload a close, well-lit leaf photo. Results are shown temporarily and are not saved.</p>
       <button class="btn" id="camCapture" type="button" style="margin:0 8px 10px 0">${ic("cam", 16)} Analyze current camera frame</button>
       <label class="btn primary" style="width:fit-content">${ic("cam", 16)} Analyze uploaded photo<input id="photoIn" type="file" accept="image/*" capture="environment" hidden></label>
       ${vision ? (vision.busy
         ? `<p class="small muted">Analysing…</p>`
         : vision.error
           ? `<p class="small" style="color:var(--crit)">${esc(vision.error)}</p>`
           : `<div class="result ${vision.label === "healthy" ? "good" : vision.label === "uncertain" ? "info" : vision.label.includes("late") ? "crit" : "warn"}" style="margin-top:12px"><h3>${esc(vision.label.replace("_", " "))} <span class="small muted">${Math.round(vision.confidence * 100)}% confident</span></h3><p class="small" style="margin:0">${esc(vision.advice)}</p>
              <p class="tiny muted" style="margin:8px 0 0">${Object.entries(vision.probs || {}).map(([k, p]) => k.replace("_", " ") + " " + Math.round(p * 100) + "%").join(", ")}</p>
              <p class="tiny muted" style="margin:6px 0 0">${esc(vision.source || "Current image")} · ${new Date(vision.analyzedAt || Date.now()).toLocaleTimeString()}</p></div>`)
         : ""}`;
  return `<div class="card"><div class="card-head"><h2>${ic("leaf", 18)} AI photo check</h2></div>${body}</div>`;
}

export function soilNowHTML() {
  const status = R.live.moist || { lvl: "none" };
  const stage = stageNow().id;
  return `<div class="small"><b>Soil moisture now:</b> <span class="num">${fmt("moist", R.readings.moist)}% FC</span> <span class="pill ${status.lvl}">${LVL_TXT[status.lvl]}</span> <span class="muted">(optimal ${fmtRange("moist", stage)})</span></div>`;
}
