/* ==========================================================================
   Toast — a single transient status line, same look as the old dashboard.
   ========================================================================== */

export function toast(message: string) {
  if (typeof document === "undefined") return;
  const el = document.createElement("div");
  el.className = "toast";
  el.setAttribute("role", "status");
  el.setAttribute("aria-live", "polite");
  el.textContent = message;
  document.body.appendChild(el);
  window.setTimeout(() => el.remove(), 2200);
}
