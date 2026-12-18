"use client";

import * as DialogPrimitive from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import type { ComponentProps } from "react";

import { cn } from "@/lib/utils";

/**
 * Slide-over panel anchored to the right edge, for forms that should come
 * from the side instead of redirecting or taking over the page (Settings).
 * Built on the same Radix Dialog primitive as the modal, so focus trap, ESC
 * and focus return behave identically; decisions still use the centered
 * modal (ui/dialog.tsx). Entrance animation: `.sheet-panel` in
 * styles/components.css.
 */
export const Sheet = DialogPrimitive.Root;
export const SheetTrigger = DialogPrimitive.Trigger;
export const SheetClose = DialogPrimitive.Close;

export function SheetContent({
  className,
  children,
  ...props
}: ComponentProps<typeof DialogPrimitive.Content>) {
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className="sheet-overlay fixed inset-0 z-40 bg-black/45" />
      <DialogPrimitive.Content
        className={cn(
          "sheet-panel fixed top-0 right-0 z-50 flex h-dvh w-[min(92vw,460px)] flex-col",
          "border-l border-line bg-card shadow-tile",
          className,
        )}
        {...props}
      >
        {children}
        <DialogPrimitive.Close
          aria-label="Close panel"
          className="absolute top-2.5 right-2.5 inline-flex size-11 cursor-pointer items-center justify-center rounded-md border-0 bg-transparent text-ink-2 transition-colors hover:bg-black/5 hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-leaf-2"
        >
          <X size={18} strokeWidth={1.9} aria-hidden="true" />
        </DialogPrimitive.Close>
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  );
}

export function SheetHeader({ className, ...props }: ComponentProps<"div">) {
  return <div className={cn("border-b border-line pt-5 pr-14 pb-4 pl-5", className)} {...props} />;
}

export function SheetTitle({ className, ...props }: ComponentProps<typeof DialogPrimitive.Title>) {
  return <DialogPrimitive.Title className={cn("m-0 text-base font-bold", className)} {...props} />;
}

export function SheetDescription({ className, ...props }: ComponentProps<typeof DialogPrimitive.Description>) {
  return <DialogPrimitive.Description className={cn("mt-1.5 text-[13px] text-ink-2", className)} {...props} />;
}

export function SheetBody({ className, ...props }: ComponentProps<"div">) {
  return <div className={cn("flex-1 overflow-y-auto px-5 py-4", className)} {...props} />;
}

export function SheetFooter({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      className={cn("flex flex-wrap items-center justify-end gap-2 border-t border-line px-5 py-4", className)}
      {...props}
    />
  );
}
