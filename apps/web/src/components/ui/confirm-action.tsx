"use client";

import type { ReactNode } from "react";

import { Button, type ButtonProps } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";

/**
 * A destructive action behind a confirmation.
 *
 * The old dashboard removed stock and users on a single tap, which is easy to
 * hit by accident on a phone in the tunnel. Radix Dialog handles the focus
 * trap, Escape and focus return; nothing animates.
 */
export function ConfirmAction({
  label,
  title,
  description,
  confirmLabel = "Remove",
  onConfirm,
  variant = "ghost",
  size = "sm",
  icon,
  disabled,
  busy = false,
}: {
  label: ReactNode;
  title: string;
  description: string;
  confirmLabel?: string;
  onConfirm: () => void | Promise<void>;
  variant?: ButtonProps["variant"];
  size?: ButtonProps["size"];
  icon?: ReactNode;
  disabled?: boolean;
  /** Show the shared `aria-busy` spinner on the trigger while the action runs. */
  busy?: boolean;
}) {
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button variant={variant} size={size} disabled={disabled || busy} aria-busy={busy}>
          {busy ? null : icon}
          {label}
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>{description}</DialogDescription>
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="default">Cancel</Button>
          </DialogClose>
          <DialogClose asChild>
            <Button variant="destructive" onClick={() => void onConfirm()}>
              {confirmLabel}
            </Button>
          </DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
