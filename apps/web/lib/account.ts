/* ==========================================================================
   Account display helpers — shared by the dashboard shell and the public
   landing header so a signed-in visitor sees the same avatar in both places.
   ========================================================================== */

export interface AccountLike {
  name?: unknown;
  username?: unknown;
  email?: unknown;
}

/** Guest and Viewer accounts are read-only: the API rejects their writes. */
export function isReadOnlyRole(role: string | null | undefined): boolean {
  return role === "Viewer" || role === "Guest";
}

const MAX_NAME = 120;

function clean(value: unknown): string {
  return typeof value === "string" ? value.trim().slice(0, MAX_NAME) : "";
}

/** Display name for an account: full name, then username, then fallback. */
export function accountName(user: AccountLike | null | undefined, fallback = "Farm member"): string {
  return clean(user?.name) || clean(user?.username) || clean(fallback) || "Farm member";
}

/** Up to two initials for an avatar circle (unicode-safe). */
export function initialsFor(value: string): string {
  const parts = value.trim().split(/\s+/).filter(Boolean);
  const firstPart = parts[0];
  if (!firstPart) return "?";
  const lastPart = parts[parts.length - 1];
  const first = Array.from(firstPart)[0] ?? "";
  const last = lastPart && lastPart !== firstPart ? (Array.from(lastPart)[0] ?? "") : "";
  return (last ? `${first}${last}` : Array.from(firstPart).slice(0, 2).join("")).toUpperCase();
}
