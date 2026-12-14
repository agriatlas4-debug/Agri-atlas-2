/* ==========================================================================
   Control engine — Kinigi air spec §2 plus soil override actions.

   Rules are evaluated independently, so simultaneous risks all get handled.
   `runRules` is pure: readings in, actuator decisions and rule hits out.
   The Pi's controller is authoritative; this drives the "rules firing now"
   display and the offline/no-live-frame fallback.
   ========================================================================== */

import type { ActuatorKey, ActuatorMode, ActuatorState, Actuators, Readings } from "@agri/contracts";

import { ACTUATORS } from "./config";
import { specFor } from "./spec";

export interface RuleHit {
  id: string;
  level: "info" | "warn" | "crit";
  msg: string;
}

export interface RuleResult {
  actions: Actuators;
  hits: RuleHit[];
}

export function emptyActuators(): Actuators {
  return {
    fans: { on: false, why: [], mode: "auto" },
    dehum: { on: false, why: [], mode: "auto" },
    shade: { on: false, why: [], mode: "auto" },
    mist: { on: false, why: [], mode: "auto" },
    irrig: { on: false, why: [], mode: "auto" },
    drain: { on: false, why: [], mode: "auto" },
    rootcool: { on: false, why: [], mode: "auto" },
    acid: { on: false, why: [], mode: "auto" },
    alkali: { on: false, why: [], mode: "auto" },
  };
}

export function runRules(
  readings: Readings,
  stage: number,
  overrides: Partial<Record<ActuatorKey, ActuatorMode>> = {},
): RuleResult {
  const actions = emptyActuators();
  const hits: RuleHit[] = [];

  const has = (key: keyof Readings) => {
    const value = readings[key];
    return value != null && !Number.isNaN(value);
  };
  const on = (key: ActuatorKey, why: string) => {
    const state = actions[key] as ActuatorState;
    state.on = true;
    state.why.push(why);
  };
  const rule = (id: string, condition: boolean, level: RuleHit["level"], message: string, apply?: () => void) => {
    if (!condition) return;
    if (apply) apply();
    hits.push({ id, level, msg: message });
  };

  rule("R1", has("rh") && (readings.rh ?? 0) > 85, "crit", "High late blight risk detected", () => {
    on("fans", "RH > 85%");
    on("dehum", "RH > 85%");
  });
  rule(
    "R2",
    stage === 3 && has("airTemp") && (readings.airTemp ?? 0) > 22,
    "crit",
    "High temperature suppressing tuber set",
    () => {
      on("shade", "Air > 22 °C in tuber initiation");
      on("mist", "Air > 22 °C in tuber initiation");
    },
  );
  rule(
    "R3",
    stage === 4 && has("rh") && (readings.rh ?? 0) > 65,
    "warn",
    "Bulking: humidity above 65%, venting to harden skins",
    () => {
      on("fans", "RH > 65% during bulking");
    },
  );
  rule(
    "R4",
    stage === 3 && has("soilTemp") && (readings.soilTemp ?? 0) > 21,
    "crit",
    "Root zone above 21 °C: tuber set failure risk",
    () => {
      on("rootcool", "Soil > 21 °C in tuber initiation");
      on("shade", "Soil > 21 °C in tuber initiation");
    },
  );
  rule("R5", has("soilO2") && (readings.soilO2 ?? 0) < 8, "crit", "Soil anoxia: irrigation halted, drainage engaged", () => {
    on("drain", "Soil O₂ < 8%");
  });
  rule("R6", has("ph") && (readings.ph ?? 0) < 5.0, "crit", "Soil pH below 5.0 (aluminium toxicity)", () => {
    on("alkali", "pH < 5.0");
  });
  rule("R7", has("ph") && (readings.ph ?? 0) > 6.8, "crit", "Soil pH above 6.8 (scab risk)", () => {
    on("acid", "pH > 6.8");
  });

  // derived: top up moisture to the stage's optimal floor unless the root zone is anoxic
  const moistSpec = specFor("moist", stage);
  const anoxic = has("soilO2") && (readings.soilO2 ?? 0) < 8;
  if (moistSpec && has("moist") && (readings.moist ?? 0) < moistSpec.g[0] && !anoxic) {
    on("irrig", "Moisture below " + moistSpec.g[0] + "% FC");
  }
  if (anoxic) {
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
    actions[a.k].mode = override ?? "auto";
  }

  return { actions, hits };
}
