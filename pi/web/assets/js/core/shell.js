/* ==========================================================================
   Shell — sidebar, top bar, live status and the mobile menu.
   Shared by every page so navigation markup lives in one place.
   ========================================================================== */

import { PAGES, PAGE_BY_KEY } from "./config.js";
import { S, R, dayNow, stageNow, unackCount } from "./state.js";
import { ic, esc } from "./ui.js";

const BRAND_MARK = `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M12 21c-5-3-7-7-7-11 3-1 6 0 7 2 1-4 4-7 8-7 0 7-3 13-8 16Z" fill="#c9f0c4"/><path d="M12 21V12" stroke="#1b5e20" stroke-width="1.6" stroke-linecap="round"/></svg>`;

/** Paint the persistent app shell once per page load. */
export function renderShell(activeKey) {
  const active = PAGE_BY_KEY[activeKey] || PAGES[0];

  document.getElementById("side").innerHTML = `
    <a class="brand" href="/" aria-label="Agri-Atlas home">
      <span class="brand-mark">${BRAND_MARK}</span>
      <div><div class="brand-name">AGRI-<span>ATLAS</span></div><div class="brand-sub">Farm &amp; field mapping</div></div>
    </a>
    <nav class="nav" id="nav" aria-label="Sections">
      ${PAGES.map((page) => `<a href="${page.href}" ${page.key === active.key ? 'aria-current="page"' : ""}>${ic(page.icon)}<span>${page.label}</span>${page.key === "alerts" ? '<span class="badge" id="navBadge" hidden>0</span>' : ""}</a>`).join("")}
    </nav>
    <div class="side-foot" id="sideFoot"></div>`;

  document.getElementById("topbar").innerHTML = `
    <button class="menu-btn" id="menuBtn" type="button" aria-label="Open menu" aria-controls="side" aria-expanded="false">
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16"/></svg>
    </button>
    <div><h1 id="pageTitle">${esc(active.label)}</h1><div class="sub" id="pageSub"></div></div>
    <div class="top-right">
      <span class="hide-sm" id="srcStatus"></span>
      <span class="hide-sm num" id="clock"></span>
      <a class="bell" href="/alerts" aria-label="Open alerts">
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 8a6 6 0 1 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.9 1.9 0 0 0 3.4 0"/></svg>
        <span class="badge" id="bellBadge" hidden>0</span>
      </a>
    </div>`;

  document.title = `${active.label} — Agri-Atlas`;
  renderChrome(active.key);
}

/** Update the parts of the shell that change with live data. */
export function renderChrome(activeKey) {
  const page = PAGE_BY_KEY[activeKey] || PAGES[0];
  const count = unackCount();

  const navBadge = document.getElementById("navBadge");
  if (navBadge) {
    navBadge.hidden = !count;
    navBadge.textContent = count;
  }

  const bellBadge = document.getElementById("bellBadge");
  if (bellBadge) {
    bellBadge.hidden = !count;
    bellBadge.textContent = count;
  }

  const status = document.getElementById("srcStatus");
  if (status) {
    const level = S.settings.source === "mock" ? (R.source.ok ? "warn" : "crit") : (R.source.ok ? "" : "crit");
    const text = S.settings.source === "mock" ? "Simulator" : R.wsOpen ? "Pi live" : R.source.ok ? "Pi connected" : "Pi offline";
    status.innerHTML = `<span class="dot ${level}"></span>${text}`;
  }

  const foot = document.getElementById("sideFoot");
  if (foot) foot.innerHTML = `Signed in as <b style="color:#fff">${esc(S.settings.manager)}</b><br>Kinigi module v2`;

  const sub = document.getElementById("pageSub");
  if (sub) {
    const stage = stageNow();
    sub.textContent = page.key === "overview"
      ? `Welcome back, ${S.settings.manager}. Day ${Math.max(dayNow(), 0)}, ${stage.name.toLowerCase()}.`
      : `${S.settings.farm}, stage ${stage.id && stage.id <= 4 ? stage.id : "–"}`;
  }

  tickClock();
}

/** Wire the menu, scrim and clock. Safe to call once per page load. */
export function bindShell() {
  const app = document.getElementById("app");
  const menu = document.getElementById("menuBtn");
  const scrim = document.getElementById("scrim");

  const closeMenu = () => {
    app.classList.remove("open");
    if (menu) menu.setAttribute("aria-expanded", "false");
  };

  if (menu) {
    menu.addEventListener("click", () => {
      const open = app.classList.toggle("open");
      menu.setAttribute("aria-expanded", String(open));
    });
  }
  if (scrim) scrim.addEventListener("click", closeMenu);
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closeMenu();
  });

  setInterval(tickClock, 15000);
}

export function tickClock() {
  const el = document.getElementById("clock");
  if (!el) return;
  const now = new Date();
  el.textContent = now.toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" }) + ", " + now.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}
