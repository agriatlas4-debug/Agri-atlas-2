/* ==========================================================================
   Page: Analytics — history for one channel, range selector and statistics.
   ========================================================================== */

import { bootPage } from "../core/boot.js";
import { PARAMS, P } from "../core/config.js";
import { R, stageNow } from "../core/state.js";
import { specFor, fmtRange } from "../core/spec.js";
import { ic, fmt } from "../core/ui.js";
import { lineChart } from "../core/charts.js";

function statCard(label, value) {
  return `<div class="card tile" style="display:block"><div class="lbl">${label}</div><div class="val num" style="font-size:22px">${value}</div></div>`;
}

function render() {
  const key = R.chartKey;
  const stage = stageNow().id;
  const spec = specFor(key, stage);
  const now = Date.now();
  const points = (R.history[key] || []).filter((p) => p.t >= now - R.chartRange * 3600e3);
  const values = points.map((p) => p.v);
  const inRange = spec ? values.filter((v) => v >= spec.g[0] && v <= spec.g[1]).length : 0;
  const color = P[key].grp === "soil" ? "var(--soil)" : "var(--leaf)";

  return `<div class="card"><div class="card-head"><h2>${ic("chart", 18)} Sensor history</h2>
    <div class="right" style="flex-wrap:wrap"><select class="inp" id="anaKey" aria-label="Parameter">${PARAMS.map((p) => `<option value="${p.k}" ${p.k === key ? "selected" : ""}>${p.label}</option>`).join("")}</select>
    <div class="seg-ctl" role="group" aria-label="Range">${[6, 12, 24].map((h) => `<button type="button" data-rng="${h}" aria-pressed="${R.chartRange === h}">${h} h</button>`).join("")}</div></div></div>
    ${lineChart({ series: [{ color, pts: points }], band: spec && key !== "soilO2" ? spec.g : null, h: 260, yLabel: P[key].label })}
    <div class="legend" style="margin-top:6px"><span><i style="background:${color}"></i>${P[key].label} (${P[key].unit || "pH"})</span><span><i style="background:var(--good);opacity:.35"></i>Optimal for stage ${stage || "–"}: ${fmtRange(key, stage)}</span></div></div>
  <div class="tiles">
    ${statCard("Average", values.length ? fmt(key, values.reduce((a, b) => a + b, 0) / values.length) : "—")}
    ${statCard("Minimum", values.length ? fmt(key, Math.min(...values)) : "—")}
    ${statCard("Maximum", values.length ? fmt(key, Math.max(...values)) : "—")}
    ${statCard("Time in optimal", spec && values.length ? Math.round(inRange / values.length * 100) + "%" : "—")}
    ${statCard("Samples", values.length)}
  </div>`;
}

bootPage("analytics", { render });
