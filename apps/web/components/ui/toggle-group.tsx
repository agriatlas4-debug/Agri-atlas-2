"use client";

import * as ToggleGroupPrimitive from "@radix-ui/react-toggle-group";
import type { ComponentProps } from "react";

import { cn } from "@/lib/utils";

/**
 * Segmented control (replaces `.seg-ctl`).
 *
 * Radix gives the group roving focus, arrow-key navigation and
 * `aria-pressed`/`data-state` on each item; the styling is the old segmented
 * control, unchanged.
 */
export function ToggleGroup({ className, ...props }: ComponentProps<typeof ToggleGroupPrimitive.Root>) {
  return (
    <ToggleGroupPrimitive.Root
      className={cn(
        "inline-flex max-w-full overflow-hidden rounded-sm border border-line bg-card",
        className,
      )}
      {...props}
    />
  );
}

export function ToggleGroupItem({ className, ...props }: ComponentProps<typeof ToggleGroupPrimitive.Item>) {
  return (
    <ToggleGroupPrimitive.Item
      className={cn(
        "inline-flex cursor-pointer items-center justify-center border-0 bg-card px-2.5 py-[5px] text-[12.5px] font-semibold whitespace-nowrap text-ink-2",
        "hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-leaf-2",
        "data-[state=on]:bg-leaf data-[state=on]:text-on-leaf",
        "[&:not(:first-child)]:border-l [&:not(:first-child)]:border-line",
        className,
      )}
      {...props}
    />
  );
}
