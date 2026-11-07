/* ==========================================================================
   Control engine — Kinigi air spec §2 plus soil override actions.

   Rules are evaluated independently, so simultaneous risks all get handled.
   `runRules` is pure: readings in, actuator decisions and rule hits out.
   ========================================================================== */

import { ACTUATORS } from "./config.js";
import { specFor } from "./spec.js";

export function runRules(readings, stage, overrides = {}) {
  const actions = {};
  ACTUATORS.forEach((a) => { actions[a.k] = { on: false, why: [] }; });

  const hits = [];
  const has = (key) => readings[key] != null && !isNaN(readings[key]);
  const on = (key, why) => {
    actions[key].on = true;
    actions[key].why.push(why);
  };
  const rule = (id, condition, level, message, apply) => {
    if (!condition) return;
    if (apply) apply();
    hits.push({ id, level, msg: message });
  };

  rule("R1", has("rh") && readings.rh > 85, "crit", "High late blight risk detected", () => {
    on("fans", "RH > 85%");
    on("dehum", "RH > 85%");
  });
  rule("R2", stage === 3 && has("airTemp") && readings.airTemp > 22, "crit", "High temperature suppressing tuber set", () => {
    on("shade", "Air > 22 °C in tuber initiation");
    on("mist", "Air > 22 °C in tuber initiation");
  });
  rule("R3", stage === 4 && has("rh") && readings.rh > 65, "warn", "Bulking: humidity above 65%, venting to harden skins", () => {
    on("fans", "RH > 65% during bulking");
  });
  rule("R4", stage === 3 && has("soilTemp") && readings.soilTemp > 21, "crit", "Root zone above 21 °C: tuber set failure risk", () => {
    on("rootcool", "Soil > 21 °C in tuber initiation");
    on("shade", "Soil > 21 °C in tuber initiation");
  });
  rule("R5", has("soilO2") && readings.soilO2 < 8, "crit", "Soil anoxia: irrigation halted, drainage engaged", () => {
    on("drain", "Soil O₂ < 8%");
  });
  rule("R6", has("ph") && readings.ph < 5.0, "crit", "Soil pH below 5.0 (aluminium toxicity)", () => {
    on("alkali", "pH < 5.0");
  });
  rule("R7", has("ph") && readings.ph > 6.8, "crit", "Soil pH above 6.8 (scab risk)", () => {
    on("acid", "pH > 6.8");
  });

  // derived: top up moisture to the stage's optimal floor unless the root zone is anoxic
  const moistSpec = specFor("moist", stage);
  if (moistSpec && has("moist") && readings.moist < moistSpec.g[0] && !(has("soilO2") && readings.soilO2 < 8)) {
    on("irrig", "Moisture below " + moistSpec.g[0] + "% FC");
  }
  if (has("soilO2") && readings.soilO2 < 8) {
    actions.irrig.on = false;
    actions.irrig.why = ["Halted: soil O₂ < 8%"];
  }

  // manual overrides win over automation
  for (const a of ACTUATORS) {
    const override = overrides[a.k];
    if (override === "on") {
      actions[a.k].on = true;
      actions[a.k].why = ["Manual override"];
    }
    if (override === "off") {
      actions[a.k].on = false;
      actions[a.k].why = ["Manual override: held off"];
    }
  }

  return { A: actions, hits };
}
