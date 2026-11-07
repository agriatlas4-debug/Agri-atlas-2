/* ==========================================================================
   Page: Controls — actuator modes, rules firing now and the rule set.
   ========================================================================== */

import { bootPage } from "../core/boot.js";
import { ACTUATORS, ON_WORD, SCENARIOS } from "../core/config.js";
import { S, R, stageNow } from "../core/state.js";
import { ic, esc } from "../core/ui.js";

function render() {
  const stage = stageNow().id;

  const actuators = ACTUATORS.map((a) => {
    const state = R.actions[a.k] || { on: false, why: [] };
    const mode = S.overrides[a.k] || "auto";
    return `<div class="act ${state.on ? "on" : ""}"><div class="grow"><div class="t">${a.label}</div><div class="why">${state.on ? ON_WORD[a.k] : "Off"}${state.why.length ? ": " + esc(state.why.join(", ")) : ""}</div></div>
    <div class="seg-ctl" role="group" aria-label="${a.label} mode">${["auto", "on", "off"].map((m) => `<button type="button" data-ovr="${a.k}:${m}" aria-pressed="${mode === m}">${m[0].toUpperCase() + m.slice(1)}</button>`).join("")}</div></div>`;
  }).join("");

  const hits = R.hits || [];

  return `<div class="grid g-main">
    <div class="card"><div class="card-head"><h2>${ic("sliders", 18)} Actuators</h2><div class="right tiny muted">Auto follows the rules below</div></div><div class="grid">${actuators}</div></div>
    <div class="grid" style="align-content:start">
      <div class="card"><div class="card-head"><h2>Rules firing now</h2></div>${hits.length ? `<div class="list">${hits.map((h) => `<div class="row"><div class="aic ${h.level}">!</div><div class="grow"><div class="t">${esc(h.msg)}</div><div class="d">Rule ${h.id}</div></div></div>`).join("")}</div>` : `<div class="small muted">No rule is firing. Conditions are inside the stage ${stage || "–"} limits.</div>`}</div>
      ${S.settings.source === "mock" ? `<div class="card"><div class="card-head"><h2>Test a scenario</h2></div><p class="small muted" style="margin:0 0 10px">Push the simulator toward a stress condition and watch the rules respond.</p>
        <div style="display:flex;flex-wrap:wrap;gap:8px">${Object.entries(SCENARIOS).map(([key, scenario]) => `<button type="button" class="btn sm ${R.scenario === key ? "primary" : ""}" data-scn="${key}" aria-pressed="${R.scenario === key}">${scenario.label}</button>`).join("")}</div></div>` : ""}
    </div>
  </div>
  <div class="card"><div class="card-head"><h2>Rule set</h2><div class="right tiny muted">From SPEC-KINIGI-AIR-002 §2 and the soil override actions</div></div>
  <div class="code">STAGE  = day 1–21 Sprouting | 22–50 Vegetative | 51–70 Tuber initiation | 71–115 Tuber bulking
R1  RH > 85%                                  → exhaust fans ON, dehumidifier ON, alert late blight
R2  stage 3 AND air temp > 22 °C              → shade netting DEPLOY, misting PULSE, alert tuber set
R3  stage 4 AND RH > 65%                      → exhaust fans ON (harden skins)
R4  stage 3 AND soil temp (4 cm) > 21 °C      → root-zone drip cooling ON, shade DEPLOY
R5  soil O₂ < 8%                              → irrigation HALT, drainage ENGAGE
R6  pH < 5.0                                  → alkaliniser INJECT (fertigation manifold)
R7  pH > 6.8                                  → acidifier INJECT (fertigation manifold)
IRR moisture < stage optimum AND soil O₂ ≥ 8% → irrigation ON
Rules are evaluated independently, so several can fire at once.</div></div>`;
}

bootPage("controls", { render });
