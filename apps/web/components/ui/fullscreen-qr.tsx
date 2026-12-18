"use client";

import * as DialogPrimitive from "@radix-ui/react-dialog";
import { QRCodeSVG } from "qrcode.react";
import { X } from "lucide-react";

/**
 * Full-screen QR presentation so a guest can scan comfortably from another
 * phone. Reuses Radix Dialog for the focus trap, Escape key and close button.
 */
export function FullscreenQr({
  value,
  open,
  onOpenChange,
  title,
  subtitle,
}: {
  value: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  subtitle: string;
}) {
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-[80] bg-black/80" />
        <DialogPrimitive.Content className="fixed inset-0 z-[90] flex flex-col items-center justify-center gap-5 overflow-y-auto bg-[#fffefa] p-6 text-center text-[#13231b]">
          <DialogPrimitive.Close
            className="fixed top-4 right-4 z-10 grid size-11 cursor-pointer place-items-center rounded-full border border-[#d7e2da] bg-white text-[#13231b] transition-colors hover:border-[#3e8b59]"
            aria-label="Close full-screen QR code"
          >
            <X size={20} aria-hidden="true" />
          </DialogPrimitive.Close>
          <DialogPrimitive.Title className="m-0 text-[clamp(18px,2.4vw,26px)] font-bold tracking-[-0.03em] text-[#101d17]">
            {title}
          </DialogPrimitive.Title>
          <DialogPrimitive.Description className="m-0 text-[clamp(13px,1.6vw,16px)] text-[#68766f]">
            {subtitle}
          </DialogPrimitive.Description>
          <div className="flex aspect-square shrink-0 items-center justify-center rounded-2xl border border-[#d7e2da] bg-white p-3 shadow-[0_24px_70px_rgba(37,71,44,0.12)]">
            <QRCodeSVG
              value={value}
              size={1024}
              level="M"
              marginSize={2}
              bgColor="#ffffff"
              fgColor="#0e3a28"
              title={title}
              aria-label={title}
              style={{ width: "min(72svh, 82vw, 760px)", height: "auto", display: "block" }}
            />
          </div>
          <p className="m-0 max-w-[min(82vw,640px)] text-[12.5px] font-semibold break-words text-[#07533d]">
            {value}
          </p>
          <p className="m-0 text-[12px] text-[#68766f]">Press Esc or tap the X to close</p>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
