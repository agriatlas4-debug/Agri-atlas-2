/* ==========================================================================
   Page: Camera & plant health — live camera, AI photo check and field
   assessment. Visual signs are always combined with the soil reading;
   wilting alone is never treated as a diagnosis.
   ========================================================================== */

import { bootPage } from "../core/boot.js";
import { S, R, stageNow, save, pushEvent } from "../core/state.js";
import { specFor } from "../core/spec.js";
import { ic, fmt, esc, dt, toast } from "../core/ui.js";
import { camCard, photoCard, soilNowHTML } from "../core/components.js";

function sign(id, title, detail) {
  return `<label class="check"><input type="checkbox" name="sign" value="${id}"><span><b>${title}</b><br><span class="small muted">${detail}</span></span></label>`;
}

/** Combine visual signs with soil moisture; never diagnose from wilting alone. */
function assess(signs, recover) {
  const stage = stageNow().id;
  const moistSpec = specFor("moist", stage);
  const moisture = R.readings.moist;
  const range = moistSpec ? moistSpec.g[0] + "–" + moistSpec.g[1] + "% FC" : "the stage range";
  const dry = moistSpec && moisture != null && moisture < moistSpec.g[0];
  const has = (key) => signs.includes(key);

  const advanced = has("wilt") || has("scorch") || has("stunt");
  const early = has("droop") || has("curl");
  const soil = `Soil moisture reads ${fmt("moist", moisture)}% FC against an optimum of ${range}.`;
  const disease = "Potato diseases can also cause wilting. Cut a stem near the base and look for brown vascular rings or ooze, isolate affected plants and call your agronomist.";

  if (advanced) {
    if (dry || recover === "yes") {
      return { level: "crit", result: "Advanced water stress", text: `${soil} Irrigate now to bring the root zone back to ${range}, then recheck within a few hours. Keep moisture steady to avoid misshapen tubers.` };
    }
    if (recover === "no") {
      return { level: "crit", result: "Wilting with moist soil", text: `${soil} The soil isn't dry and plants don't recover after water, so this is likely not water stress. ${disease}` };
    }
    return { level: "warn", result: "Advanced signs, soil not dry", text: `${soil} Water a few affected plants and recheck. If they firm up, treat as water stress; if they stay wilted, suspect disease. ${disease}` };
  }

  if (early) {
    if (dry) {
      return { level: "warn", result: "Early water stress", text: `${soil} Plants are still green but losing firmness. Raise moisture to ${range} before it progresses to severe wilting or leaf scorch.` };
    }
    if (recover === "no") {
      return { level: "warn", result: "Possible disease", text: `${soil} Drooping that doesn't recover with moist soil needs a closer look. ${disease}` };
    }
    return { level: "info", result: "Likely midday heat wilting", text: `${soil} Light drooping in the hottest hours is common. Check again early in the morning: firm plants at dawn need no action. Air temperature now is ${fmt("airTemp", R.readings.airTemp)} °C.` };
  }

  if (has("healthy")) {
    return { level: "good", result: "Healthy plant", text: `Good turgidity, green leaves and upright growth. ${soil}` };
  }
  return null;
}

const SIGN_NAMES = {
  healthy: "Healthy",
  droop: "Slight drooping",
  curl: "Leaf curling",
  wilt: "Severe wilting",
  scorch: "Leaf scorch",
  stunt: "Stunted"
};

function render() {
  const inspections = S.inspections;

  return `<div class="grid g-main">${camCard(false)}
  <div class="card"><div class="card-head"><h2>${ic("leaf", 18)} What a healthy Kinigi plant looks like</h2></div>
    <div class="list small">
      <div class="row"><div class="grow"><b>Stem</b>: upright, firm and green; branches support the canopy.</div></div>
      <div class="row"><div class="grow"><b>Leaves</b>: green, open and firm, not limp or rolled.</div></div>
      <div class="row"><div class="grow"><b>Canopy</b>: reasonably full and actively growing.</div></div>
      <div class="row"><div class="grow"><b>Tubers</b>: firm, normally shaped, no soft rot, shrivelling or cracking.</div></div>
  </div><div class="note" style="margin-top:10px">Healthy means good turgidity, green leaves and upright growth.</div></div></div>
  ${photoCard()}
  <div class="grid g-main"><div class="card"><div class="card-head"><h2>Field check</h2><div class="right tiny muted">Tick what you see on the plants</div></div>
    <form id="checkForm" class="grid" onsubmit="return false">
      <div class="small" style="font-weight:700;color:var(--good)">Healthy</div>
      ${sign("healthy", "Upright, firm, green", "Leaves open and firm, canopy growing")}
      <div class="small" style="font-weight:700;color:var(--warn);margin-top:4px">Early signs</div>
      ${sign("droop", "Slight drooping", "Still green, but leaves lose firmness and hang slightly, often in the heat of the day")}
      ${sign("curl", "Leaf curling or rolling", "Plant still green, no yellowing; the plant is cutting leaf area to save water")}
      <div class="small" style="font-weight:700;color:var(--crit);margin-top:4px">Advanced signs</div>
      ${sign("wilt", "Severe wilting", "Leaves and stems hang markedly downward")}
      ${sign("scorch", "Browning or leaf scorch", "Brown, dry leaf margins and leaves")}
      ${sign("stunt", "Stunted growth", "Reduced leaf expansion, slower overall growth")}
      <label class="f">Does the plant recover after watering or rain?
        <select class="inp" name="recover"><option value="untested">Not checked yet</option><option value="yes">Yes, it firms up</option><option value="no">No, it stays wilted</option></select></label>
      <label class="f">Notes <input class="inp" name="note" placeholder="Row, plant count, anything unusual"></label>
      <div><button class="btn primary" id="assessBtn" type="button">${ic("check", 16)} Assess plant</button></div>
    </form></div>
    <div class="grid" style="align-content:start"><div id="assessOut"><div class="card"><div class="card-head"><h2>Assessment</h2></div><p class="small muted" style="margin:0">Tick the signs you see and press Assess plant. The result combines your observations with the live soil-moisture reading, because wilting alone is not a diagnosis.</p><div id="soilNow" style="margin-top:12px">${soilNowHTML()}</div></div></div>
    <div class="card"><div class="card-head"><h2>Field assessment log</h2></div>${inspections.length ? `<div class="list">${inspections.slice(0, 8).map((i) => `<div class="row"><span class="pill ${i.level}">${esc(i.result)}</span><div class="grow small">${esc(i.signs || "No signs ticked")}${i.note ? "<br><span class='muted'>" + esc(i.note) + "</span>" : ""}</div><div class="tiny muted">${dt(i.t)}</div></div>`).join("")}</div>` : `<div class="small muted">No field assessments yet. Field-check entries are saved locally.</div>`}</div></div></div>`;
}

function assessPlant(el, ctx) {
  const form = document.getElementById("checkForm");
  if (!form) return;
  const fields = form.elements;
  const signs = [...form.querySelectorAll("input[name=sign]:checked")].map((input) => input.value);
  const result = assess(signs, fields.recover.value);
  if (!result) {
    toast("Tick at least one sign first");
    return;
  }

  S.inspections.unshift({
    t: Date.now(),
    level: result.level,
    result: result.result,
    signs: signs.map((s) => SIGN_NAMES[s]).join(", "),
    note: fields.note.value.trim()
  });

  if (result.level === "crit" || result.level === "warn") {
    pushEvent(result.level, "Field check: " + result.result, result.text.slice(0, 160), "insp" + Date.now());
  }
  save();
  ctx.render();

  const output = document.getElementById("assessOut");
  if (output) {
    output.innerHTML = `<div class="result ${result.level}"><h3>${esc(result.result)}</h3><p class="small" style="margin:0">${esc(result.text)}</p><p class="tiny muted" style="margin:10px 0 0">Don't diagnose from wilting alone. Check the whole plant: stem position, leaf firmness and leaf colour.</p></div>`;
  }
}

bootPage("health", { render, actions: { assessBtn: assessPlant } });
