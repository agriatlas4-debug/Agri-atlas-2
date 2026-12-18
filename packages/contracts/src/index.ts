/**
 * @agri/contracts — the wire contract between the Flask API (apps/api) and the
 * Next.js dashboard (apps/web).
 *
 * Keep this file free of runtime dependencies and browser globals: both the
 * client bundle and plain Node tests import it.
 */

/* ------------------------------------------------------------------ channels */

/** Every channel the dashboard can display. Matches `pi/sensors.py` MEASURED. */
export const SENSOR_CHANNELS = [
  "airTemp",
  "rh",
  "co2",
  "o2",
  "nh3",
  "gas",
  "soilTemp",
  "moist",
  "ph",
  "ec",
  "soilO2",
  "n",
  "p",
  "k",
] as const;

export type SensorChannel = (typeof SENSOR_CHANNELS)[number];

/** Plausible ranges used by both the API and dashboard to reject bad readings. */
export const SENSOR_LIMITS: Record<SensorChannel, readonly [number, number]> = {
  airTemp: [-40, 70],
  rh: [0, 100],
  co2: [0, 10000],
  o2: [0, 30],
  nh3: [0, 500],
  gas: [0, 20000],
  soilTemp: [-20, 80],
  moist: [0, 100],
  ph: [0, 14],
  ec: [0, 100],
  soilO2: [0, 30],
  n: [0, 10000],
  p: [0, 10000],
  k: [0, 10000],
};

/** Channels the fitted probe cannot measure at all (JXBS-3001-NPK-RS). */
export const NOT_MEASURED_CHANNELS = [
  "o2",
  "nh3",
  "gas",
  "soilTemp",
  "moist",
  "ph",
  "ec",
  "soilO2",
] as const;

/* ----------------------------------------------------------------- actuators */

export const ACTUATOR_KEYS = [
  "fans",
  "dehum",
  "shade",
  "mist",
  "irrig",
  "drain",
  "rootcool",
  "acid",
  "alkali",
] as const;

export type ActuatorKey = (typeof ACTUATOR_KEYS)[number];

export type ActuatorMode = "auto" | "on" | "off";

export interface ActuatorState {
  on: boolean;
  why: string[];
  mode?: ActuatorMode;
}

export type Actuators = Record<ActuatorKey, ActuatorState>;

/* ------------------------------------------------------------------ readings */

export interface ReadingsMeta {
  missing_channels?: string[];
  not_measured_channels?: string[];
  /** Channels sent with a bad or out-of-range value; reported as null. */
  invalid_channels?: string[];
  /** Unknown channels dropped before storage. */
  ignored_channels?: string[];
  soil_probe_connected?: boolean;
  dht11_connected?: boolean;
  mq135_analog_connected?: boolean;
  /** `true` when the last frame is older than the staleness window. */
  stale?: boolean;
  /** Device timestamp of the last frame, `null` until the Pi reports. */
  last_seen?: string | null;
  device?: string | null;
}

/** A flat sensor sample. Absent hardware reports `null`, never a guess. */
export type Readings = Partial<Record<SensorChannel, number | null>> & {
  airPpm?: number | null;
  airAlert?: string | null;
  _meta?: ReadingsMeta;
};

/** One live frame pushed by `GET /api/stream` (SSE) or `/api/ws` (WebSocket). */
export interface LiveFrame {
  type: "readings";
  ts: string;
  server_ts?: string;
  day: number;
  stage: number;
  readings: Readings;
  actuators: Actuators;
  device?: DeviceStatus;
  stale?: boolean;
}

/* ------------------------------------------------------------- device/ingest */

export interface DeviceStatus {
  name: string;
  /** Device timestamp of the last frame received, `null` before the first one. */
  last_seen: string | null;
  age_s: number | null;
  online: boolean;
  queued: number;
  stale_after_s: number;
  rows: number;
}

/** Body of `POST /api/ingest`, sent by `pi/agent.py`. */
export interface IngestRequest {
  device: string;
  /** Device clock, ISO 8601 or `YYYY-MM-DD HH:MM:SS`. */
  ts: string;
  readings: Readings;
  /** Frames the Pi still has buffered locally. */
  queued?: number;
}

/** What the API wants the Pi to do next; rides back on the ingest response. */
export interface IngestCommands {
  actuators: Actuators;
  interval_s: number;
  vision_request: boolean;
  planting: string;
  season: number;
}

export interface IngestResponse {
  ok: true;
  server_time: string;
  device: string;
  day: number;
  stage: number;
  /** True only when this frame was persisted (log-throttled); live state always updates. */
  stored: boolean;
  persisted?: boolean;
  live?: boolean;
  duplicate: boolean;
  commands: IngestCommands;
}

/* --------------------------------------------------------------- health/ops */

export interface HealthStatus {
  ok: boolean;
  version: string;
  uptime_s: number;
  planting: string;
  season: number;
  day: number;
  stage: number;
  database: { path: string; readable: boolean };
  history_rows: number;
  sensors: ReadingsMeta & { backend: string };
  device: DeviceStatus;
  camera: { available: boolean; detail?: string; last_result?: VisionRecord | null };
  models: { forecast: boolean; vision: boolean };
  control: { manual_enabled: boolean };
  /** Which live transports the API actually serves. */
  live?: { websocket: boolean; sse: boolean };
  /** True when the server has an OpenSMS key configured. */
  sms_enabled?: boolean;
  /** True when the server has SMTP configured for alert email. */
  email_enabled?: boolean;
}

/* ------------------------------------------------------------------ forecast */

export type Level = "info" | "good" | "warn" | "crit";

export type ForecastTarget = "moist" | "soilTemp" | "airTemp" | "rh";

export type ForecastHorizon = "1h" | "3h";

export interface ForecastPoint {
  now: number;
  "1h": number;
  "3h": number;
}

export interface ForecastWarning {
  level: Exclude<Level, "good" | "info">;
  message: string;
  action: string;
}

export interface SensorFault {
  sensor: string;
  label: string;
  reasons: string[];
  expected: number | null;
  reading: number | string | null;
}

export type ForecastResponse =
  | {
      ok: true;
      ts: string;
      stage: number;
      /** Only targets with a current reading (e.g. no soil probe => no moist/soilTemp). */
      forecast: Partial<Record<ForecastTarget, ForecastPoint>>;
      warnings: ForecastWarning[];
      sensor_faults: SensorFault[];
      /** `persistence` means fewer than 3 h of history: 1 h/3 h repeat `now`. */
      method?: "model" | "persistence";
      limited_history?: boolean;
    }
  | { ok: false; error: string };

/* -------------------------------------------------------------------- vision */

export interface VisionCandidate {
  label: string;
  prob: number;
}

export interface VisionQuality {
  ok: boolean;
  reasons: string[];
}

export interface VisionResponse {
  label: string;
  top: string;
  confidence: number;
  probs: Record<string, number>;
  advice: string;
  /** Top two classes ranked by calibrated probability. */
  top2?: VisionCandidate[];
  candidates?: VisionCandidate[];
  quality?: VisionQuality;
  /** Why the label became `uncertain`, when it did. */
  uncertain_reason?: "quality" | "low_confidence" | "close_call" | null;
  /** True when the confidence was fitted with temperature scaling. */
  calibrated?: boolean;
  /** `tta` averages several crops and flips; `single` is one center crop. */
  method?: "tta" | "single";
}

/** A classification the Pi ran and posted to `POST /api/vision/result`. */
export interface VisionRecord {
  id?: number;
  /** Timestamp the API stored it. */
  t: string;
  label: string;
  confidence: number | null;
  advice: string;
  probs: Record<string, number>;
  has_frame?: boolean;
}

/* -------------------------------------------------------------- plant health */

/** Late-blight level for one horizon. `unknown` means the forecast was missing. */
export type PlantRiskLevel = "unknown" | "low" | "moderate" | "high";

export interface PlantRiskHorizon {
  level: PlantRiskLevel;
  /** 0 low, 1 moderate, 2 high; null when unknown. */
  score: number | null;
  rh: number | null;
  airTemp: number | null;
  reason: string;
}

export interface PlantHealthRisk {
  level: PlantRiskLevel;
  horizon: ForecastHorizon | null;
  horizons: Partial<Record<ForecastHorizon, PlantRiskHorizon>>;
}

export interface PlantHealthClassification {
  label: string | null;
  top: string | null;
  confidence: number | null;
  low_confidence: boolean;
  condition: string;
}

/** `GET /api/plant-health` — leaf result and forecast risk, either half may be missing. */
export type PlantHealthResponse =
  | {
      ok: true;
      stage: number | null;
      forecast: {
        available: boolean;
        error: string | null;
        warnings: ForecastWarning[];
        sensor_faults: SensorFault[];
        /** `persistence` means under 3 h of history: 1 h and 3 h repeat the now values. */
        method?: "model" | "persistence" | null;
        limited_history?: boolean;
      };
      vision: {
        available: true;
        label: string;
        top?: string | null;
        confidence: number | null;
        condition?: string;
        low_confidence?: boolean;
        t: string;
        detected: boolean;
        has_frame: boolean;
      } | null;
      risk: PlantHealthRisk;
      classification?: PlantHealthClassification;
      detected: boolean;
      possible_disease?: boolean;
      advice: string;
    }
  | {
      ok: false;
      error: string;
      forecast: { available: false; error: string | null };
      vision: null;
    };

/* --------------------------------------------------------------------- model */

export interface VisionTrainingReadiness {
  weak_labels: boolean;
  note: string;
  target_classes: string[];
  min_per_class: number;
  total: number;
  counts: Record<string, number>;
  classes: Record<string, { count: number; required: number; ready: boolean; missing: number }>;
  other_counts: Record<string, number>;
  ready_classes: string[];
  missing_classes: string[];
  ready: boolean;
}

/** `GET /api/model` (alias `/api/v1/model`) — deployed model capabilities. */
export interface ModelStatusResponse {
  ok: boolean;
  model_api_version: number;
  models: { forecast: boolean; vision: boolean };
  forecast: {
    available: boolean;
    bundle: string;
    targets: ForecastTarget[];
    horizons: ForecastHorizon[];
    endpoint: string;
  };
  vision: {
    available: boolean;
    classes: string[];
    confidence_threshold: number;
    endpoint: string;
    pi_result_endpoint: string;
  };
  suggestions: {
    plant_health_endpoint: string;
    mode: string;
    disease_risk: string;
  };
  training_data: VisionTrainingReadiness;
}

/* -------------------------------------------------------------------- rules */

/** Crop profiles available in the rule set. Each crop keeps its own saved rules. */
export const RULE_CROPS = ["Potato", "Maize", "Beans", "Tomato"] as const;
export type RuleCrop = (typeof RULE_CROPS)[number];

export const RULE_STAGES = [1, 2, 3, 4] as const;
export type RuleStage = (typeof RULE_STAGES)[number];

/** Sensor channels a rule condition can read. */
export const RULE_SENSORS = ["airTemp", "rh", "soilTemp", "moist", "ph", "soilO2"] as const;
export type RuleSensor = (typeof RULE_SENSORS)[number];

export const RULE_OPERATORS = ["gt", "gte", "lt", "lte"] as const;
export type RuleOperator = (typeof RULE_OPERATORS)[number];

export type RuleLevel = "info" | "warn" | "crit";

export type RuleThresholdKey = "1" | "2" | "3" | "4";

export interface RuleConfig {
  /** `R1`–`R7` and `IRR` are built-ins; custom rules use `R8`, `R9`, … */
  id: string;
  builtin: boolean;
  enabled: boolean;
  sensor: RuleSensor;
  operator: RuleOperator;
  /** Threshold per crop stage; every stage carries a valid value. */
  thresholds: Record<RuleThresholdKey, number>;
  stages: RuleStage[];
  actuators: ActuatorKey[];
  level: RuleLevel;
  alert: string;
}

export interface RulesOverview {
  ok: true;
  crop: RuleCrop;
  crops: RuleCrop[];
  rules: RuleConfig[];
  is_default: boolean;
  updated_at: string | null;
  /** Actuator states re-evaluated by the server after the change. */
  actuators?: Actuators;
}

/** Sentinel for endpoints that answer with a rule profile overview. */
export type RuleProfileResponse = RulesOverview;

/* -------------------------------------------------------------- farm records */

export interface FarmSettings {
  farm: string;
  manager: string;
  /** ISO date, day 1 of the crop cycle. */
  planting: string;
  rootDepth: number;
  interval: number;
  theme: "auto" | "light" | "dark";
}

export interface StockItem {
  id: number;
  name: string;
  cat: string;
  qty: number;
  unit: string;
  min: number;
}

export interface TeamUser {
  id: number;
  name: string;
  role: string;
  email: string;
  active: boolean;
  has_account?: boolean;
  /** Reusable invite code bound to this user's email, set by an admin. */
  invite_code?: string | null;
}

export interface AlertEvent {
  id: number;
  /** Epoch milliseconds. */
  t: number;
  level: Level;
  title: string;
  detail: string;
  key: string;
  ack: boolean;
}

export interface Inspection {
  id: number;
  /** Epoch milliseconds. */
  t: number;
  level: Level;
  result: string;
  signs: string;
  note: string;
}

/* ----------------------------------------------------------------------- SMS */

/** A phone that receives warning/critical alert SMS through OpenSMS. */
export interface SmsRecipient {
  id: number;
  name: string;
  /** E.164, e.g. +250788123456. */
  phone: string;
  active: boolean;
  created_at: string;
}

export type SmsStatus = "pending" | "scheduled" | "sent" | "failed" | "unconfirmed";

/** One queued OpenSMS job. `sent` means the phone accepted the handoff. */
export interface SmsMessage {
  id: number;
  /** Epoch milliseconds. */
  t: number;
  recipient_id: number | null;
  phone: string;
  kind: "alert" | "test";
  level: Level;
  title: string;
  status: SmsStatus;
  provider_id: string | null;
  error: string;
  attempts: number;
}

export interface SmsOverview {
  /** True when the server has an OpenSMS API key. The key itself is never sent. */
  configured: boolean;
  recipients: SmsRecipient[];
  messages: SmsMessage[];
}

/* --------------------------------------------------------------------- email */

/** An inbox that receives warning/critical alert email over the server's SMTP. */
export interface EmailRecipient {
  id: number;
  name: string;
  email: string;
  active: boolean;
  created_at: string;
}

export type EmailStatus = "pending" | "sent" | "failed";

/** One logged alert email attempt. `sent` means the SMTP server accepted it. */
export interface EmailMessage {
  id: number;
  /** Epoch milliseconds. */
  t: number;
  recipient_id: number | null;
  email: string;
  kind: "alert" | "test";
  level: Level;
  title: string;
  status: EmailStatus;
  provider_id: string | null;
  error: string;
  attempts: number;
}

export interface EmailOverview {
  /** True when the server has SMTP configured. Credentials are never sent. */
  configured: boolean;
  recipients: EmailRecipient[];
  messages: EmailMessage[];
}

/** One persisted row from `GET /api/history` (SQLite `readings` table). */
export type HistoryRow = Partial<Record<SensorChannel, number | null>> & {
  ts: string;
  greenhouse: number;
  day: number;
  stage: number;
};

export interface HistoryResponse {
  ok: true;
  hours: number;
  since: string;
  rows: HistoryRow[];
}

/* ----------------------------------------------------------------- api paths */

export const API = {
  readings: "/api/readings",
  stream: "/api/stream",
  ws: "/api/ws",
  history: "/api/history",
  actuators: "/api/actuators",
  forecast: "/api/forecast",
  plantHealth: "/api/plant-health",
  vision: "/api/vision",
  visionResult: "/api/vision/result",
  visionLatest: "/api/vision/latest",
  visionFrame: "/api/vision/frame",
  visionRequest: "/api/vision/request",
  visionRequestPending: "/api/vision/request/pending",
  model: "/api/model",
  modelStatus: "/api/model/status",
  modelTrainingData: "/api/model/training-data",
  modelTrainingImages: "/api/model/training-data/images",
  modelV1: "/api/v1/model",
  health: "/api/health",
  ingest: "/api/ingest",
  device: "/api/device",
  settings: "/api/settings",
  rules: "/api/rules",
  rulesCrop: "/api/rules/crop",
  rulesReset: "/api/rules/reset",
  stock: "/api/stock",
  users: "/api/users",
  alerts: "/api/alerts",
  alertsAckAll: "/api/alerts/ack-all",
  sms: "/api/sms",
  smsRecipients: "/api/sms/recipients",
  smsTest: "/api/sms/test",
  email: "/api/email",
  emailRecipients: "/api/email/recipients",
  emailTest: "/api/email/test",
  inspections: "/api/inspections",
  reset: "/api/reset",
  authSession: "/api/auth/session",
  authLogin: "/api/auth/login",
  authGuest: "/api/auth/guest",
  authGuestDetails: "/api/auth/guest-details",
  authGuestToken: "/api/auth/guest-token",
  authRegister: "/api/auth/register",
  authLogout: "/api/auth/logout",
  authForgotPassword: "/api/auth/forgot-password",
  authResetPassword: "/api/auth/reset-password",
  authChangePassword: "/api/auth/change-password",
  authUsers: "/api/auth/users",
  authInvites: "/api/auth/invites",
} as const;

/** Pages served by the Next.js static export. "/" is the public landing page. */
export const PAGES = [
  { key: "overview", label: "Overview", href: "/overview" },
  { key: "monitoring", label: "Monitoring", href: "/monitoring" },
  { key: "controls", label: "Controls", href: "/controls" },
  { key: "health", label: "Camera & plant health", href: "/health" },
  { key: "analytics", label: "Analytics", href: "/analytics" },
  { key: "users", label: "Users", href: "/users" },
  { key: "settings", label: "Settings", href: "/settings" },
] as const;

export type PageKey = (typeof PAGES)[number]["key"];
