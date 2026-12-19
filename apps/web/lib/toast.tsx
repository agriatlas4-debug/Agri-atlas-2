"use client";

/* ==========================================================================
   Toasts — thin wrappers over Sonner so every page gets the same bottom-center
   toast stack (mounted once in app/layout.tsx). `toast()` is the short status
   message; `alertToast()` shows a full alert card with icon, title and detail.
   ========================================================================== */

import { toast as sonnerToast } from "sonner";

import { AlertIcon } from "@/components/ui/alert-icon";

const ALERT_LEVELS = new Set(["crit", "warn", "info", "good"]);

/** Short action/status toast rendered by the app's <Toaster />. */
export function toast(message: string) {
  sonnerToast(message);
}

export interface AlertToastOptions {
  level?: string;
  title: string;
  detail?: string;
}

/** Full alert card as a bottom toast: level icon, title, detail and close. */
export function alertToast({ level, title, detail }: AlertToastOptions) {
  const safeLevel = level && ALERT_LEVELS.has(level) ? level : "info";
  const cleanDetail = typeof detail === "string" ? detail.trim() : "";
  const duration = Math.min(14000, Math.max(7000, 5500 + (title.length + cleanDetail.length) * 22));
  const options = {
    description: cleanDetail || undefined,
    duration,
    icon: <AlertIcon level={safeLevel} />,
    classNames: { toast: `alert-item ${safeLevel}` },
  };

  if (safeLevel === "crit") sonnerToast.error(title, options);
  else if (safeLevel === "good") sonnerToast.success(title, options);
  else if (safeLevel === "info") sonnerToast.info(title, options);
  else sonnerToast.warning(title, options);
}
