/* ==========================================================================
   Rule engine mirror — evaluates the active crop's saved rule profile.

   The API is authoritative (it validates, stores and applies the same profile
   on every ingest). `runRules` is pure so the dashboard can mirror the saved
   profile for "Rules firing now" and the offline/no-live-frame fallback.
   ========================================================================== */

import {
  ACTUATOR_KEYS,
  RULE_CROPS,
  RULE_OPERATORS,
  RULE_SENSORS,
  RULE_STAGES,
  SENSOR_LIMITS,
  type ActuatorKey,
  type ActuatorMode,
  type ActuatorState,
  type Actuators,
  type Readings,
  type RuleConfig,
  type RuleCrop,
  type RuleLevel,
  type RuleOperator,
  type RuleSensor,
  type RuleStage,
  type RuleThresholdKey,
  type RulesOverview,
} from "@agri/contracts";

import { ACTUATORS } from "./config";

export interface RuleHit {
  id: string;
  level: RuleLevel;
  msg: string;
}

export interface RuleResult {
  actions: Actuators;
  hits: RuleHit[];
}

export interface RuleSensorMeta {
  label: string;
  /** Wording used in actuator reasons, matching the API's rules.py. */
  whyLabel: string;
  /** Unit shown in table conditions. */
  unit: string;
  /** Unit suffix used in actuator reasons. */
  whyUnit: string;
}

export const RULE_SENSOR_META: Record<RuleSensor, RuleSensorMeta> = {
  airTemp: { label: "Air temp", whyLabel: "air", unit: " °C", whyUnit: " °C" },
  rh: { label: "RH", whyLabel: "RH", unit: "%", whyUnit: "%" },
  soilTemp: { label: "Soil temp", whyLabel: "soil", unit: " °C", whyUnit: " °C" },
  moist: { label: "Soil moisture", whyLabel: "moisture", unit: "% FC", whyUnit: "% FC" },
  ph: { label: "Soil pH", whyLabel: "pH", unit: "", whyUnit: "" },
  soilO2: { label: "Soil O₂", whyLabel: "soil O₂", unit: "%", whyUnit: " %" },
};

export const RULE_OPERATOR_META: Record<RuleOperator, { label: string; symbol: string; verb: string }> = {
  gt: { label: "Greater than (>)" , symbol: ">", verb: "above" },
  gte: { label: "At least (≥)", symbol: "≥", verb: "at or above" },
  lt: { label: "Less than (<)", symbol: "<", verb: "below" },
  lte: { label: "At most (≤)", symbol: "≤", verb: "at or below" },
};

export const RULE_LEVEL_META: Record<RuleLevel, { label: string; tone: "info" | "warn" | "crit" }> = {
  info: { label: "Info", tone: "info" },
  warn: { label: "Warning", tone: "warn" },
  crit: { label: "Critical", tone: "crit" },
};

/** Sensors this deployment does not have fitted; those rules stay dormant. */
export const UNFITTED_RULE_SENSORS: ReadonlySet<RuleSensor> = new Set(["soilO2"]);

const BUILTIN_IDS = ["R1", "R2", "R3", "R4", "R5", "R6", "R7", "IRR"] as const;
const CUSTOM_ID_RE = /^R(?:[89]|[1-9][0-9]{1,2})$/;
const MAX_RULES = 40;
const MAX_ALERT_LEN = 160;

const ACTUATOR_LABEL = Object.fromEntries(ACTUATORS.map((actuator) => [actuator.k, actuator.label])) as Record<
  ActuatorKey,
  string
>;

const isRuleSensor = (value: unknown): value is RuleSensor =>
  typeof value === "string" && (RULE_SENSORS as readonly string[]).includes(value);
const isRuleOperator = (value: unknown): value is RuleOperator =>
  typeof value === "string" && (RULE_OPERATORS as readonly string[]).includes(value);
const isRuleStage = (value: unknown): value is RuleStage =>
  typeof value === "number" && (RULE_STAGES as readonly number[]).includes(value);
const isRuleLevel = (value: unknown): value is RuleLevel =>
  value === "info" || value === "warn" || value === "crit";
const isRuleCrop = (value: unknown): value is RuleCrop =>
  typeof value === "string" && (RULE_CROPS as readonly string[]).includes(value);

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function orderedStages(stages: readonly number[]): RuleStage[] {
  return RULE_STAGES.filter((stage) => stages.includes(stage));
}

function formatNumber(value: number): string {
  if (!Number.isFinite(value)) return "—";
  return Number(value.toPrecision(12)).toString();
}

function shortStageList(stages: readonly number[]): string {
  const ordered = orderedStages(stages);
  const ranges: string[] = [];
  let start: number | null = null;
  let previous: number | null = null;
  for (const stage of ordered) {
    if (start === null) {
      start = stage;
      previous = stage;
      continue;
    }
    if (previous !== null && stage === previous + 1) {
      previous = stage;
      continue;
    }
    ranges.push(start === previous ? `${start}` : `${start}–${previous}`);
    start = stage;
    previous = stage;
  }
  if (start !== null) ranges.push(start === previous ? `${start}` : `${start}–${previous}`);
  return ranges.join(", ");
}

export function ruleConditionText(rule: RuleConfig): string {
  const sensor = RULE_SENSOR_META[rule.sensor];
  const symbol = RULE_OPERATOR_META[rule.operator].symbol;
  const stages = orderedStages(rule.stages);
  if (!stages.length) return `${sensor.label} ${symbol} —`;

  const groups: Array<{ value: number; stages: RuleStage[] }> = [];
  for (const stage of stages) {
    const key = String(stage) as RuleThresholdKey;
    const value = rule.thresholds[key];
    if (typeof value !== "number" || !Number.isFinite(value)) continue;
    let group = groups.find((item) => item.value === value);
    if (!group) {
      group = { value, stages: [] };
      groups.push(group);
    }
    group.stages.push(stage);
  }
  if (!groups.length) return `${sensor.label} ${symbol} —`;
  if (groups.length === 1) {
    return `${sensor.label} ${symbol} ${formatNumber(groups[0]!.value)}${sensor.unit}`;
  }
  return groups
    .map(
      (group) =>
        `${sensor.label} ${symbol} ${formatNumber(group.value)}${sensor.unit} (${shortStageList(group.stages)})`,
    )
    .join(" · ");
}

export function ruleActionText(rule: RuleConfig): string {
  return rule.actuators.map((key) => ACTUATOR_LABEL[key] ?? key).join(", ");
}

export function ruleScopeText(rule: RuleConfig): string {
  const stages = orderedStages(rule.stages);
  if (stages.length === RULE_STAGES.length) return "All stages";
  if (!stages.length) return "No stages";
  return `${stages.length === 1 ? "Stage" : "Stages"} ${shortStageList(stages)}`;
}

export function isRuleUnfitted(sensor: RuleSensor): boolean {
  return UNFITTED_RULE_SENSORS.has(sensor);
}

export function nextCustomRuleId(rules: readonly RuleConfig[]): string {
  let highest = 7;
  for (const rule of rules) {
    if (rule.builtin || !CUSTOM_ID_RE.test(rule.id)) continue;
    const value = Number(rule.id.slice(1));
    if (Number.isInteger(value) && value > highest) highest = value;
  }
  return `R${highest + 1}`;
}

export function newRuleConfig(id: string): RuleConfig {
  return {
    id,
    builtin: false,
    enabled: true,
    sensor: "airTemp",
    operator: "gt",
    thresholds: { "1": 30, "2": 30, "3": 30, "4": 30 },
    stages: [1, 2, 3, 4],
    actuators: ["fans"],
    level: "warn",
    alert: "",
  };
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

function matches(operator: RuleOperator, value: number, threshold: number): boolean {
  if (operator === "gt") return value > threshold;
  if (operator === "gte") return value >= threshold;
  if (operator === "lt") return value < threshold;
  if (operator === "lte") return value <= threshold;
  return false;
}

export function runRules(
  readings: Readings,
  stage: number,
  overrides: Partial<Record<ActuatorKey, ActuatorMode>> = {},
  ruleConfigs: readonly RuleConfig[] = [],
): RuleResult {
  const actions = emptyActuators();
  const hits: RuleHit[] = [];
  const currentStage: RuleStage = isRuleStage(stage) ? stage : 1;

  const on = (key: ActuatorKey, why: string) => {
    const state = actions[key] as ActuatorState;
    state.on = true;
    state.why.push(why);
  };

  for (const rule of ruleConfigs) {
    if (!rule.enabled) continue;
    if (isRuleUnfitted(rule.sensor)) continue;
    if (!rule.stages.includes(currentStage)) continue;
    const threshold = rule.thresholds[String(currentStage) as RuleThresholdKey];
    if (typeof threshold !== "number" || !Number.isFinite(threshold)) continue;
    const raw = readings[rule.sensor];
    if (raw == null || typeof raw !== "number" || !Number.isFinite(raw)) continue;
    if (!matches(rule.operator, raw, threshold)) continue;

    const sensor = RULE_SENSOR_META[rule.sensor];
    const symbol = RULE_OPERATOR_META[rule.operator].symbol;
    const why = `${sensor.whyLabel} ${symbol} ${formatNumber(threshold)}${sensor.whyUnit} (${rule.id})`;
    for (const key of rule.actuators) {
      if ((ACTUATOR_KEYS as readonly string[]).includes(key)) on(key, why);
    }
    hits.push({
      id: rule.id,
      level: rule.level,
      msg: rule.alert.trim() || ruleConditionText(rule),
    });
  }

  // Manual overrides win over automation; modes always report the override.
  for (const actuator of ACTUATORS) {
    const mode = overrides[actuator.k] ?? "auto";
    if (mode !== "auto") {
      const state = actions[actuator.k];
      state.on = mode === "on";
      state.why = ["Manual override: " + mode];
    }
    actions[actuator.k].mode = mode;
  }

  // Acid and alkali must never run together.
  if (actions.acid.on && actions.alkali.on) {
    actions.acid = {
      on: false,
      why: ["Safety interlock: acid and alkali cannot run together"],
      mode: actions.acid.mode,
    };
  }

  return { actions, hits };
}

function normalizeRule(value: unknown): RuleConfig | null {
  const record = asRecord(value);
  if (!record) return null;
  if (typeof record.id !== "string") return null;
  const id = record.id.trim();
  if (!id || id.length > 8) return null;
  if (typeof record.builtin !== "boolean" || typeof record.enabled !== "boolean") return null;

  const isBuiltin = (BUILTIN_IDS as readonly string[]).includes(id);
  if (isBuiltin !== record.builtin) return null;
  if (!isBuiltin && !CUSTOM_ID_RE.test(id)) return null;

  if (!isRuleSensor(record.sensor) || !isRuleOperator(record.operator) || !isRuleLevel(record.level)) return null;

  const rawThresholds = asRecord(record.thresholds);
  if (!rawThresholds) return null;
  const thresholdKeys = Object.keys(rawThresholds);
  if (thresholdKeys.length !== RULE_STAGES.length || !RULE_STAGES.every((stage) => thresholdKeys.includes(String(stage)))) {
    return null;
  }
  const [low, high] = SENSOR_LIMITS[record.sensor];
  const thresholds = {} as Record<RuleThresholdKey, number>;
  for (const stage of RULE_STAGES) {
    const key = String(stage) as RuleThresholdKey;
    const raw = rawThresholds[key];
    if (typeof raw !== "number" || !Number.isFinite(raw) || raw < low || raw > high) return null;
    thresholds[key] = raw;
  }

  if (!Array.isArray(record.stages) || !record.stages.length) return null;
  const stages: RuleStage[] = [];
  for (const item of record.stages) {
    if (!isRuleStage(item) || stages.includes(item)) return null;
    stages.push(item);
  }
  stages.sort((a, b) => a - b);

  if (!Array.isArray(record.actuators) || !record.actuators.length) return null;
  const actuators: ActuatorKey[] = [];
  for (const item of record.actuators) {
    if (typeof item !== "string" || !(ACTUATOR_KEYS as readonly string[]).includes(item)) return null;
    const key = item as ActuatorKey;
    if (actuators.includes(key)) return null;
    actuators.push(key);
  }

  if (typeof record.alert !== "string") return null;
  const alert = record.alert.trim();
  if (alert.length > MAX_ALERT_LEN) return null;

  return {
    id,
    builtin: record.builtin,
    enabled: record.enabled,
    sensor: record.sensor,
    operator: record.operator,
    thresholds,
    stages,
    actuators,
    level: record.level,
    alert,
  };
}

/** Validate a `GET/PUT/POST /api/rules*` overview before it reaches the UI. */
export function normalizeRuleOverview(value: unknown): RulesOverview | null {
  const record = asRecord(value);
  if (!record || record.ok !== true) return null;
  if (!isRuleCrop(record.crop)) return null;

  if (!Array.isArray(record.crops) || !record.crops.length) return null;
  const crops: RuleCrop[] = [];
  for (const item of record.crops) {
    if (!isRuleCrop(item) || crops.includes(item)) return null;
    crops.push(item);
  }
  if (!crops.includes(record.crop)) return null;

  if (!Array.isArray(record.rules) || !record.rules.length || record.rules.length > MAX_RULES) return null;
  const rules: RuleConfig[] = [];
  const seen = new Set<string>();
  for (const item of record.rules) {
    const rule = normalizeRule(item);
    if (!rule || seen.has(rule.id)) return null;
    seen.add(rule.id);
    rules.push(rule);
  }
  if (!BUILTIN_IDS.every((id) => seen.has(id))) return null;

  if (typeof record.is_default !== "boolean") return null;
  if (record.updated_at !== null && typeof record.updated_at !== "string") return null;
  const updatedAt =
    typeof record.updated_at === "string" && record.updated_at.length <= 40 ? record.updated_at : null;

  return {
    ok: true,
    crop: record.crop,
    crops,
    rules,
    is_default: record.is_default,
    updated_at: updatedAt,
  };
}
