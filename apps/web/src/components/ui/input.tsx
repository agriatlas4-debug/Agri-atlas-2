import type { ComponentProps } from "react";

import { cn } from "@/lib/utils";

/** Text input matching the old `.inp` field style. */
export function Input({ className, ...props }: ComponentProps<"input">) {
  return (
    <input
      className={cn(
        "min-w-0 rounded-sm border border-line bg-bg px-2.5 py-2 font-medium text-ink",
        "focus:outline-2 focus:outline-offset-0 focus:outline-leaf-2",
        className,
      )}
      {...props}
    />
  );
}
