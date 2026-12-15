"use client";

/* ==========================================================================
   Select — the dashboard dropdown, on a Radix listbox.

   A native <select> only styles its closed box; the open list is drawn by the
   operating system and ignores the tokens, so it cannot follow the dark theme
   and looks nothing like the rest of the dashboard. This draws the list itself
   while the trigger composes ui/field.ts, the same box as ui/input.tsx.

   `name` still submits: Radix renders a hidden native select inside the form,
   so existing FormData handling in the pages keeps working unchanged.
   ========================================================================== */

import * as SelectPrimitive from "@radix-ui/react-select";
import { Check, ChevronDown } from "lucide-react";
import type { ComponentProps } from "react";

import { fieldBox } from "@/components/ui/field";
import { cn } from "@/lib/utils";

export const Select = SelectPrimitive.Root;
export const SelectValue = SelectPrimitive.Value;

export function SelectTrigger({
  className,
  children,
  ...props
}: ComponentProps<typeof SelectPrimitive.Trigger>) {
  return (
    <SelectPrimitive.Trigger
      className={cn(
        // Composes the shared field box, so a select is the same box as an Input.
        fieldBox,
        "inline-flex cursor-pointer items-center justify-between gap-2 text-left",
        "[&>span]:truncate",
        className,
      )}
      {...props}
    >
      {children}
      <SelectPrimitive.Icon asChild>
        <ChevronDown size={15} strokeWidth={2} aria-hidden="true" className="shrink-0 text-ink-3" />
      </SelectPrimitive.Icon>
    </SelectPrimitive.Trigger>
  );
}

export function SelectContent({
  className,
  children,
  ...props
}: ComponentProps<typeof SelectPrimitive.Content>) {
  return (
    <SelectPrimitive.Portal>
      <SelectPrimitive.Content
        position="popper"
        sideOffset={4}
        className={cn(
          "z-50 max-h-[min(18rem,var(--radix-select-content-available-height))] overflow-y-auto",
          "min-w-[var(--radix-select-trigger-width)] rounded-sm border border-line bg-card text-ink shadow-lg",
          className,
        )}
        {...props}
      >
        <SelectPrimitive.Viewport className="p-1">{children}</SelectPrimitive.Viewport>
      </SelectPrimitive.Content>
    </SelectPrimitive.Portal>
  );
}

export function SelectItem({
  className,
  children,
  ...props
}: ComponentProps<typeof SelectPrimitive.Item>) {
  return (
    <SelectPrimitive.Item
      className={cn(
        "relative flex cursor-pointer items-center rounded-sm py-1.5 pr-2 pl-7 text-[13.5px] font-medium select-none outline-none",
        // --sprout is the panel's own tint; the lime stays for the check mark.
        "data-[highlighted]:bg-sprout data-[highlighted]:text-leaf",
        "data-[disabled]:pointer-events-none data-[disabled]:opacity-50",
        "data-[state=checked]:font-semibold",
        className,
      )}
      {...props}
    >
      <SelectPrimitive.ItemIndicator className="absolute left-2 inline-flex text-leaf">
        <Check size={14} strokeWidth={2.5} aria-hidden="true" />
      </SelectPrimitive.ItemIndicator>
      <SelectPrimitive.ItemText>{children}</SelectPrimitive.ItemText>
    </SelectPrimitive.Item>
  );
}
