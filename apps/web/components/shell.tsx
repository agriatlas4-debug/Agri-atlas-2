"use client";

/* ==========================================================================
   Shell — sidebar, top bar, live status and the mobile menu.
   Shared by every page so navigation markup lives in one place.
   ========================================================================== */

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { LogOut, X } from "lucide-react";

import { AlertsBell } from "@/components/alerts-bell";
import { DashboardSkeleton } from "@/components/skeletons";
import { Skeleton } from "@/components/ui/skeleton";
import { Icon } from "@/lib/icons";
import { PAGES, pageForPath } from "@/lib/config";
import { dayNow, stageNow } from "@/lib/time";
import { useAuth } from "@/state/auth-provider";
import { useFarm } from "@/state/farm-provider";
import { toast } from "@/lib/toast";

function initialsFor(value: string): string {
  const parts = value.trim().split(/\s+/).filter(Boolean);
  const firstPart = parts[0];
  if (!firstPart) return "?";
  const lastPart = parts[parts.length - 1];
  const first = Array.from(firstPart)[0] ?? "";
  const last = lastPart && lastPart !== firstPart ? (Array.from(lastPart)[0] ?? "") : "";
  return (last ? `${first}${last}` : Array.from(firstPart).slice(0, 2).join("")).toUpperCase();
}

const BRAND_MARK = (
  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
    <path
      d="M12 21c-5-3-7-7-7-11 3-1 6 0 7 2 1-4 4-7 8-7 0 7-3 13-8 16Z"
      fill="var(--forest)"
    />
    <path d="M12 21V12" stroke="var(--lime)" strokeWidth="1.6" strokeLinecap="round" />
  </svg>
);

export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const active = pageForPath(pathname);
  const { ready, settings, connected, device } = useFarm();
  const { user, signOut } = useAuth();
  const [open, setOpen] = useState(false);
  const [clock, setClock] = useState("");
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    document.title = `${active.label} — Agri-Atlas`;
  }, [active.label]);

  useEffect(() => {
    const tick = () => {
      const now = new Date();
      setClock(
        now.toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" }) +
          ", " +
          now.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
      );
    };
    tick();
    const timer = window.setInterval(tick, 15000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!open) return;

    // Drawer open: keep the page behind from scrolling, move focus into the
    // drawer, close on Escape and hand focus back to the menu trigger.
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const frame = window.requestAnimationFrame(() => closeButtonRef.current?.focus());

    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setOpen(false);
      window.requestAnimationFrame(() => menuButtonRef.current?.focus());
    };
    document.addEventListener("keydown", onKey);

    // Rotating to a wide layout retires the drawer state.
    const desktop = window.matchMedia("(min-width: 901px)");
    const onBreakpoint = (event: MediaQueryListEvent) => {
      if (event.matches) setOpen(false);
    };
    desktop.addEventListener("change", onBreakpoint);

    return () => {
      window.cancelAnimationFrame(frame);
      document.removeEventListener("keydown", onKey);
      desktop.removeEventListener("change", onBreakpoint);
      document.body.style.overflow = previousOverflow;
    };
  }, [open]);

  const closeMenu = () => {
    setOpen(false);
    window.requestAnimationFrame(() => menuButtonRef.current?.focus());
  };

  const day = dayNow(settings.planting);
  const stage = stageNow(settings.planting);
  const sub =
    active.key === "overview"
      ? `Welcome back, ${settings.manager}. Day ${Math.max(day, 0)}, ${stage.name.toLowerCase()}.`
      : `${settings.farm}, stage ${stage.id && stage.id <= 4 ? stage.id : "–"}`;

  const statusText = device?.online
    ? "Board live"
    : device?.last_seen
      ? "Board offline"
      : connected
        ? "Waiting for the board"
        : "Board offline";
  const statusOk = Boolean(device?.online) || (connected && !device?.last_seen);
  const accountName = user?.name?.trim() || user?.username.trim() || settings.manager.trim() || "Farm member";

  return (
    <div className={`app${open ? " open" : ""}`} id="app">
      <aside className="side" id="side" aria-label="Main navigation">
        <div className="side-head">
          <Link className="brand" href="/overview" aria-label="Agri-Atlas dashboard" prefetch={false}>
            <span className="brand-mark">{BRAND_MARK}</span>
            <div>
              <div className="brand-name">
                AGRI-<span>ATLAS</span>
              </div>
              <div className="brand-sub">Farm &amp; field mapping</div>
            </div>
          </Link>
          <button
            ref={closeButtonRef}
            className="side-close"
            type="button"
            aria-label="Close menu"
            onClick={closeMenu}
          >
            <X size={18} strokeWidth={1.9} aria-hidden="true" />
          </button>
        </div>
        <nav className="nav" id="nav" aria-label="Sections">
          {PAGES.map((page) => (
            <Link
              key={page.key}
              href={page.href}
              prefetch={false}
              aria-current={page.key === active.key ? "page" : undefined}
              onClick={() => setOpen(false)}
            >
              <Icon name={page.icon} />
              <span>{page.label}</span>
            </Link>
          ))}
        </nav>
        <div className="side-foot" id="sideFoot">
          <div className="side-account">
            <span className="side-avatar" aria-hidden="true">
              {initialsFor(accountName)}
            </span>
            <span className="side-account-copy">
              <b style={{ color: "var(--on-deep)" }}>{accountName}</b>
              <small>{user?.role ?? "Farm member"}</small>
            </span>
          </div>
          <button
            className="side-logout"
            type="button"
            onClick={() => void signOut().catch((error: unknown) => toast(error instanceof Error ? error.message : "Could not sign out"))}
          >
            <LogOut size={15} strokeWidth={1.8} aria-hidden="true" />
            Sign out
          </button>
        </div>
      </aside>
      <div className="scrim" id="scrim" aria-hidden="true" onClick={closeMenu} />
      <div className="main" id="main" inert={open ? true : undefined}>
        <header className="top" id="topbar">
          <button
            ref={menuButtonRef}
            className="menu-btn"
            id="menuBtn"
            type="button"
            aria-label={open ? "Close menu" : "Open menu"}
            aria-controls="side"
            aria-expanded={open}
            onClick={() => setOpen((value) => !value)}
          >
            <svg
              width="22"
              height="22"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              aria-hidden="true"
            >
              <path d="M4 7h16M4 12h16M4 17h16" />
            </svg>
          </button>
          <div>
            <h1 id="pageTitle">{active.label}</h1>
            <div className="sub" id="pageSub">
              {ready ? sub : <Skeleton className="h-3.5 w-44" />}
            </div>
          </div>
          <div className="top-right">
            <AlertsBell />
            <span className="hide-sm" id="srcStatus">
              <span className={`dot ${statusOk ? "" : "crit"}`} />
              {statusText}
            </span>
            <span className="hide-sm num" id="clock">
              {clock}
            </span>
          </div>
        </header>
        <main className="content" id="view" tabIndex={-1}>
          {ready ? children : <DashboardSkeleton />}
        </main>
      </div>
    </div>
  );
}
