"use client";

/* ==========================================================================
   Shell — sidebar, top bar, live status and the mobile menu.
   Shared by every page so navigation markup lives in one place.
   ========================================================================== */

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { LogOut } from "lucide-react";

import { Icon } from "@/lib/icons";
import { PAGES, pageForPath } from "@/lib/config";
import { dayNow, stageNow } from "@/lib/time";
import { useAuth } from "@/state/auth-provider";
import { useFarm } from "@/state/farm-provider";
import { toast } from "@/lib/toast";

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
  const { settings, alerts, connected, device } = useFarm();
  const { user, signOut } = useAuth();
  const [open, setOpen] = useState(false);
  const [clock, setClock] = useState("");

  const count = alerts.filter((alert) => !alert.ack && alert.level !== "info").length;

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
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  const day = dayNow(settings.planting);
  const stage = stageNow(settings.planting);
  const sub =
    active.key === "overview"
      ? `Welcome back, ${settings.manager}. Day ${Math.max(day, 0)}, ${stage.name.toLowerCase()}.`
      : `${settings.farm}, stage ${stage.id && stage.id <= 4 ? stage.id : "–"}`;

  const statusText = device?.online
    ? "Pi live"
    : device?.last_seen
      ? "Pi offline"
      : connected
        ? "Waiting for the Pi"
        : "Pi offline";
  const statusOk = Boolean(device?.online) || (connected && !device?.last_seen);

  return (
    <div className={`app${open ? " open" : ""}`} id="app">
      <aside className="side" id="side" aria-label="Main navigation">
        <Link className="brand" href="/" aria-label="Agri-Atlas home" prefetch={false}>
          <span className="brand-mark">{BRAND_MARK}</span>
          <div>
            <div className="brand-name">
              AGRI-<span>ATLAS</span>
            </div>
            <div className="brand-sub">Farm &amp; field mapping</div>
          </div>
        </Link>
        <nav className="nav" id="nav" aria-label="Sections">
          {PAGES.filter((page) => page.key !== "users" || user?.role === "Admin").map((page) => (
            <Link
              key={page.key}
              href={page.href}
              prefetch={false}
              aria-current={page.key === active.key ? "page" : undefined}
              onClick={() => setOpen(false)}
            >
              <Icon name={page.icon} />
              <span>{page.label}</span>
              {page.key === "alerts" ? (
                <span className="badge" id="navBadge" hidden={!count}>
                  {count}
                </span>
              ) : null}
            </Link>
          ))}
        </nav>
        <div className="side-foot" id="sideFoot">
          <div className="side-account">
            Signed in as <b style={{ color: "var(--on-deep)" }}>{user?.name ?? settings.manager}</b>
            <small>{user?.role ?? "Farm member"}</small>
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
      <div className="scrim" id="scrim" onClick={() => setOpen(false)} />
      <div className="main">
        <header className="top" id="topbar">
          <button
            className="menu-btn"
            id="menuBtn"
            type="button"
            aria-label="Open menu"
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
              {sub}
            </div>
          </div>
          <div className="top-right">
            <span className="hide-sm" id="srcStatus">
              <span className={`dot ${statusOk ? "" : "crit"}`} />
              {statusText}
            </span>
            <span className="hide-sm num" id="clock">
              {clock}
            </span>
            <Link className="bell" href="/alerts" aria-label="Open alerts" prefetch={false}>
              <svg
                width="22"
                height="22"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M6 8a6 6 0 1 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
                <path d="M10.3 21a1.9 1.9 0 0 0 3.4 0" />
              </svg>
              <span className="badge" id="bellBadge" hidden={!count}>
                {count}
              </span>
            </Link>
          </div>
        </header>
        <main className="content" id="view" tabIndex={-1}>
          {children}
        </main>
      </div>
    </div>
  );
}
