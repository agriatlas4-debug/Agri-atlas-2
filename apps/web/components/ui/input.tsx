import type { LucideIcon } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";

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
 *
 * `children` (only with an `icon`) render after the input, inside the
 * `.field` box: the password fields use them for the show/hide toggle.
 * Every field takes an `icon` and a `placeholder`.
 */
export function Input({
  className,
  icon: LeadingIcon,
  children,
  ref,
  ...props
}: ComponentProps<"input"> & { icon?: LucideIcon; children?: ReactNode }) {
  if (!LeadingIcon) {
    return <input ref={ref} className={cn("field", className)} {...props} />;
  }

  return (
    <span className={cn("field field--icon", className)}>
      <LeadingIcon size={19} strokeWidth={1.7} aria-hidden="true" />
      <input ref={ref} {...props} />
      {children}
    </span>
  );
}
