import type { ComponentProps } from "react";

import { fieldBox } from "@/components/ui/field";
import { cn } from "@/lib/utils";

/**
 * The dashboard's text input — the only way a field should be drawn.
 *
 * It composes `fieldBox`, which `ui/select.tsx` uses too, so an input and a
 * dropdown sitting side by side are the same height, width and focus ring by
 * construction rather than by matching numbers in two places.
 */
export function Input({ className, ...props }: ComponentProps<"input">) {
  return <input className={cn(fieldBox, className)} {...props} />;
}
