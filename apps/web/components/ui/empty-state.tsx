import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

/**
 * Shared empty / error block: an icon, a short title, a plain explanation and
 * one or two next actions. Used by Analytics and Health so missing data never
 * looks like a broken card and always tells the operator what to do next.
 */
export function EmptyState({
  icon: Icon,
  title,
  description,
  action,
  tone = "neutral",
  className,
  role,
}: {
  icon: LucideIcon;
  title: string;
  description?: ReactNode;
  action?: ReactNode;
  tone?: "neutral" | "info" | "warn" | "crit";
  className?: string;
  role?: "alert" | "status";
}) {
  const toneClass = {
    neutral: "border-line bg-bg text-ink-3",
    info: "border-info-bg bg-info-bg text-info",
    warn: "border-warn-bg bg-warn-bg text-warn",
    crit: "border-crit-bg bg-crit-bg text-crit",
  }[tone];

  return (
    <div
      role={role}
      className={cn("flex flex-col items-center justify-center gap-2 px-5 py-9 text-center", className)}
    >
      <span
        aria-hidden="true"
        className={cn("grid size-11 place-items-center rounded-full border", toneClass)}
      >
        <Icon size={20} strokeWidth={1.9} />
      </span>
      <div className="text-sm font-semibold text-ink">{title}</div>
      {description ? (
        <p className="m-0 max-w-[46ch] text-[12.5px] leading-relaxed text-ink-3">{description}</p>
      ) : null}
      {action ? <div className="mt-2 flex flex-wrap justify-center gap-2">{action}</div> : null}
    </div>
  );
}
