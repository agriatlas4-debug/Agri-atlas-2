"use client";

import { Eye, EyeOff, LockKeyhole } from "lucide-react";
import { useState, type ComponentProps } from "react";

import { Input } from "@/components/ui/input";

/**
 * Password field: the product's `.field` box with a leading lock glyph and a
 * show/hide toggle, matching the auth screens. Use it anywhere a password is
 * entered in the dashboard (never a raw `<input type="password">`).
 */
export function PasswordInput({ ...props }: Omit<ComponentProps<"input">, "type">) {
  const [visible, setVisible] = useState(false);

  return (
    <Input {...props} type={visible ? "text" : "password"} icon={LockKeyhole}>
      <button
        type="button"
        aria-label={visible ? "Hide password" : "Show password"}
        aria-pressed={visible}
        className="inline-flex h-9 w-9 shrink-0 appearance-none items-center justify-center border-0 bg-transparent p-0 text-ink-3 outline-none hover:bg-transparent focus:outline-none focus-visible:outline-none"
        onClick={() => setVisible((current) => !current)}
      >
        {visible ? (
          <EyeOff size={19} strokeWidth={1.7} aria-hidden="true" />
        ) : (
          <Eye size={19} strokeWidth={1.7} aria-hidden="true" />
        )}
      </button>
    </Input>
  );
}
