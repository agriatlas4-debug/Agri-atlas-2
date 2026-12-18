/* ==========================================================================
   API client — thin typed wrappers over the Flask endpoints.

   In development the dashboard runs on :3000 and the API on :8000
   (NEXT_PUBLIC_API_BASE). In production the Next.js app is deployed on Vercel
   against the hosted API (NEXT_PUBLIC_API_BASE), while Pi-local static builds
   keep the base as "" because Flask serves both on one origin.
   ========================================================================== */

import {
  API,
  type Actuators,
  type AlertEvent,
  type DeviceStatus,
  type EmailMessage,
  type EmailOverview,
  type EmailRecipient,
  type FarmSettings,
  type ForecastResponse,
  type HealthStatus,
  type HistoryResponse,
  type Inspection,
  type PlantHealthResponse,
  type Readings,
  type RuleConfig,
  type RuleCrop,
  type RulesOverview,
  type SmsMessage,
  type SmsOverview,
  type SmsRecipient,
  type StockItem,
  type TeamUser,
  type VisionRecord,
  type VisionResponse,
} from "@agri/contracts";

const rawBase = process.env.NEXT_PUBLIC_API_BASE ?? "";
export const API_BASE = rawBase.replace(/\/+$/, "");
export const apiUrl = (path: string) => `${API_BASE}${path}`;

export const wsUrl = (path: string) => {
  const base = API_BASE || (typeof window !== "undefined" ? window.location.origin : "http://localhost");
  const url = new URL(path, base);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  return url.toString();
};

let csrfToken: string | null = null;

export function setCsrfToken(token: string | null) {
  csrfToken = token;
}

export class ApiError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  const method = (init.method ?? "GET").toUpperCase();
  if (!["GET", "HEAD", "OPTIONS"].includes(method) && csrfToken && !headers.has("X-Agri-CSRF-Token")) {
    headers.set("X-Agri-CSRF-Token", csrfToken);
  }
  const res = await fetch(apiUrl(path), {
    cache: "no-store",
    credentials: "include",
    ...init,
    headers,
  });
  const contentType = res.headers.get("content-type") ?? "";
  const body: unknown = contentType.includes("application/json") ? await res.json() : null;
  if (!res.ok) {
    if (
      res.status === 401 &&
      path !== API.authGuest &&
      !path.startsWith(API.authGuestDetails) &&
      !path.startsWith("/api/auth/login") &&
      !path.startsWith("/api/auth/register") &&
      !(path === API.actuators && method === "POST") &&
      typeof window !== "undefined"
    ) {
      window.dispatchEvent(new Event("agri:unauthorized"));
    }
    const message =
      body && typeof body === "object" && "error" in body && typeof body.error === "string"
        ? body.error
        : `Request failed (HTTP ${res.status})`;
    throw new ApiError(message, res.status);
  }
  return body as T;
}

const jsonBody = (data: unknown): RequestInit => ({
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(data),
});

/* --------------------------------------------------------------- authentication */

export interface AuthUser {
  id: number;
  user_id: number;
  name: string;
  username: string;
  email: string;
  role: string;
  active: boolean;
}

export interface AuthSession {
  ok: boolean;
  authenticated: boolean;
  user: AuthUser | null;
  csrfToken: string | null;
}

export interface AuthInvite {
  id: number;
  email: string;
  role: string;
  created_at: string;
  expires_at: string;
  used_at?: string | null;
  revoked_at?: string | null;
}

export interface DeviceTokenStatus {
  ok: boolean;
  configured: boolean;
  source: "database" | "env" | "none";
  token?: string;
}

export interface GuestTokenStatus {
  ok: boolean;
  configured: boolean;
  expires_at: string | null;
}

export interface CreatedGuestToken {
  ok: boolean;
  token: string;
  expires_at: string;
}

export interface GuestLinkUser {
  id: number;
  user_id: number;
  name: string;
  username: string;
  email: string;
  role: string;
  active: boolean;
}

export interface GuestLinkDetails {
  ok: boolean;
  user: GuestLinkUser;
  created_at: string | null;
  expires_at: string;
  shared_by: { name: string; email: string } | null;
}

export const fetchAuthSession = () => request<AuthSession>(API.authSession);

export const fetchDeviceTokenStatus = () => request<DeviceTokenStatus>("/api/auth/device-token");
export const rotateDeviceToken = () =>
  request<DeviceTokenStatus>("/api/auth/device-token/rotate", { method: "POST" });
export const clearDeviceToken = () =>
  request<DeviceTokenStatus>("/api/auth/device-token/clear", { method: "POST" });

export const signIn = (identifier: string, password: string) =>
  request<AuthSession>(API.authLogin, jsonBody({ identifier, password }));

export const signInAsGuest = (token: string) =>
  request<AuthSession>(API.authGuest, jsonBody({ token }));

export const fetchGuestDetails = (token: string) =>
  request<GuestLinkDetails>(`${API.authGuestDetails}?token=${encodeURIComponent(token)}`);

export const fetchGuestTokenStatus = () => request<GuestTokenStatus>(API.authGuestToken);

export const generateGuestToken = () =>
  request<CreatedGuestToken>(API.authGuestToken, { method: "POST" });

export const revokeGuestToken = () =>
  request<GuestTokenStatus>(API.authGuestToken, { method: "DELETE" });

export const registerAccount = (data: {
  firstName: string;
  lastName: string;
  username: string;
  email: string;
  inviteCode: string;
  password: string;
}) => request<AuthSession>(API.authRegister, jsonBody(data));

export const signOut = () => request<{ ok: boolean }>(API.authLogout, { method: "POST" });

export const forgotPassword = (identifier: string) =>
  request<{ ok: boolean; message: string }>(API.authForgotPassword, jsonBody({ identifier }));

export const resetPassword = (token: string, password: string) =>
  request<{ ok: boolean }>(API.authResetPassword, jsonBody({ token, password }));

export const changePassword = (currentPassword: string, newPassword: string) =>
  request<{ ok: boolean }>(API.authChangePassword, jsonBody({ currentPassword, newPassword }));

export const resetUserPassword = (userId: number, newPassword: string) =>
  request<{ ok: boolean; user_id: number }>(`${API.authUsers}/${userId}/password`, jsonBody({ newPassword }));

export const fetchInvites = () => request<AuthInvite[]>(API.authInvites);

export const createInvite = (data: { email: string; role: string }) =>
  request<{ ok: boolean; code: string; invite: AuthInvite }>(API.authInvites, jsonBody(data));

export const revokeInvite = (id: number) =>
  request<{ ok: boolean; id: number }>(`${API.authInvites}/${id}`, { method: "DELETE" });

/* ------------------------------------------------------------------- readings */

export const fetchReadings = () => request<Readings>(API.readings);

export const fetchActuators = () => request<Actuators>(API.actuators);

export const fetchHistory = (hours: number) =>
  request<HistoryResponse>(`${API.history}?hours=${encodeURIComponent(hours)}`);

export const fetchHealth = () => request<HealthStatus>(API.health);

export const fetchForecast = async (): Promise<ForecastResponse> => {
  const res = await fetch(apiUrl(API.forecast), { cache: "no-store", credentials: "include" });
  if (res.status === 401 && typeof window !== "undefined") {
    window.dispatchEvent(new Event("agri:unauthorized"));
  }
  const body = (await res.json()) as ForecastResponse;
  return body;
};

/** Fused leaf result + forecast disease risk; 503 until one input exists. */
export const fetchPlantHealth = async (): Promise<PlantHealthResponse> => {
  const res = await fetch(apiUrl(API.plantHealth), { cache: "no-store", credentials: "include" });
  if (res.status === 401 && typeof window !== "undefined") {
    window.dispatchEvent(new Event("agri:unauthorized"));
  }
  return (await res.json()) as PlantHealthResponse;
};

/* ------------------------------------------------------------------ actuators */

export const setActuatorMode = async (actuator: string, mode: string): Promise<Actuators> => {
  const body = await request<{ ok: boolean; actuators: Actuators; error?: string }>(API.actuators, {
    ...jsonBody({ actuator, mode }),
    method: "POST",
  });
  if (!body.ok) throw new ApiError(body.error ?? "Actuator command failed", 400);
  return body.actuators;
};

/* ---------------------------------------------------------------------- rules */

export const fetchRules = () => request<RulesOverview>(API.rules);

export const putRules = (rules: RuleConfig[]) =>
  request<RulesOverview>(API.rules, { ...jsonBody({ rules }), method: "PUT" });

export const postRuleCrop = (crop: RuleCrop) =>
  request<RulesOverview>(API.rulesCrop, jsonBody({ crop }));

export const resetRuleProfile = () => request<RulesOverview>(API.rulesReset, { method: "POST" });

/* ------------------------------------------------------------------ farm data */

export const fetchSettings = () => request<FarmSettings>(API.settings);

export const putSettings = (patch: Partial<FarmSettings>) =>
  request<FarmSettings>(API.settings, { ...jsonBody(patch), method: "PUT" });

export const fetchStock = () => request<StockItem[]>(API.stock);

export const postStock = (item: Pick<StockItem, "name" | "cat" | "qty" | "unit" | "min">) =>
  request<StockItem>(API.stock, jsonBody(item));

export const patchStock = (id: number, patch: Partial<StockItem> & { delta?: number }) =>
  request<StockItem>(`${API.stock}/${id}`, { ...jsonBody(patch), method: "PATCH" });

export const deleteStock = (id: number) =>
  request<{ ok: boolean }>(`${API.stock}/${id}`, { method: "DELETE" });

export const fetchUsers = () => request<TeamUser[]>(API.users);

export const postUser = (user: Pick<TeamUser, "name" | "role" | "email">) =>
  request<TeamUser>(API.users, jsonBody(user));

export const patchUser = (id: number, patch: Partial<TeamUser>) =>
  request<TeamUser>(`${API.users}/${id}`, { ...jsonBody(patch), method: "PATCH" });

export const deleteUser = (id: number) =>
  request<{ ok: boolean }>(`${API.users}/${id}`, { method: "DELETE" });

export const fetchAlerts = () => request<AlertEvent[]>(API.alerts);

export const postAlert = (alert: { level: string; title: string; detail: string; key: string }) =>
  request<{ ok: boolean; deduped: boolean; alert: AlertEvent | null }>(API.alerts, jsonBody(alert));

export const ackAlert = (id: number) =>
  request<AlertEvent>(`${API.alerts}/${id}`, { method: "PATCH" });

export const ackAllAlerts = () =>
  request<{ ok: boolean; acknowledged: number }>(API.alertsAckAll, { method: "POST" });

export const clearAlerts = () =>
  request<{ ok: boolean; deleted: number }>(API.alerts, { method: "DELETE" });

/* --------------------------------------------------------------- SMS / OpenSMS */

export const fetchSmsOverview = (limit = 20) =>
  request<SmsOverview>(`${API.sms}?limit=${encodeURIComponent(limit)}`);

export const createSmsRecipient = (data: { name: string; phone: string; active?: boolean }) =>
  request<SmsRecipient>(API.smsRecipients, jsonBody(data));

export const updateSmsRecipient = (id: number, patch: Partial<Pick<SmsRecipient, "name" | "phone" | "active">>) =>
  request<SmsRecipient>(`${API.smsRecipients}/${id}`, { ...jsonBody(patch), method: "PATCH" });

export const deleteSmsRecipient = (id: number) =>
  request<{ ok: boolean; id: number }>(`${API.smsRecipients}/${id}`, { method: "DELETE" });

export const sendSmsTest = (recipient_id: number) =>
  request<{ ok: boolean; message: SmsMessage }>(API.smsTest, jsonBody({ recipient_id }));

/* ----------------------------------------------------------------- alert email */

export const fetchEmailOverview = (limit = 20) =>
  request<EmailOverview>(`${API.email}?limit=${encodeURIComponent(limit)}`);

export const createEmailRecipient = (data: { name: string; email: string; active?: boolean }) =>
  request<EmailRecipient>(API.emailRecipients, jsonBody(data));

export const updateEmailRecipient = (id: number, patch: Partial<Pick<EmailRecipient, "name" | "email" | "active">>) =>
  request<EmailRecipient>(`${API.emailRecipients}/${id}`, { ...jsonBody(patch), method: "PATCH" });

export const deleteEmailRecipient = (id: number) =>
  request<{ ok: boolean; id: number }>(`${API.emailRecipients}/${id}`, { method: "DELETE" });

export const sendEmailTest = (recipient_id: number) =>
  request<{ ok: boolean; message: EmailMessage }>(API.emailTest, jsonBody({ recipient_id }));

export const fetchInspections = () => request<Inspection[]>(API.inspections);

export const postInspection = (data: { level: string; result: string; signs: string; note: string }) =>
  request<Inspection>(API.inspections, jsonBody(data));

export const resetFarm = () => request<{ ok: boolean }>(API.reset, { method: "POST" });

/* --------------------------------------------------------------------- vision */

export async function classifyPhoto(file: File): Promise<VisionResponse> {
  const body = await request<VisionResponse | { ok: false; error: string }>(API.vision, {
    method: "POST",
    headers: { "Content-Type": file.type || "application/octet-stream" },
    body: file,
  });
  return body as VisionResponse;
}

/** Ask the Pi for a fresh camera check; it answers on its next ingest. */
export const requestPhotoCheck = () => request<{ ok: boolean; queued: boolean }>(API.visionRequest, { method: "POST" });

/** Newest classification the Pi posted (404 until the first one). */
export const fetchLatestVision = () => request<VisionRecord>(API.visionLatest);

/** Newest JPEG snapshot the Pi posted. Cache-busting keeps the browser honest. */
export const visionFrameUrl = (stamp?: number) =>
  apiUrl(API.visionFrame) + (stamp ? `?t=${stamp}` : "");

/* -------------------------------------------------------------------- device */

export const fetchDevice = () => request<DeviceStatus>(API.device);
