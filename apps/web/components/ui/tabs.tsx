"use client";

import { createContext, useContext, useId, useState, type ComponentProps, type KeyboardEvent, type ReactNode } from "react";

import { cn } from "@/lib/utils";

/* ==========================================================================
   Tabs - a small accessible tab set for page sections.
   Styling follows ToggleGroup (segmented control) so the dashboard keeps one
   control language. Keyboard: Left/Right/Home/End move between tabs.
   ========================================================================== */

type TabsContextValue = {
  value: string;
  setValue: (value: string) => void;
  baseId: string;
};

const TabsContext = createContext<TabsContextValue | null>(null);

function useTabs() {
  const context = useContext(TabsContext);
  if (!context) throw new Error("Tabs components must be used inside <Tabs>");
  return context;
}

export function Tabs({
  defaultValue,
  value: controlledValue,
  onValueChange,
  className,
  children,
  ...props
}: ComponentProps<"div"> & {
  defaultValue?: string;
  value?: string;
  onValueChange?: (value: string) => void;
}) {
  const [uncontrolled, setUncontrolled] = useState(defaultValue ?? "");
  const value = controlledValue ?? uncontrolled;
  const setValue = (next: string) => {
    if (controlledValue === undefined) setUncontrolled(next);
    onValueChange?.(next);
  };
  const baseId = useId();
  return (
    <TabsContext.Provider value={{ value, setValue, baseId }}>
      <div className={cn("grid gap-5", className)} {...props}>
        {children}
      </div>
    </TabsContext.Provider>
  );
}

export function TabsList({ className, children, ...props }: ComponentProps<"div">) {
  return (
    <div
      role="tablist"
      className={cn(
        "inline-flex max-w-full flex-wrap overflow-hidden rounded-md border border-line bg-card",
        className,
      )}
      {...props}
    >
      {children}
    </div>
  );
}

export function TabsTrigger({
  value,
  className,
  children,
  onClick,
  onKeyDown,
  ...props
}: ComponentProps<"button"> & { value: string }) {
  const tabs = useTabs();
  const active = tabs.value === value;
  const tabId = `${tabs.baseId}-tab-${value}`;
  const panelId = `${tabs.baseId}-panel-${value}`;

  const moveFocus = (event: KeyboardEvent<HTMLButtonElement>) => {
    const list = event.currentTarget.closest('[role="tablist"]');
    if (!list || !["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const triggers = Array.from(list.querySelectorAll<HTMLButtonElement>('[role="tab"]')).filter(
      (trigger) => !trigger.hasAttribute("disabled"),
    );
    if (!triggers.length) return;
    const current = triggers.indexOf(event.currentTarget);
    const nextIndex =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? triggers.length - 1
          : (current + (event.key === "ArrowRight" ? 1 : -1) + triggers.length) % triggers.length;
    triggers[nextIndex]?.focus();
    triggers[nextIndex]?.click();
  };

  return (
    <button
      type="button"
      role="tab"
      id={tabId}
      aria-selected={active}
      aria-controls={panelId}
      tabIndex={active ? 0 : -1}
      data-state={active ? "active" : "inactive"}
      onClick={(event) => {
        tabs.setValue(value);
        onClick?.(event);
      }}
      onKeyDown={(event) => {
        moveFocus(event);
        onKeyDown?.(event);
      }}
      className={cn(
        "inline-flex min-h-12 cursor-pointer items-center justify-center gap-2 border-0 bg-card px-5 py-3 text-sm font-semibold whitespace-nowrap text-ink-2",
        "hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-leaf-2",
        "data-[state=active]:bg-leaf data-[state=active]:text-on-leaf",
        "[&:not(:first-child)]:border-l [&:not(:first-child)]:border-line",
        className,
      )}
      {...props}
    >
      {children}
    </button>
  );
}

export function TabsContent({
  value,
  className,
  children,
  ...props
}: ComponentProps<"div"> & { value: string; children?: ReactNode }) {
  const tabs = useTabs();
  const active = tabs.value === value;
  return (
    <div
      role="tabpanel"
      id={`${tabs.baseId}-panel-${value}`}
      aria-labelledby={`${tabs.baseId}-tab-${value}`}
      hidden={!active}
      className={cn(active && "block", className)}
      {...props}
    >
      {active ? children : null}
    </div>
  );
}
