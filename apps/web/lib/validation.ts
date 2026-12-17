/* ==========================================================================
   Client-side validation.

   The API validates again — this layer is for fast, specific feedback: it
   stops an invalid value before a request, keeps focus on the field that needs
   attention, and never silently turns a bad number into zero.
   ========================================================================== */

export type Errors<T extends string> = Partial<Record<T, string | null>>;

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const USERNAME = /^[A-Za-z0-9._-]{3,24}$/;
// E.164: leading +, then 7–15 digits. OpenSMS rejects national-format numbers.
const PHONE = /^\+[1-9]\d{6,14}$/;

export function text(value: FormDataEntryValue | string | null | undefined): string {
  return typeof value === "string" ? value.trim() : "";
}

export function requiredText(
  value: FormDataEntryValue | string | null | undefined,
  label: string,
  max = 120,
): string | null {
  const clean = text(value);
  if (!clean) return `${label} is required.`;
  if (clean.length > max) return `${label} must be ${max} characters or fewer.`;
  return null;
}

export function emailError(value: FormDataEntryValue | string | null | undefined, required = true): string | null {
  const clean = text(value);
  if (!clean) return required ? "Email is required." : null;
  if (clean.length > 190) return "Email must be 190 characters or fewer.";
  if (!EMAIL.test(clean)) return "Enter a valid email address.";
  return null;
}

export function phoneError(value: FormDataEntryValue | string | null | undefined): string | null {
  const clean = text(value);
  if (!clean) return "Phone number is required.";
  if (clean.length > 20) return "Phone number must be 20 characters or fewer.";
  if (!PHONE.test(clean)) return "Use international format, e.g. +250788123456.";
  return null;
}

export function usernameError(value: FormDataEntryValue | string | null | undefined): string | null {
  const clean = text(value);
  if (!clean) return "Username is required.";
  if (!USERNAME.test(clean)) return "Use 3–24 letters, numbers, dots, underscores or hyphens.";
  return null;
}

export function passwordError(value: string, min = 12): string | null {
  if (!value) return "Password is required.";
  if (value.length < min) return `Use at least ${min} characters.`;
  if (value.length > 128) return "Password must be 128 characters or fewer.";
  return null;
}

export function numberError(
  value: FormDataEntryValue | string | number | null | undefined,
  label: string,
  options: { min?: number; max?: number; integer?: boolean; required?: boolean } = {},
): string | null {
  const raw = typeof value === "number" ? String(value) : text(value);
  if (!raw) return options.required === false ? null : `${label} is required.`;
  const number = Number(raw);
  if (!Number.isFinite(number)) return `${label} must be a number.`;
  if (options.integer && !Number.isInteger(number)) return `${label} must be a whole number.`;
  if (options.min !== undefined && number < options.min) return `${label} must be at least ${options.min}.`;
  if (options.max !== undefined && number > options.max) return `${label} must be ${options.max} or less.`;
  return null;
}

export function isoDateError(value: string, label: string): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return `${label} is required.`;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(year, month - 1, day);
  const valid = date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day;
  return valid ? null : `Enter a valid ${label.toLowerCase()}.`;
}

export function maxTextError(
  value: FormDataEntryValue | string | null | undefined,
  label: string,
  max: number,
): string | null {
  const clean = text(value);
  if (clean.length > max) return `${label} must be ${max} characters or fewer.`;
  return null;
}

/** Focus the first input whose name has an error. */
export function focusFirstError(form: HTMLFormElement | null, errors: Record<string, string | null | undefined>): void {
  if (!form) return;
  const first = Object.keys(errors).find((key) => errors[key]);
  if (!first) return;
  form.querySelector<HTMLElement>(`[name="${CSS.escape(first)}"]`)?.focus();
}
