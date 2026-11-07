/* ==========================================================================
   Page: Alerts — what is out of range now and the full alert log.
   ========================================================================== */

import { bootPage } from "../core/boot.js";
import { PARAMS } from "../core/config.js";
import { S, R, stageNow } from "../core/state.js";
import { fmtRange } from "../core/spec.js";
import { fmt, esc, dt, LVL_TXT } from "../core/ui.js";

function render() {
  const stage = stageNow().id;
  const live = PARAMS
    .filter((p) => ["warn", "crit"].includes(R.live[p.k]?.lvl))
    .map((p) => ({ p, status: R.live[p.k] }));

  return `<div class="card"><div class="card-head"><h2>Out of range now</h2><div class="right tiny muted">Stage ${stage || "–"} limits</div></div>
  ${live.length ? `<div class="list">${live.map(({ p, status }) => `<div class="row"><div class="aic ${status.lvl}">!</div><div class="grow"><div class="t">${p.label}: ${fmt(p.k, R.readings[p.k])} ${p.unit}</div><div class="d">${esc(status.why)}. Optimal ${fmtRange(p.k, stage)}.</div></div><span class="pill ${status.lvl}">${LVL_TXT[status.lvl]}</span></div>`).join("")}</div>` : `<div class="small muted">Every reading is inside the spec.</div>`}</div>
  <div class="card"><div class="card-head"><h2>Alert log</h2><div class="right"><button class="btn sm" id="ackAll" type="button">Acknowledge all</button><button class="btn ghost sm" id="clearLog" type="button">Clear log</button></div></div>
  ${S.events.length ? `<div class="list">${S.events.slice(0, 60).map((e) => `<div class="row" style="${e.ack ? "opacity:.55" : ""}"><div class="aic ${e.level}">!</div><div class="grow"><div class="t">${esc(e.title)}</div><div class="d">${esc(e.detail)}</div></div><div class="tiny muted num">${dt(e.t)}</div>${e.ack ? `<span class="pill none">Seen</span>` : `<button class="btn sm" type="button" data-ack="${e.id}">Acknowledge</button>`}</div>`).join("")}</div>` : `<div class="empty">The log is empty.</div>`}</div>`;
}

bootPage("alerts", { render });
