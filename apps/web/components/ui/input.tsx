import type { LucideIcon } from "lucide-react";
import type { ComponentProps } from "react";

import { cn } from "@/lib/utils";

/**
 * The dashboard's text input.
 *
 * It wears `.field` (styles/components.css), the single input style in the
 * product — the same class the select trigger and the auth fields use, so an
 * input and a dropdown in one form row cannot drift apart.
 *
 * Pass `icon` for the leading glyph the auth fields have (they use the same
 * lucide set, at the same weight). `className` is for layout only — width,
 * grid column — never for colour or size.
 */
export function Input({
  className,
  icon: LeadingIcon,
  ...props
}: ComponentProps<"input"> & { icon?: LucideIcon }) {
  if (!LeadingIcon) {
    return <input className={cn("field", className)} {...props} />;
  }

  return (
    <span className={cn("field field--icon", className)}>
      <LeadingIcon size={19} strokeWidth={1.7} aria-hidden="true" />
      <input {...props} />
    </span>
  );
}
