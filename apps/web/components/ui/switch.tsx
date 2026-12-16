"use client";

import type { ComponentProps } from "react";

import { cn } from "@/lib/utils";

export type SwitchProps = Omit<ComponentProps<"button">, "onChange" | "role"> & {
  checked: boolean;
  onCheckedChange?: (checked: boolean) => void;
};

/**
 * Toggle switch — a single clear control for an actuator's manual on/off state.
 *
 * Uses the WAI-ARIA switch pattern on a native button, so Space/Enter and
 * screen readers work without adding another Radix primitive. The track and
 * thumb use the existing palette tokens, including the opt-in dark theme.
 */
export function Switch({
  checked,
  onCheckedChange,
  className,
  disabled,
  onClick,
  ...props
}: SwitchProps) {
  const state = checked ? "checked" : "unchecked";

  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      data-state={state}
      disabled={disabled}
      onClick={(event) => {
        onClick?.(event);
        if (!event.defaultPrevented) onCheckedChange?.(!checked);
      }}
      className={cn(
        "relative inline-flex h-7 w-12 shrink-0 cursor-pointer items-center rounded-full border border-line bg-bg p-[3px]",
        "transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-leaf-2",
        "disabled:cursor-not-allowed disabled:opacity-50",
        "data-[state=checked]:border-leaf data-[state=checked]:bg-leaf",
        className,
      )}
      {...props}
    >
      <span
        aria-hidden="true"
        data-state={state}
        className={cn(
          "pointer-events-none block size-5 rounded-full bg-ink-3 shadow-[0_1px_2px_rgba(16,37,27,0.25)]",
          "transition-transform duration-150 data-[state=checked]:translate-x-5 data-[state=checked]:bg-on-leaf",
          "motion-reduce:transition-none",
        )}
      />
    </button>
  );
}
