import { cva, type VariantProps } from "class-variance-authority";
import type { ComponentProps } from "react";

import { cn } from "@/lib/utils";

/**
 * Status pill (replaces `.pill`) and the numeric alert badge (`.badge`).
 * Tone names match the level vocabulary used across the dashboard.
 */
const badgeVariants = cva(
  "inline-flex items-center gap-[5px] rounded-full px-2.5 py-[3px] text-xs font-semibold whitespace-nowrap",
  {
    variants: {
      tone: {
        good: "bg-good-bg text-good",
        warn: "bg-warn-bg text-warn",
        crit: "bg-crit-bg text-crit",
        info: "bg-info-bg text-info",
        none: "bg-bg text-ink-3",
        count: "grid min-w-5 place-items-center rounded-[10px] bg-crit px-1.5 py-0 text-xs font-bold text-on-leaf",
      },
    },
    defaultVariants: { tone: "none" },
  },
);

export type BadgeProps = ComponentProps<"span"> & VariantProps<typeof badgeVariants>;

export function Badge({ className, tone, ...props }: BadgeProps) {
  return <span className={cn(badgeVariants({ tone }), className)} {...props} />;
}

/** Convenience mapping from a level string to a badge tone. */
export const badgeTone = (level: string | undefined) =>
  level === "crit" || level === "warn" || level === "good" || level === "info" ? level : "none";
