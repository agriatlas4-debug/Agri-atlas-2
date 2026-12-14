/* ==========================================================================
   Crop clock helpers — day number and stage from the planting date.
   ========================================================================== */

import { stageForDay } from "./spec";
import type { Stage } from "./config";

/** 1-based crop day for an ISO planting date. 0 means no valid date. */
export function dayNow(planting: string): number {
  if (!planting) return 0;
  const planted = new Date(planting + "T00:00:00");
  if (Number.isNaN(planted.getTime())) return 0;
  return Math.floor((Date.now() - planted.getTime()) / 864e5) + 1;
}

export function stageNow(planting: string): Stage {
  return stageForDay(dayNow(planting));
}
