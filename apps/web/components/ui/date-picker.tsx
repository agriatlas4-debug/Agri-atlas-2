"use client";

/* ==========================================================================
   DatePicker — the one date field in the product, on a custom calendar.

   A native <input type="date"> draws its calendar with the operating system,
   exactly like a native <select> draws its list: it ignores the tokens, never
   follows the dark theme and cannot be made to look like the rest of the
   dashboard. So the calendar is drawn here instead (react-day-picker inside a
   Radix popover, the shadcn pattern), while the trigger wears `.field` with
   the same leading-icon + placeholder treatment as every other field.

   Values stay ISO strings ("2026-08-10") at the boundary, converted to local
   Dates here — never through UTC, which would shift the day by timezone.
   ========================================================================== */

import * as PopoverPrimitive from "@radix-ui/react-popover";
import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, type LucideIcon } from "lucide-react";
import { DayPicker, type ChevronProps } from "react-day-picker";
import { useState, type ComponentProps } from "react";

import { cn } from "@/lib/utils";

/** Parse a strict ISO date (yyyy-mm-dd) as a *local* date, or undefined. */
function parseISODate(value: string): Date | undefined {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return undefined;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  // Reject rollovers such as 2026-02-31, which Date silently moves to March.
  const valid =
    date.getFullYear() === Number(match[1]) &&
    date.getMonth() === Number(match[2]) - 1 &&
    date.getDate() === Number(match[3]);
  return valid ? date : undefined;
}

/** Format a Date as a strict ISO date (yyyy-mm-dd) in local time. */
function formatISODate(date: Date): string {
  const pad = (part: number) => String(part).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** "10 Aug 2026" — how the chosen day reads in the trigger. */
function formatDisplayDate(date: Date): string {
  return date.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

/** Lucide chevrons in the calendar nav, in place of DayPicker's own glyph. */
function CalendarChevron({ orientation = "down", className }: ChevronProps) {
  const Icon: LucideIcon =
    orientation === "left" ? ChevronLeft : orientation === "right" ? ChevronRight : orientation === "up" ? ChevronUp : ChevronDown;
  return <Icon size={18} className={className} aria-hidden="true" />;
}

const NAV_BUTTON =
  "flex h-9 w-9 items-center justify-center rounded-full border-0 bg-transparent text-ink-2 outline-none " +
  "hover:bg-sprout hover:text-leaf focus-visible:outline-2 focus-visible:outline-leaf-2 aria-disabled:opacity-40";

export type DatePickerProps = {
  /** ISO date string (yyyy-mm-dd), or "" when nothing is picked. */
  value: string;
  /** Called with the picked day as an ISO date string. */
  onValueChange: (value: string) => void;
  /** Shown in the trigger while empty — every field carries one. */
  placeholder?: string;
  /** Hidden input submitted with the form, like a native date field's. */
  name?: string;
  id?: string;
  "aria-label"?: string;
  disabled?: boolean;
  className?: string;
};

export function DatePicker({
  value,
  onValueChange,
  placeholder = "Select date",
  name,
  id,
  disabled = false,
  className,
  ...props
}: DatePickerProps & Omit<ComponentProps<"button">, "value" | "onChange" | "type">) {
  const [open, setOpen] = useState(false);
  const selected = parseISODate(value);

  const pick = (date: Date) => {
    onValueChange(formatISODate(date));
    setOpen(false);
  };

  return (
    <PopoverPrimitive.Root open={open} onOpenChange={setOpen}>
      <PopoverPrimitive.Trigger asChild>
        <button
          type="button"
          id={id}
          disabled={disabled}
          className={cn("field field--icon w-full text-left", className)}
          {...props}
        >
          <CalendarDays size={19} strokeWidth={1.7} aria-hidden="true" />
          <span className={cn("min-w-0 flex-1 truncate", !selected && "[color:var(--field-placeholder)]")}>
            {selected ? formatDisplayDate(selected) : placeholder}
          </span>
          <ChevronDown size={16} strokeWidth={2} aria-hidden="true" className="shrink-0 text-ink-3" />
        </button>
      </PopoverPrimitive.Trigger>
      {name ? <input type="hidden" name={name} value={value} /> : null}
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Content
          align="start"
          sideOffset={6}
          className="z-50 w-auto rounded-md border border-line bg-card p-3 text-ink shadow-lg outline-none"
        >
          <DayPicker
            mode="single"
            selected={selected}
            defaultMonth={selected ?? new Date()}
            weekStartsOn={1}
            onSelect={(day) => {
              if (day) pick(day);
              else setOpen(false);
            }}
            className="agri-calendar"
            components={{ Chevron: CalendarChevron }}
            classNames={{
              month_caption: "relative mb-1 flex h-9 items-center justify-center",
              caption_label: "text-[15px] font-semibold",
              nav: "absolute inset-x-0 top-0 flex items-center justify-between",
              button_previous: NAV_BUTTON,
              button_next: NAV_BUTTON,
              weekdays: "text-ink-3",
              weekday: "w-10 pb-1 text-[12px] font-semibold",
              day: "p-0.5 text-center",
              day_button:
                "flex h-9 w-9 items-center justify-center rounded-full border-0 text-[15px] font-medium outline-none transition-colors " +
                "focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-leaf-2",
            }}
          />
          <div className="mt-2 border-t border-line pt-2">
            <button
              type="button"
              className="w-full rounded-sm border-0 bg-transparent py-1.5 text-sm font-semibold text-leaf outline-none hover:bg-sprout focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-leaf-2"
              onClick={() => pick(new Date())}
            >
              Today
            </button>
          </div>
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
}
