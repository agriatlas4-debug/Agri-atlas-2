/* ==========================================================================
   Live loop — read -> classify -> run rules -> persist -> refresh the view.
   ========================================================================== */

import { PARAMS } from "./config.js";
import { S, R, save, stageNow, pushEvent } from "./state.js";
import { classify, fmtRange } from "./spec.js";
import { runRules } from "./rules.js";
import { readSource } from "./api.js";
import { fmt } from "./ui.js";
import { refresh } from "./refresh.js";

const RANK = { none: 0, good: 0, warn: 1, crit: 2 };

/** Classify every channel and evaluate the actuator rules. */
export function evaluate() {
  const stage = stageNow().id;

  for (const p of PARAMS) {
    const result = classify(p.k, R.readings[p.k], stage, R.history[p.k]);
    R.live[p.k] = result;

    const previous = R.lastLevels[p.k] ?? "good";
    if (RANK[result.lvl] > RANK[previous]) {
      pushEvent(
        result.lvl,
        p.label + " " + (result.lvl === "crit" ? "critical" : "out of range"),
        "Current " + fmt(p.k, R.readings[p.k]) + " " + p.unit + " (optimal " + fmtRange(p.k, stage) + "). " + result.why + ".",
        p.k
      );
    }
    R.lastLevels[p.k] = result.lvl;
  }

  const { A, hits } = runRules(R.readings, stage, S.overrides);
  R.actions = S.settings.source === "http" && R.remoteActuators ? R.remoteActuators : A;
  R.hits = hits;
  for (const hit of hits) {
    if (!R.lastLevels[hit.id]) pushEvent(hit.level, hit.msg, "Automation rule " + hit.id + " fired.", hit.id);
  }
  ["R1", "R2", "R3", "R4", "R5", "R6", "R7"].forEach((id) => {
    R.lastLevels[id] = hits.some((h) => h.id === id);
  });

  for (const item of S.stock) {
    const low = item.qty < item.min;
    const key = "stock" + item.id;
    if (low && !R.lastLevels[key]) {
      pushEvent("warn", "Stock of " + item.name + " is low", "Current quantity: " + item.qty + " " + item.unit + " (minimum " + item.min + " " + item.unit + ").", key);
    }
    R.lastLevels[key] = low;
  }
}

/** Apply one sample to runtime state: history, rules and view refresh. */
export function ingest(readings, first = false, actuatorState = null) {
  if (!readings) return false;

  R.readings = readings;
  const now = Date.now();
  for (const p of PARAMS) {
    const history = R.history[p.k] || (R.history[p.k] = []);
    if (readings[p.k] == null) continue;
    const last = history[history.length - 1];
    if (!last || now - last.t >= 60000 || first) history.push({ t: now, v: readings[p.k] });
    else last.v = readings[p.k]; // 1-minute resolution
    const cutoff = now - 24 * 3600e3;
    while (history.length && history[0].t < cutoff) history.shift();
  }

  evaluate();
  if (actuatorState) R.actions = actuatorState;
  save();
  refresh(true);
  return true;
}

/** One sample. `first` forces a history point even inside the 1-min window. */
export async function tick(first = false) {
  if (R.wsOpen && !first) return false; // live WebSocket is already pushing

  const readings = await readSource();
  return ingest(readings, first);
}

let timer = null;

export function startTimer() {
  clearInterval(timer);
  timer = setInterval(() => {
    if (!R.wsOpen) tick(false);
  }, Math.max(1, +S.settings.interval || 3) * 1000);
}
