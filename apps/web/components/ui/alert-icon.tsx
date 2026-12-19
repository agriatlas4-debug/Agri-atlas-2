import { CircleCheck, Info, OctagonAlert, TriangleAlert, type LucideIcon } from "lucide-react";

import { cn } from "@/lib/utils";

const ALERT_LEVELS: Record<string, { icon: LucideIcon; label: string }> = {
  crit: { icon: OctagonAlert, label: "Critical" },
  warn: { icon: TriangleAlert, label: "Warning" },
  good: { icon: CircleCheck, label: "Good" },
  info: { icon: Info, label: "Info" },
};

/** Human label for an alert level, e.g. "warn" → "Warning". */
export function alertLevelLabel(level: string | undefined): string {
  return (level && ALERT_LEVELS[level]?.label) || "Info";
}

/** Soft-tinted circular badge with the level's icon (replaces the "!" glyph). */
export function AlertIcon({ level, className }: { level: string; className?: string }) {
  const entry = (level && ALERT_LEVELS[level]) || ALERT_LEVELS.info!;
  const Glyph = entry.icon;
  return (
    <span aria-hidden="true" className={cn("aic", level, className)}>
      <Glyph size={18} strokeWidth={2} />
    </span>
  );
}
