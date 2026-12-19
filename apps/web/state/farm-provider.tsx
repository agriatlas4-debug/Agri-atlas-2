"use client";

/* ==========================================================================
   Farm provider — one place that owns live readings, the crop clock, the
   server-backed farm records and every mutation the dashboard can perform.

   Live data arrives over WebSocket (`/api/ws`), falling back to SSE
   (`GET /api/stream`) and then HTTP polling. All of them are fed by the API,
   which receives frames from the Pi on `POST /api/ingest` - the browser never
   talks to the Pi directly. `/api/health` reports which transports the API
   serves, so an SSE-only deployment never opens a doomed socket.
   ========================================================================== */

import {
  ACTUATOR_KEYS,
  API,
  SENSOR_LIMITS,
  type ActuatorKey,
  type ActuatorMode,
  type Actuators,
  type AlertEvent,
  type DeviceStatus,
  type FarmSettings,
  type ForecastResponse,
  type Inspection,
  type Level,
  type LiveFrame,
  type PlantHealthResponse,
  type Readings,
  type RuleConfig,
  type RuleCrop,
  type RulesOverview,
  type SensorChannel,
  type StockItem,
  type TeamUser,
  type VisionRecord,
  type VisionResponse,
} from "@agri/contracts";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import * as api from "@/lib/api";
import { ANALYTICS_MAX_HOURS } from "@/lib/analytics";
import { PARAMS } from "@/lib/config";
import { fmt } from "@/lib/format";
import { emptyActuators, normalizeRuleOverview, runRules, type RuleHit } from "@/lib/rules";
import { describeSensorFault } from "@/lib/sensor-faults";
import { classify, fmtRange, stageForDay, type Classification, type Level as SpecLevel, type Point } from "@/lib/spec";
import { dayNow } from "@/lib/time";
import { alertToast } from "@/lib/toast";
import { isoDateError } from "@/lib/validation";

const RANK: Record<string, number> = { none: 0, good: 0, warn: 1, crit: 2 };
const ALERT_LEVELS: Level[] = ["info", "good", "warn", "crit"];
const HISTORY_MAX_MS = ANALYTICS_MAX_HOURS * 3600e3;
const HISTORY_MIN_HOURS = 24;
const FAULT_TOAST_MS = 30 * 60_000;

const DEFAULT_SETTINGS: FarmSettings = {
  farm: "Kinigi greenhouse A",
  manager: "Isaac MUSHIMIYIMANA",
  planting: "",
  rootDepth: 22,
  interval: 3,
  theme: "auto",
};

export interface VisionState extends Partial<VisionResponse> {
  busy?: boolean;
  error?: string;
  source?: string;
  analyzedAt?: number;
}

type StatusMap = Record<string, Classification>;
type LevelMemory = Record<string, SpecLevel | boolean>;

export interface FarmContextValue {
  ready: boolean;
  /* records */
  settings: FarmSettings;
  stock: StockItem[];
  users: TeamUser[];
  alerts: AlertEvent[];
  inspections: Inspection[];
  /* live state */
  readings: Readings;
  live: StatusMap;
  history: Record<string, Point[]>;
  historyLoading: boolean;
  historyError: string | null;
  reloadHistory: () => void;
  actions: Actuators;
  hits: RuleHit[];
  rulesOverview: RulesOverview | null;
  day: number;
  stage: number;
  connected: boolean;
  source: { ok: boolean; msg: string };
  device: DeviceStatus | null;
  ai: ForecastResponse | null;
  plantHealth: PlantHealthResponse | null;
  vision: VisionState | null;
  latestVision: VisionRecord | null;
  photoBusy: boolean;
  chartKey: string;
  chartRange: number;
  /* preferences */
  setChartKey: (key: string) => void;
  setChartRange: (hours: number) => void;
  /* mutations */
  saveSettings: (patch: Partial<FarmSettings>) => Promise<FarmSettings>;
  addStock: (item: Pick<StockItem, "name" | "cat" | "qty" | "unit" | "min">) => Promise<void>;
  adjustStock: (id: number, delta: number) => Promise<void>;
  removeStock: (id: number) => Promise<void>;
  addUser: (user: Pick<TeamUser, "name" | "role" | "email">) => Promise<void>;
  toggleUser: (id: number, active: boolean) => Promise<void>;
  removeUser: (id: number) => Promise<void>;
  addInspection: (data: { level: Level; result: string; signs: string; note: string }) => Promise<void>;
  ackAlert: (id: number) => Promise<void>;
  ackAllAlerts: () => Promise<void>;
  clearAlerts: () => Promise<void>;
  setOverride: (actuator: ActuatorKey, mode: ActuatorMode) => Promise<void>;
  saveRules: (rules: RuleConfig[]) => Promise<RulesOverview>;
  switchRuleCrop: (crop: RuleCrop) => Promise<RulesOverview>;
  resetRules: () => Promise<RulesOverview>;
  classifyPhoto: (file: File) => Promise<void>;
  requestPhotoCheck: () => Promise<void>;
  resetFarm: () => Promise<void>;
  resetLive: () => void;
  readingsSample: () => string;
  levelLabel: (level: Level) => string;
}

const FarmContext = createContext<FarmContextValue | null>(null);

export function useFarm(): FarmContextValue {
  const value = useContext(FarmContext);
  if (!value) throw new Error("useFarm must be used inside <FarmProvider>");
  return value;
}

function normalizeReadings(json: Readings | undefined): Readings {
  const out: Readings = {};
  for (const p of PARAMS) {
    const raw = json?.[p.k];
    const value = typeof raw === "number" ? raw : raw == null ? Number.NaN : Number.parseFloat(String(raw));
    const [min, max] = SENSOR_LIMITS[p.k as SensorChannel] ?? [Number.NaN, Number.NaN];
    out[p.k] = Number.isFinite(value) && value >= min && value <= max ? value : null;
  }
  const ppm = json?.airPpm;
  const airPpm = ppm == null ? Number.NaN : Number(ppm);
  out.airPpm = Number.isFinite(airPpm) && airPpm >= 0 && airPpm <= 20000 ? airPpm : null;
  out.airAlert = typeof json?.airAlert === "string" ? json.airAlert.slice(0, 160) : null;
  out._meta = json?._meta;
  return out;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function finiteNumber(value: unknown, min?: number, max?: number): number | null {
  const number = typeof value === "number" ? value : typeof value === "string" && value.trim() !== "" ? Number(value) : Number.NaN;
  if (!Number.isFinite(number)) return null;
  if (min !== undefined && number < min) return null;
  if (max !== undefined && number > max) return null;
  return number;
}

function boundedText(value: unknown, max: number, fallback = ""): string {
  return typeof value === "string" ? value.trim().slice(0, max) || fallback : fallback;
}

function positiveId(value: unknown): number | null {
  const number = finiteNumber(value, 1);
  return number !== null && Number.isInteger(number) ? number : null;
}

function normalizeSettings(value: unknown): FarmSettings {
  const record = asRecord(value) ?? {};
  const planting = boundedText(record.planting, 10, DEFAULT_SETTINGS.planting);
  const rootDepth = finiteNumber(record.rootDepth, 0, 80);
  const interval = finiteNumber(record.interval, 1, 300);
  return {
    farm: boundedText(record.farm, 120, DEFAULT_SETTINGS.farm),
    manager: boundedText(record.manager, 120, DEFAULT_SETTINGS.manager),
    planting: isoDateError(planting, "Planting date") ? DEFAULT_SETTINGS.planting : planting,
    rootDepth: rootDepth ?? DEFAULT_SETTINGS.rootDepth,
    interval: interval !== null && Number.isInteger(interval) ? interval : DEFAULT_SETTINGS.interval,
    theme: record.theme === "light" || record.theme === "dark" ? record.theme : "auto",
  };
}

function normalizeStock(value: unknown): StockItem[] {
  if (!Array.isArray(value)) return [];
  const out: StockItem[] = [];
  for (const item of value) {
    const record = asRecord(item);
    const id = positiveId(record?.id);
    const name = boundedText(record?.name, 120);
    if (!record || id === null || !name) continue;
    out.push({
      id,
      name,
      cat: boundedText(record.cat, 60, "Other"),
      qty: finiteNumber(record.qty, 0) ?? 0,
      unit: boundedText(record.unit, 12, "unit"),
      min: finiteNumber(record.min, 0) ?? 0,
    });
  }
  return out;
}

const USER_ROLES = ["Admin", "Agronomist", "Field operator", "Viewer", "Guest"] as const;

function normalizeUsers(value: unknown): TeamUser[] {
  if (!Array.isArray(value)) return [];
  const out: TeamUser[] = [];
  for (const item of value) {
    const record = asRecord(item);
    const id = positiveId(record?.id);
    const name = boundedText(record?.name, 120);
    if (!record || id === null || !name) continue;
    out.push({
      id,
      name,
      email: boundedText(record.email, 190),
      role: (USER_ROLES as readonly string[]).includes(String(record.role)) ? String(record.role) : "Viewer",
      active: record.active === true || record.active === 1,
      has_account: record.has_account === true || record.has_account === 1,
    });
  }
  return out;
}

function normalizeAlerts(value: unknown): AlertEvent[] {
  if (!Array.isArray(value)) return [];
  const out: AlertEvent[] = [];
  for (const item of value) {
    const record = asRecord(item);
    const id = positiveId(record?.id);
    if (!record || id === null) continue;
    const title = boundedText(record.title, 160, "Alert");
    const key = boundedText(record.key, 80);
    // Low-stock (inventory) alerts are not shown on the farming dashboard.
    if (key.startsWith("stock") || (title.startsWith("Stock of ") && title.endsWith(" is low"))) continue;
    out.push({
      id,
      t: finiteNumber(record.t, 0) ?? 0,
      level: (ALERT_LEVELS as readonly string[]).includes(String(record.level)) ? (String(record.level) as Level) : "info",
      title,
      detail: boundedText(record.detail, 400),
      key,
      ack: record.ack === true || record.ack === 1,
    });
  }
  return out;
}

function normalizeInspections(value: unknown): Inspection[] {
  if (!Array.isArray(value)) return [];
  const out: Inspection[] = [];
  for (const item of value) {
    const record = asRecord(item);
    const id = positiveId(record?.id);
    const result = boundedText(record?.result, 160);
    if (!record || id === null || !result) continue;
    out.push({
      id,
      t: finiteNumber(record.t, 0) ?? 0,
      level: (ALERT_LEVELS as readonly string[]).includes(String(record.level)) ? (String(record.level) as Level) : "info",
      result,
      signs: boundedText(record.signs, 500),
      note: boundedText(record.note, 500),
    });
  }
  return out;
}

function normalizeDevice(value: unknown): DeviceStatus | null {
  const record = asRecord(value);
  if (!record) return null;
  return {
    name: boundedText(record.name, 64, "pi-unknown"),
    last_seen: typeof record.last_seen === "string" ? boundedText(record.last_seen, 32, "") || null : null,
    age_s: finiteNumber(record.age_s, 0),
    online: record.online === true,
    queued: Math.trunc(finiteNumber(record.queued, 0) ?? 0),
    stale_after_s: finiteNumber(record.stale_after_s, 0) ?? 900,
    rows: Math.trunc(finiteNumber(record.rows, 0) ?? 0),
  };
}

function normalizeActuators(value: unknown): Actuators | null {
  const record = asRecord(value);
  if (!record) return null;
  const out = {} as Actuators;
  for (const key of ACTUATOR_KEYS) {
    const state = asRecord(record[key]);
    out[key] = {
      on: state?.on === true,
      why: Array.isArray(state?.why) ? state.why.filter((v): v is string => typeof v === "string").map((v) => v.slice(0, 160)).slice(0, 12) : [],
      mode: state?.mode === "on" || state?.mode === "off" ? state.mode : "auto",
    };
  }
  return out;
}

function normalizeRuleResponse(raw: unknown): RulesOverview | null {
  const overview = normalizeRuleOverview(raw);
  if (!overview) return null;
  const record = asRecord(raw);
  const actuators = normalizeActuators(record?.actuators);
  return actuators ? { ...overview, actuators } : overview;
}

function normalizeProbs(value: unknown): Record<string, number> {
  const record = asRecord(value);
  if (!record) return {};
  const out: Record<string, number> = {};
  for (const [key, item] of Object.entries(record).slice(0, 32)) {
    const prob = finiteNumber(item, 0, 1);
    if (key.trim() && prob !== null) out[key.slice(0, 120)] = prob;
  }
  return out;
}

function normalizeVisionRecord(value: unknown): VisionRecord | null {
  const record = asRecord(value);
  if (!record) return null;
  return {
    id: positiveId(record.id) ?? undefined,
    t: boundedText(record.t, 32),
    label: boundedText(record.label, 120, "uncertain"),
    confidence: finiteNumber(record.confidence, 0, 1),
    advice: boundedText(record.advice, 2000),
    probs: normalizeProbs(record.probs),
    has_frame: record.has_frame === true,
  };
}

function normalizeCandidates(value: unknown): VisionResponse["top2"] {
  if (!Array.isArray(value)) return undefined;
  const out: Array<{ label: string; prob: number }> = [];
  for (const item of value.slice(0, 5)) {
    const record = asRecord(item);
    if (!record) continue;
    const label = boundedText(record.label, 120);
    const prob = finiteNumber(record.prob, 0, 1);
    if (label && prob != null) out.push({ label, prob });
  }
  return out.length ? out : undefined;
}

function normalizeQuality(value: unknown): VisionResponse["quality"] {
  const record = asRecord(value);
  if (!record) return undefined;
  const reasons = Array.isArray(record.reasons)
    ? record.reasons.map((reason) => boundedText(reason, 120)).filter((reason) => reason.length > 0).slice(0, 6)
    : [];
  return { ok: record.ok === true, reasons };
}

function normalizeVisionResponse(value: unknown): VisionResponse | null {
  const record = asRecord(value);
  if (!record) return null;
  const label = boundedText(record.label, 120);
  if (!label) return null;
  const reason = boundedText(record.uncertain_reason, 40);
  const method = boundedText(record.method, 12);
  return {
    label,
    top: boundedText(record.top, 120, label),
    confidence: finiteNumber(record.confidence, 0, 1) ?? 0,
    probs: normalizeProbs(record.probs),
    advice: boundedText(record.advice, 2000),
    top2: normalizeCandidates(record.top2),
    quality: normalizeQuality(record.quality),
    uncertain_reason:
      reason === "quality" || reason === "low_confidence" || reason === "close_call" ? reason : null,
    calibrated: record.calibrated === true,
    method: method === "tta" || method === "single" ? method : undefined,
  };
}

function sourceMessage(readings: Readings): { ok: boolean; msg: string } {
  const meta = readings._meta;
  const who = meta?.device ? String(meta.device) : "Greenhouse board";
  if (!meta) return { ok: true, msg: who + " connected" };
  if (meta.stale) {
    return {
      ok: false,
      msg: meta.last_seen ? `${who} offline · last frame ${meta.last_seen}` : "Waiting for the first frame from the board",
    };
  }
  const missing = Array.isArray(meta.missing_channels) ? meta.missing_channels : [];
  const invalid = Array.isArray(meta.invalid_channels) ? meta.invalid_channels : [];
  const absent = Array.isArray(meta.not_measured_channels) ? meta.not_measured_channels : [];
  const noData = [...new Set([...missing, ...invalid])];
  const brief = noData.length > 6 ? noData.slice(0, 6).join(", ") + ` +${noData.length - 6}` : noData.join(", ");
  const suffix =
    (noData.length ? " · no data: " + brief : "") + (absent.length ? ` · no sensor: ${absent.length} channels` : "");
  return { ok: true, msg: suffix ? who + " connected" + suffix : who + " connected" };
}

function errorMessage(error: unknown): string {
  if (error instanceof api.ApiError) return error.message;
  if (error instanceof TypeError) return "Can't reach the farm server";
  return error instanceof Error ? error.message : String(error);
}

/** Parse a stored `YYYY-MM-DD HH:MM:SS` timestamp in the device's wall clock. */
function parseHistoryTs(value: unknown): number | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (!/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(text)) return null;
  const ms = new Date(text.replace(" ", "T")).getTime();
  if (!Number.isFinite(ms)) return null;
  const now = Date.now();
  // Reject clock-garbage rows (far future or older than the 30-day API cap).
  if (ms < now - 400 * 24 * 3600e3 || ms > now + 24 * 3600e3) return null;
  return ms;
}

/** Validate `/api/history` rows into per-channel point lists. */
function normalizeHistory(payload: unknown): Record<string, Point[]> | null {
  const record = asRecord(payload);
  if (!record || record.ok !== true || !Array.isArray(record.rows)) return null;
  const lists: Record<string, Point[]> = {};
  for (const p of PARAMS) lists[p.k] = [];
  for (const raw of record.rows.slice(0, 20000)) {
    const row = asRecord(raw);
    if (!row) continue;
    const t = parseHistoryTs(row.ts);
    if (t == null) continue;
    for (const p of PARAMS) {
      const value = row[p.k];
      if (typeof value !== "number" || !Number.isFinite(value)) continue;
      const limits = SENSOR_LIMITS[p.k as SensorChannel];
      if (!limits || value < limits[0] || value > limits[1]) continue;
      lists[p.k]!.push({ t, v: value });
    }
  }
  for (const p of PARAMS) lists[p.k]!.sort((a, b) => a.t - b.t);
  return lists;
}



export function FarmProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [settings, setSettings] = useState<FarmSettings>(DEFAULT_SETTINGS);
  const [stock, setStock] = useState<StockItem[]>([]);
  const [users, setUsers] = useState<TeamUser[]>([]);
  const [alerts, setAlerts] = useState<AlertEvent[]>([]);
  const [inspections, setInspections] = useState<Inspection[]>([]);

  const [readings, setReadings] = useState<Readings>({});
  const [live, setLive] = useState<StatusMap>({});
  const [history, setHistory] = useState<Record<string, Point[]>>({});
  const [historyLoading, setHistoryLoading] = useState(true);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [actions, setActions] = useState<Actuators>(emptyActuators);
  const [hits, setHits] = useState<RuleHit[]>([]);
  const [rulesOverview, setRulesOverview] = useState<RulesOverview | null>(null);
  const [day, setDay] = useState(0);
  const [stage, setStage] = useState(0);
  const [connected, setConnected] = useState(false);
  const [source, setSource] = useState({ ok: true, msg: "Connecting…" });
  const [device, setDevice] = useState<DeviceStatus | null>(null);
  const [latestVision, setLatestVision] = useState<VisionRecord | null>(null);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [ai, setAi] = useState<ForecastResponse | null>(null);
  const [plantHealth, setPlantHealth] = useState<PlantHealthResponse | null>(null);
  const [vision, setVision] = useState<VisionState | null>(null);
  const [chartKey, setChartKey] = useState("airTemp");
  const [chartRange, setChartRange] = useState(24);

  const settingsRef = useRef(settings);
  const connectedRef = useRef(connected);
  const latestRef = useRef<VisionRecord | null>(latestVision);
  const historyRef = useRef<Record<string, Point[]>>({});
  const modesRef = useRef<Partial<Record<ActuatorKey, ActuatorMode>>>({});
  const lastLevelsRef = useRef<LevelMemory>({});
  const rulesRef = useRef<RuleConfig[]>([]);
  const readingsRef = useRef<Readings>({});
  const stageRef = useRef(0);
  const chartRangeRef = useRef(chartRange);
  const loadedHistoryRangeRef = useRef(0);
  const historyRequestRef = useRef(0);
  const faultToastRef = useRef<Record<string, number>>({});

  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);

  useEffect(() => {
    chartRangeRef.current = chartRange;
  }, [chartRange]);

  useEffect(() => {
    connectedRef.current = connected;
  }, [connected]);

  useEffect(() => {
    latestRef.current = latestVision;
  }, [latestVision]);

  useEffect(() => {
    const modes: Partial<Record<ActuatorKey, ActuatorMode>> = {};
    for (const [key, state] of Object.entries(actions)) {
      if (state && ["auto", "on", "off"].includes(state.mode ?? "auto")) {
        modes[key as ActuatorKey] = (state.mode ?? "auto") as ActuatorMode;
      }
    }
    modesRef.current = modes;
  }, [actions]);

  useEffect(() => {
    if (settings.theme === "auto") document.documentElement.removeAttribute("data-theme");
    else document.documentElement.dataset.theme = settings.theme;
  }, [settings.theme]);

  /* -------------------------------------------------------------- alert log */

  const pushAlert = useCallback(async (level: Level, title: string, detail: string, key: string) => {
    if (!ALERT_LEVELS.includes(level)) return;
    try {
      const result = await api.postAlert({ level, title, detail, key });
      const created = normalizeAlerts([result.alert])[0];
      if (created && !result.deduped) {
        setAlerts((prev) => [created, ...prev].slice(0, 200));
      }
    } catch {
      /* the dashboard keeps working when the log is unavailable */
    }
  }, []);

  /* ------------------------------------------------------------------ rules */

  const applyRuleOverview = useCallback((overview: RulesOverview) => {
    setRulesOverview(overview);
    rulesRef.current = overview.rules;
    const nextActions = normalizeActuators(overview.actuators);
    if (nextActions) {
      setActions(nextActions);
      const modes: Partial<Record<ActuatorKey, ActuatorMode>> = {};
      for (const key of ACTUATOR_KEYS) modes[key] = nextActions[key].mode ?? "auto";
      modesRef.current = modes;
    }
    const currentStage =
      stageRef.current > 0 ? stageRef.current : stageForDay(dayNow(settingsRef.current.planting)).id;
    const evaluation = runRules(readingsRef.current, currentStage, modesRef.current, overview.rules);
    setHits(evaluation.hits);
  }, []);

  /* -------------------------------------------------------- persisted history */

  const mergePersistedHistory = useCallback((lists: Record<string, Point[]>) => {
    const cutoff = Date.now() - HISTORY_MAX_MS;
    for (const p of PARAMS) {
      const persisted = lists[p.k] ?? [];
      const existing = historyRef.current[p.k] ?? [];
      const newest = persisted.length ? (persisted[persisted.length - 1]?.t ?? Number.NEGATIVE_INFINITY) : Number.NEGATIVE_INFINITY;
      const merged: Point[] = [];
      for (const pt of persisted) {
        if (pt.t < cutoff) continue;
        const last = merged[merged.length - 1];
        if (last && Math.abs(pt.t - last.t) < 1000) merged[merged.length - 1] = pt;
        else merged.push(pt);
      }
      // Keep live points newer than the persisted tail (1-minute resolution
      // around "now"); older live points are already represented by the log.
      for (const pt of existing) {
        if (pt.t <= newest || pt.t < cutoff) continue;
        const last = merged[merged.length - 1];
        if (last && Math.abs(pt.t - last.t) < 60_000) merged[merged.length - 1] = pt;
        else merged.push(pt);
      }
      merged.sort((a, b) => a.t - b.t);
      historyRef.current[p.k] = merged;
    }
  }, []);

  const loadHistory = useCallback(
    async (hours: number, force = false) => {
      const wanted = Math.max(1, Math.min(24 * 30, Math.round(hours)));
      if (!force && wanted <= loadedHistoryRangeRef.current) return;
      const requestId = historyRequestRef.current + 1;
      historyRequestRef.current = requestId;
      setHistoryLoading(true);
      setHistoryError(null);
      try {
        const payload = await api.fetchHistory(wanted);
        if (historyRequestRef.current !== requestId) return;
        const lists = normalizeHistory(payload);
        if (!lists) throw new Error("Invalid history response");
        mergePersistedHistory(lists);
        loadedHistoryRangeRef.current = Math.max(loadedHistoryRangeRef.current, wanted);
        setHistory({ ...historyRef.current });
      } catch (error) {
        if (historyRequestRef.current !== requestId) return;
        setHistoryError(errorMessage(error));
      } finally {
        if (historyRequestRef.current === requestId) setHistoryLoading(false);
      }
    },
    [mergePersistedHistory],
  );

  useEffect(() => {
    void loadHistory(Math.max(chartRange, HISTORY_MIN_HOURS));
  }, [chartRange, loadHistory]);

  useEffect(() => {
    // The API stores a sample every 5 minutes; refresh 24 h+ windows on the
    // same cadence so gaps in the live stream do not freeze long ranges.
    const timer = window.setInterval(() => {
      void loadHistory(Math.max(chartRangeRef.current, HISTORY_MIN_HOURS, loadedHistoryRangeRef.current), true);
    }, 5 * 60 * 1000);
    return () => window.clearInterval(timer);
  }, [loadHistory]);

  const reloadHistory = useCallback(() => {
    void loadHistory(Math.max(chartRangeRef.current, HISTORY_MIN_HOURS, loadedHistoryRangeRef.current), true);
  }, [loadHistory]);

  /* ----------------------------------------------------------------- ingest */

  const ingest = useCallback(
    (frame: LiveFrame, first = false) => {
      const normalized = normalizeReadings(frame.readings);
      readingsRef.current = normalized;
      const now = Date.now();
      const cutoff = now - HISTORY_MAX_MS;
      const nextHistory: Record<string, Point[]> = { ...historyRef.current };
      for (const p of PARAMS) {
        const value = normalized[p.k];
        if (value == null) continue;
        const points = (historyRef.current[p.k] ?? []).slice();
        const last = points[points.length - 1];
        if (!last || now - last.t >= 60000 || first) points.push({ t: now, v: value });
        else points[points.length - 1] = { ...last, v: value }; // 1-minute resolution
        nextHistory[p.k] = points.filter((point) => point.t >= cutoff);
      }
      historyRef.current = nextHistory;

      const stageId =
        frame.stage && frame.stage > 0 ? frame.stage : stageForDay(dayNow(settingsRef.current.planting)).id;
      stageRef.current = stageId;

      const status: StatusMap = {};
      for (const p of PARAMS) {
        const result = classify(p.k, normalized[p.k], stageId, historyRef.current[p.k]);
        status[p.k] = result;
        const previous = lastLevelsRef.current[p.k];
        const previousRank = typeof previous === "string" ? (RANK[previous] ?? 0) : 0;
        if (result.lvl !== "none" && (RANK[result.lvl] ?? 0) > previousRank) {
          void pushAlert(
            result.lvl,
            p.label + " " + (result.lvl === "crit" ? "critical" : "out of range"),
            "Current " +
              fmt(p.k, normalized[p.k]) +
              " " +
              p.unit +
              " (optimal " +
              fmtRange(p.k, stageId) +
              "). " +
              result.why +
              ".",
            p.k,
          );
        }
        lastLevelsRef.current[p.k] = result.lvl;
      }

      const evaluation = runRules(normalized, stageId, modesRef.current, rulesRef.current);
      for (const hit of evaluation.hits) {
        if (!lastLevelsRef.current[hit.id]) {
          void pushAlert(hit.level, hit.msg, "Automation rule " + hit.id + " fired.", hit.id);
        }
      }
      for (const rule of rulesRef.current) {
        lastLevelsRef.current[rule.id] = evaluation.hits.some((hit) => hit.id === rule.id);
      }

      const currentDay = frame.day && frame.day > 0 ? frame.day : dayNow(settingsRef.current.planting);
      setReadings(normalized);
      setLive(status);
      setHistory({ ...historyRef.current });
      setActions(normalizeActuators(frame.actuators) ?? evaluation.actions);
      setHits(evaluation.hits);
      setDay(currentDay);
      setStage(stageId);
      setSource(sourceMessage(normalized));
      const device = normalizeDevice(frame.device);
      if (device) setDevice(device);
    },
    [pushAlert],
  );

  /* -------------------------------------------------------------- live feed */

  useEffect(() => {
    let ws: WebSocket | null = null;
    let es: EventSource | null = null;
    let reconnectTimer: number | undefined;
    let stopped = false;
    let wsFailures = 0;
    const MAX_WS_FAILURES = 3;

    const handleFrame = (data: string) => {
      try {
        const frame = JSON.parse(data) as LiveFrame;
        if (
          frame?.type === "readings" &&
          frame.readings &&
          typeof frame.readings === "object" &&
          Number.isFinite(frame.day)
        ) {
          ingest(frame);
        }
      } catch {
        /* ignore malformed frames */
      }
    };

    const startSse = () => {
      if (stopped || es) return;
      try {
        es = new EventSource(api.apiUrl(API.stream), { withCredentials: true });
      } catch {
        setSource({ ok: false, msg: "Live feed unavailable (bad endpoint URL)" });
        return;
      }
      es.addEventListener("readings", ((event: MessageEvent<string>) => handleFrame(event.data)) as EventListener);
      es.onopen = () => {
        setConnected(true);
      };
      es.onerror = () => {
        setConnected(false);
        setSource({ ok: false, msg: "Live feed disconnected — retrying (HTTP fallback active)" });
      };
    };

    const connectWs = () => {
      if (stopped) return;
      let url: string;
      try {
        url = api.wsUrl(API.ws);
      } catch {
        startSse();
        return;
      }

      const socket = new WebSocket(url);
      ws = socket;

      socket.onopen = () => {
        wsFailures = 0;
        setConnected(true);
      };
      socket.onmessage = (event) => {
        if (typeof event.data === "string") handleFrame(event.data);
      };
      socket.onerror = () => {
        // onclose will follow and handle reconnect/fallback.
      };
      socket.onclose = () => {
        if (ws === socket) ws = null;
        if (stopped) return;
        setConnected(false);
        wsFailures += 1;
        if (wsFailures >= MAX_WS_FAILURES) {
          setSource({ ok: false, msg: "WebSocket unavailable — falling back to live stream" });
          startSse();
          return;
        }
        setSource({ ok: false, msg: "Live feed disconnected — reconnecting" });
        reconnectTimer = window.setTimeout(connectWs, 2000);
      };
    };

    // Ask the API which transports it serves before opening a socket. With
    // AGRI_WS unset the route is absent, and three doomed handshakes would
    // stall the live feed before SSE starts.
    const start = async () => {
      const live = await api
        .fetchHealth()
        .then((health) => health.live)
        .catch(() => undefined);
      if (stopped) return;
      if (live && live.websocket === false) {
        startSse();
        return;
      }
      connectWs();
    };
    void start();

    return () => {
      stopped = true;
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      if (ws) {
        ws.onclose = null;
        ws.close();
      }
      if (es) es.close();
    };
  }, [ingest]);

  /* ---------------------------------------------------------- HTTP fallback */

  const poll = useCallback(async () => {
    const currentSettings = settingsRef.current;
    try {
      const [nextReadings, nextActuators, nextDevice] = await Promise.all([
        api.fetchReadings(),
        api.fetchActuators().catch(() => null),
        api.fetchDevice().catch(() => null),
      ]);
      const normalizedDevice = normalizeDevice(nextDevice);
      if (normalizedDevice) setDevice(normalizedDevice);
      const currentDay = dayNow(currentSettings.planting);
      ingest({
        type: "readings",
        ts: new Date().toISOString(),
        day: currentDay,
        stage: stageForDay(currentDay).id,
        readings: nextReadings,
        actuators: nextActuators ?? emptyActuators(),
      });
    } catch {
      setSource({ ok: false, msg: "Can't reach the farm server" });
    }
  }, [ingest]);

  useEffect(() => {
    const seconds = Math.max(1, Math.min(300, settings.interval || 3));
    const timer = setInterval(() => {
      if (!connectedRef.current) void poll();
    }, seconds * 1000);
    return () => clearInterval(timer);
  }, [settings.interval, poll]);

  /* ------------------------------------------------------------- first load */

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const [nextSettings, nextStock, nextUsers, nextAlerts, nextInspections, nextRules] =
        await Promise.allSettled([
          api.fetchSettings(),
          api.fetchStock(),
          api.fetchUsers(),
          api.fetchAlerts(),
          api.fetchInspections(),
          api.fetchRules(),
        ]);
      if (cancelled) return;
      if (nextSettings.status === "fulfilled") setSettings(normalizeSettings(nextSettings.value));
      if (nextStock.status === "fulfilled") setStock(normalizeStock(nextStock.value));
      if (nextUsers.status === "fulfilled") setUsers(normalizeUsers(nextUsers.value));
      if (nextAlerts.status === "fulfilled") setAlerts(normalizeAlerts(nextAlerts.value));
      if (nextInspections.status === "fulfilled") setInspections(normalizeInspections(nextInspections.value));
      if (nextRules.status === "fulfilled") {
        const overview = normalizeRuleResponse(nextRules.value);
        if (overview) applyRuleOverview(overview);
      }
      setReady(true);
      if (nextSettings.status === "rejected") {
        setSource({ ok: false, msg: "Can't reach the farm server" });
      }
      void poll();
    })();
    return () => {
      cancelled = true;
    };
  }, [poll, applyRuleOverview]);

  /* ----------------------------------------------------------- refresh polls */

  useEffect(() => {
    const refreshAlerts = () => {
      void api
        .fetchAlerts()
        .then((incoming) =>
          setAlerts((prev) => {
            const normalized = normalizeAlerts(incoming);
            const seen = new Set(normalized.map((a) => a.id));
            return [...normalized, ...prev.filter((a) => !seen.has(a.id))].sort((a, b) => b.t - a.t).slice(0, 200);
          }),
        )
        .catch(() => undefined);
    };
    const timer = setInterval(refreshAlerts, 30000);
    return () => clearInterval(timer);
  }, []);

  /* ------------------------------------------------------- Pi photo results */

  useEffect(() => {
    const loadVision = () => {
      void api
        .fetchLatestVision()
        .then((incoming) => {
          const normalized = normalizeVisionRecord(incoming);
          if (normalized) setLatestVision(normalized);
        })
        .catch(() => undefined);
    };
    loadVision();
    const timer = setInterval(loadVision, 30000);
    return () => clearInterval(timer);
  }, []);

  /* ---------------------------------------------------------------- forecast */

  const loadAI = useCallback(async () => {
    try {
      const result = await api.fetchForecast();
      setAi(result);
      if (result.ok) {
        for (const warning of result.warnings ?? []) {
          void pushAlert(
            warning.level,
            "AI forecast: " + warning.action,
            warning.message,
            "ai:" + warning.message.slice(0, 40),
          );
        }
        const now = Date.now();
        const activeFaults = new Set<string>();
        for (const fault of result.sensor_faults ?? []) {
          const copy = describeSensorFault(fault);
          void pushAlert("warn", copy.title, copy.detail, "fault:" + fault.sensor);
          // Show a bottom toast the first time a fault is seen in this session,
          // and again after 30 minutes if it is still active.
          const key = String(fault.sensor ?? "unknown");
          activeFaults.add(key);
          if (now - (faultToastRef.current[key] ?? 0) >= FAULT_TOAST_MS) {
            faultToastRef.current[key] = now;
            alertToast({ level: "warn", title: copy.title, detail: copy.detail });
          }
        }
        for (const key of Object.keys(faultToastRef.current)) {
          if (!activeFaults.has(key)) delete faultToastRef.current[key];
        }
      }
    } catch {
      setAi({ ok: false, error: "Can't reach the AI service" });
    }
  }, [pushAlert]);

  useEffect(() => {
    void loadAI();
    const timer = setInterval(loadAI, 60000);
    return () => clearInterval(timer);
  }, [loadAI]);

  /* ------------------------------------------------------------ plant health */

  const loadPlantHealth = useCallback(async () => {
    try {
      setPlantHealth(await api.fetchPlantHealth());
    } catch {
      setPlantHealth(null);
    }
  }, []);

  useEffect(() => {
    void loadPlantHealth();
    const timer = setInterval(loadPlantHealth, 60000);
    return () => clearInterval(timer);
  }, [loadPlantHealth]);

  /* --------------------------------------------------------------- mutations */

  const saveSettings = useCallback(async (patch: Partial<FarmSettings>) => {
    const next = normalizeSettings(await api.putSettings(patch));
    setSettings(next);
    if (patch.planting) {
      historyRef.current = {};
      lastLevelsRef.current = {};
      loadedHistoryRangeRef.current = 0;
      setHistory({});
      void loadHistory(Math.max(chartRangeRef.current, HISTORY_MIN_HOURS), true);
    }
    return next;
  }, [loadHistory]);

  const addStock = useCallback(async (item: Pick<StockItem, "name" | "cat" | "qty" | "unit" | "min">) => {
    const created = normalizeStock([await api.postStock(item)])[0];
    if (created) setStock((prev) => [...prev, created]);
  }, []);

  const adjustStock = useCallback(async (id: number, delta: number) => {
    const updated = normalizeStock([await api.patchStock(id, { delta })])[0];
    if (updated) setStock((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
  }, []);

  const removeStock = useCallback(async (id: number) => {
    await api.deleteStock(id);
    setStock((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const addUser = useCallback(async (user: Pick<TeamUser, "name" | "role" | "email">) => {
    const created = normalizeUsers([await api.postUser(user)])[0];
    if (created) setUsers((prev) => [...prev, created]);
  }, []);

  const toggleUser = useCallback(async (id: number, active: boolean) => {
    const updated = normalizeUsers([await api.patchUser(id, { active })])[0];
    if (updated) setUsers((prev) => prev.map((user) => (user.id === updated.id ? updated : user)));
  }, []);

  const removeUser = useCallback(async (id: number) => {
    await api.deleteUser(id);
    setUsers((prev) => prev.filter((user) => user.id !== id));
  }, []);

  const addInspection = useCallback(
    async (data: { level: Level; result: string; signs: string; note: string }) => {
      const created = normalizeInspections([await api.postInspection(data)])[0];
      if (!created) return;
      setInspections((prev) => [created, ...prev].slice(0, 100));
      if (data.level === "crit" || data.level === "warn") {
        void pushAlert(data.level, "Field check: " + data.result, data.note.slice(0, 160), "insp" + created.id);
      }
    },
    [pushAlert],
  );

  const ackAlert = useCallback(async (id: number) => {
    const updated = normalizeAlerts([await api.ackAlert(id)])[0];
    if (updated) setAlerts((prev) => prev.map((alert) => (alert.id === updated.id ? updated : alert)));
  }, []);

  const ackAllAlerts = useCallback(async () => {
    await api.ackAllAlerts();
    setAlerts((prev) => prev.map((alert) => ({ ...alert, ack: true })));
  }, []);

  const clearAlerts = useCallback(async () => {
    await api.clearAlerts();
    setAlerts([]);
  }, []);

  const setOverride = useCallback(async (actuator: ActuatorKey, mode: ActuatorMode) => {
    const next = normalizeActuators(await api.setActuatorMode(actuator, mode));
    if (next) setActions(next);
  }, []);

  const saveRules = useCallback(
    async (rules: RuleConfig[]) => {
      const overview = normalizeRuleResponse(await api.putRules(rules));
      if (!overview) throw new Error("Invalid rule profile response");
      applyRuleOverview(overview);
      return overview;
    },
    [applyRuleOverview],
  );

  const switchRuleCrop = useCallback(
    async (crop: RuleCrop) => {
      const overview = normalizeRuleResponse(await api.postRuleCrop(crop));
      if (!overview) throw new Error("Invalid rule profile response");
      applyRuleOverview(overview);
      return overview;
    },
    [applyRuleOverview],
  );

  const resetRules = useCallback(async () => {
    const overview = normalizeRuleResponse(await api.resetRuleProfile());
    if (!overview) throw new Error("Invalid rule profile response");
    applyRuleOverview(overview);
    return overview;
  }, [applyRuleOverview]);

  const classifyPhoto = useCallback(
    async (file: File) => {
      setVision({ busy: true });
      try {
        const result = normalizeVisionResponse(await api.classifyPhoto(file));
        if (!result) throw new Error("Invalid classifier response");
        setVision({ ...result, source: "Uploaded photo", analyzedAt: Date.now() });
        void loadPlantHealth();
      } catch (error) {
        setVision({ error: errorMessage(error) });
      }
    },
    [loadPlantHealth],
  );

  const requestPhotoCheck = useCallback(async () => {
    setPhotoBusy(true);
    const before = latestRef.current?.t;
    try {
      await api.requestPhotoCheck();
      // The Pi answers on its next ingest; poll briefly so the result appears
      // without the operator refreshing the page.
      for (let attempt = 0; attempt < 30; attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, 1000));
        const next = normalizeVisionRecord(await api.fetchLatestVision().catch(() => null));
        if (next && next.t !== before) {
          setLatestVision(next);
          void loadPlantHealth();
          break;
        }
      }
    } catch (error) {
      setVision({ error: errorMessage(error) });
    } finally {
      setPhotoBusy(false);
    }
  }, [loadPlantHealth]);

  const resetFarm = useCallback(async () => {
    await api.resetFarm();
    const [nextSettings, nextStock, nextUsers, nextAlerts, nextInspections, nextRules] = await Promise.all([
      api.fetchSettings(),
      api.fetchStock(),
      api.fetchUsers(),
      api.fetchAlerts(),
      api.fetchInspections(),
      api.fetchRules(),
    ]);
    setSettings(normalizeSettings(nextSettings));
    setStock(normalizeStock(nextStock));
    setUsers(normalizeUsers(nextUsers));
    setAlerts(normalizeAlerts(nextAlerts));
    setInspections(normalizeInspections(nextInspections));
    const overview = normalizeRuleResponse(nextRules);
    if (overview) applyRuleOverview(overview);
    historyRef.current = {};
    loadedHistoryRangeRef.current = 0;
    setHistory({});
    void loadHistory(Math.max(chartRangeRef.current, HISTORY_MIN_HOURS), true);
  }, [applyRuleOverview, loadHistory]);

  const resetLive = useCallback(() => {
    historyRef.current = {};
    lastLevelsRef.current = {};
    loadedHistoryRangeRef.current = 0;
    setHistory({});
    void loadHistory(Math.max(chartRangeRef.current, HISTORY_MIN_HOURS), true);
  }, [loadHistory]);

  const readingsSample = useCallback(() => {
    const sample = Object.fromEntries(
      PARAMS.map((p) => {
        const value = readings[p.k];
        return [p.k, value == null || Number.isNaN(value) ? 0 : Number(fmt(p.k, value))];
      }),
    );
    return JSON.stringify(sample, null, 2);
  }, [readings]);

  const levelLabel = useCallback(
    (level: Level) => (level === "good" ? "Optimal" : level === "warn" ? "Warning" : level === "crit" ? "Critical" : "Info"),
    [],
  );

  const value = useMemo<FarmContextValue>(
    () => ({
      ready,
      settings,
      stock,
      users,
      alerts,
      inspections,
      readings,
      live,
      history,
      historyLoading,
      historyError,
      reloadHistory,
      actions,
      hits,
      rulesOverview,
      day,
      stage,
      connected,
      source,
      device,
      ai,
      plantHealth,
      vision,
      latestVision,
      photoBusy,
      chartKey,
      chartRange,
      setChartKey,
      setChartRange,
      saveSettings,
      addStock,
      adjustStock,
      removeStock,
      addUser,
      toggleUser,
      removeUser,
      addInspection,
      ackAlert,
      ackAllAlerts,
      clearAlerts,
      setOverride,
      saveRules,
      switchRuleCrop,
      resetRules,
      classifyPhoto,
      requestPhotoCheck,
      resetFarm,
      resetLive,
      readingsSample,
      levelLabel,
    }),
    [
      ready,
      settings,
      stock,
      users,
      alerts,
      inspections,
      readings,
      live,
      history,
      historyLoading,
      historyError,
      reloadHistory,
      actions,
      hits,
      rulesOverview,
      day,
      stage,
      connected,
      source,
      device,
      ai,
      plantHealth,
      vision,
      latestVision,
      photoBusy,
      chartKey,
      chartRange,
      saveSettings,
      addStock,
      adjustStock,
      removeStock,
      addUser,
      toggleUser,
      removeUser,
      addInspection,
      ackAlert,
      ackAllAlerts,
      clearAlerts,
      setOverride,
      saveRules,
      switchRuleCrop,
      resetRules,
      classifyPhoto,
      requestPhotoCheck,
      resetFarm,
      resetLive,
      readingsSample,
      levelLabel,
    ],
  );

  return <FarmContext.Provider value={value}>{children}</FarmContext.Provider>;
}
