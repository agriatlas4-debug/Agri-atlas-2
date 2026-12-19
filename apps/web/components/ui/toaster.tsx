"use client";

import { Toaster as SonnerToaster } from "sonner";

/**
 * App-wide Sonner toast viewport (bottom-right). Alert toasts add the
 * `.alert-item` classes and pick up the dashboard tokens from components.css.
 */
export function Toaster() {
  return (
    <SonnerToaster
      className="agri-toaster"
      position="bottom-right"
      closeButton
      gap={8}
      visibleToasts={3}
      offset={{ right: 20, bottom: "calc(20px + env(safe-area-inset-bottom, 0px))" }}
      mobileOffset={{
        left: 12,
        right: 12,
        bottom: "calc(12px + env(safe-area-inset-bottom, 0px))",
      }}
      toastOptions={{
        duration: 2600,
        classNames: {
          toast: "agri-toast",
          title: "agri-toast-title",
          description: "agri-toast-desc",
        },
      }}
    />
  );
}
