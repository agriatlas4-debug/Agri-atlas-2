/* ==========================================================================
   Formatting helpers — values, times and level labels.
   ========================================================================== */

import { param } from "./config";
import type { Level } from "./spec";

/** Format a sensor value using the channel's decimal precision. */
export function fmt(key: string, value: number | null | undefined): string {
  if (value == null || Number.isNaN(value)) return "—";
  return Number(value).toFixed(param(key).d);
}

export const tm = (t: number) =>
  new Date(t).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

export const dt = (t: number) =>
  new Date(t).toLocaleString([], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

export const LVL_TXT: Record<Level, string> = {
  good: "Optimal",
  warn: "Warning",
  crit: "Critical",
  none: "No range",
};
