/* ==========================================================================
   Refresh bus — lets the data layer ask the current page to re-render
   without importing the page itself.
   ========================================================================== */

let handler = () => {};

export function setRefresher(fn) {
  handler = typeof fn === "function" ? fn : () => {};
}

export function refresh(soft = true) {
  handler(soft);
}
