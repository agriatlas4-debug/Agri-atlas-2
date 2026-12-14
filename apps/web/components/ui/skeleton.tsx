import type { ComponentProps } from "react";

import { cn } from "@/lib/utils";

/**
 * Loading placeholder. The dashboard hides a value, never a whole card, so the
 * default is a short text bar; pass `className` to size it against the value it
 * stands in for.
 *
 * Motion respects `prefers-reduced-motion`.
 */
export function Skeleton({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      aria-hidden="true"
      className={cn("h-4 w-full animate-pulse rounded-sm bg-sprout motion-reduce:animate-none", className)}
      {...props}
    />
  );
}
