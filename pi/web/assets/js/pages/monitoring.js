/* ==========================================================================
   Page: Monitoring — every channel, the air/soil tables and the full spec.
   ========================================================================== */

import { bootPage } from "../core/boot.js";
import { PARAMS, STAGES } from "../core/config.js";
import { S, R, stageNow } from "../core/state.js";
import { specFor, fmtRange } from "../core/spec.js";
import { ic, fmt, esc, LVL_TXT } from "../core/ui.js";
import { tile } from "../core/components.js";

function readingsTable(group, stage) {
  const rows = PARAMS.filter((p) => p.grp === group).map((p) => {
    const status = R.live[p.k] || { lvl: "none", why: "" };
    return `<tr><td><b>${p.label}</b></td><td class="num">${fmt(p.k, R.readings[p.k])} ${p.unit}</td><td class="num">${fmtRange(p.k, stage)}</td><td><span class="pill ${status.lvl}">${LVL_TXT[status.lvl]}</span></td><td class="small">${esc(status.why)}</td></tr>`;
  }).join("");

  const rootRow = group === "soil" ? (() => {
    const depth = +S.settings.rootDepth;
    const level = depth < 10 ? "crit" : depth < 15 || depth > 30 ? "warn" : "good";
    return `<tr><td><b>Root zone depth</b> <span class="tiny muted">(set in Settings)</span></td><td class="num">${depth} cm</td><td>15–30 cm</td><td><span class="pill ${level}">${LVL_TXT[level]}</span></td><td class="small">${level === "crit" ? "Root restriction: increase container depth" : level === "warn" ? "Outside optimal depth" : "Within optimal range"}</td></tr>`;
  })() : "";

  return `<div class="tbl-wrap"><table><thead><tr><th>Parameter</th><th>Reading</th><th>Optimal (stage ${stage || "–"})</th><th>Status</th><th>Reason</th></tr></thead><tbody>${rows}${rootRow}</tbody></table></div>`;
}

function specMatrix(stage) {
  return `<div class="tbl-wrap"><table><thead><tr><th>Parameter</th>${STAGES.map((s) => `<th>${s.id}. ${s.name}<br><span class="tiny muted">Days ${s.from}–${s.to}</span></th>`).join("")}</tr></thead><tbody>
    ${PARAMS.map((p) => `<tr><td><b>${p.label}</b></td>${STAGES.map((s) => {
      const spec = specFor(p.k, s.id);
      const critical = spec && spec.c.length ? `<br><span class="tiny" style="color:var(--crit)">${spec.c.map((c) => c[0] + " " + c[1]).join(", ")}</span>` : "";
      const fluctuation = spec && spec.fluct ? `<br><span class="tiny" style="color:var(--crit)">swing > ${spec.fluct}%</span>` : "";
      return `<td class="small num" style="${s.id === stage ? "background:var(--sprout)" : ""}">${spec ? fmtRange(p.k, s.id) + critical + fluctuation : `<span class="muted">Not in spec</span>`}</td>`;
    }).join("")}</tr>`).join("")}
  </tbody></table></div>`;
}

function render() {
  const stage = stageNow().id;
  return `<div class="tiles">${PARAMS.map((p) => tile(p.k)).join("")}</div>
  <div class="grid g-2" style="align-items:start">
    <div class="card"><div class="card-head"><h2>${ic("cloud", 18)} Air and climate</h2></div>${readingsTable("air", stage)}</div>
    <div class="card"><div class="card-head"><h2>${ic("sprout", 18)} Soil and root zone</h2></div>${readingsTable("soil", stage)}</div>
  </div>
  <div class="card"><div class="card-head"><h2>Kinigi spec by stage</h2><div class="right tiny muted">Optimal range, then critical limits. Current stage highlighted.</div></div>${specMatrix(stage)}</div>`;
}

bootPage("monitoring", { render });
