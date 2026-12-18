"use client";

import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";

import { AppShell } from "@/components/shell";
import { DashboardSkeleton, SessionSkeleton } from "@/components/skeletons";
import { StatusScreen } from "@/components/status-screen";
import { PAGES } from "@/lib/config";
import { FarmProvider } from "@/state/farm-provider";
import { AuthProvider, useAuth } from "@/state/auth-provider";

const AUTH_PATHS = new Set(["/auth/sign-in", "/auth/create-account", "/auth/forgot-password", "/auth/reset-password"]);

/**
 * Public pages, rendered bare: no session, no app shell. "/" is the exported
 * index.html (the landing page) and /landing is its old alias.
 */
const PUBLIC_PATHS = new Set(["/", "/landing", "/guest", "/share/link"]);

/** Where a signed-in user belongs: the dashboard home. */
const DASHBOARD_HOME = "/overview";

/**
 * Routes that still build but are not part of the current farming stage
 * (inventory/stock and team management). No nav entry points at them; visiting
 * one lands on the overview instead. Farm settings stays available to every
 * signed-in role (Viewers are read-only through the API).
 */
const HIDDEN_PATHS = new Set(["/stock", "/users"]);

/** Every route the app owns; anything else is rendered as the not-found page. */
const KNOWN_PATHS = new Set([
  ...PUBLIC_PATHS,
  ...AUTH_PATHS,
  ...PAGES.map((page) => page.href),
  ...HIDDEN_PATHS,
]);

/** Automatic retries after a failed session check, and the wait between them. */
const AUTO_RETRIES = 3;
const AUTO_RETRY_SECONDS = 5;

/** Heading (and tab title) for the unreachable-server screen. */
const SERVER_ERROR_TITLE = "Can't reach the farm server";

/**
 * Keep the tab title on `title` while the caller is mounted.
 *
 * Setting `document.title` once is not enough — Next.js owns the <title>
 * element and its metadata commit overwrites a direct assignment — but
 * rendering our own <title> leaves two of them in the head. So the value is
 * re-asserted whenever the head changes, and the write is skipped when it
 * already matches, which keeps the observer from looping.
 */
function useDocumentTitle(title: string | null) {
  useEffect(() => {
    if (!title) return;
    const apply = () => {
      if (document.title !== title) document.title = title;
    };
    apply();
    const observer = new MutationObserver(apply);
    observer.observe(document.head, { childList: true, subtree: true, characterData: true });
    return () => observer.disconnect();
  }, [title]);
}

function ServerDownScreen(props: { countdown: number; retrying: boolean; onRetry: () => void }) {
  useDocumentTitle(`${SERVER_ERROR_TITLE} — Agri-Atlas`);
  return (
    <StatusScreen
      state="error"
      title={SERVER_ERROR_TITLE}
      description="Check that the greenhouse server is powered and on the same network, then try again."
      countdown={props.countdown}
      retrying={props.retrying}
      onRetry={props.onRetry}
    />
  );
}

export function RouteFrame({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const path = (pathname ?? "/").replace(/\/+$/, "") || "/";

  // Public pages are rendered without the session machinery: mounting
  // AuthProvider would fetch /api/auth/session on a page that can never use
  // the answer, and its failure ("Can't reach the farm server.") would run the
  // dashboard's error/redirect effects underneath the landing page.
  if (PUBLIC_PATHS.has(path)) {
    return <>{children}</>;
  }

  // Unknown routes render the standalone not-found page (app/not-found.tsx):
  // no session check, no shell and no redirect to sign-in.
  if (!KNOWN_PATHS.has(path)) {
    return <>{children}</>;
  }

  return (
    <AuthProvider>
      <RouteContent>{children}</RouteContent>
    </AuthProvider>
  );
}

function RouteContent({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { ready, user, error, refresh } = useAuth();
  const path = (pathname ?? "/").replace(/\/+$/, "") || "/";
  const authRoute = AUTH_PATHS.has(path);

  const [retrying, setRetrying] = useState(false);
  const [attempts, setAttempts] = useState(0);
  const [countdown, setCountdown] = useState(0);
  const retryingRef = useRef(false);

  const retry = useCallback(async () => {
    if (retryingRef.current) return;
    retryingRef.current = true;
    setRetrying(true);
    try {
      await refresh();
    } catch {
      // The error screen stays; the effect below schedules the next attempt.
    } finally {
      retryingRef.current = false;
      setRetrying(false);
    }
  }, [refresh]);

  const manualRetry = useCallback(() => {
    setAttempts(0);
    void retry();
  }, [retry]);

  useEffect(() => {
    if (!ready) return;
    if (authRoute && user) router.replace(DASHBOARD_HOME);
    else if (!authRoute && !user && !error) router.replace("/auth/sign-in/");
  }, [authRoute, error, ready, router, user]);

  useEffect(() => {
    if (!ready || authRoute || !user) return;
    if (HIDDEN_PATHS.has(path)) router.replace(DASHBOARD_HOME);
  }, [authRoute, path, ready, router, user]);

  // A fresh failure restarts the retry budget.
  useEffect(() => {
    if (error) setAttempts(0);
  }, [error]);

  // Retry on a timer instead of leaving the user at a dead end, then stop so a
  // down server is not polled from every open tab.
  useEffect(() => {
    if (!error || retrying || attempts >= AUTO_RETRIES) {
      setCountdown(0);
      return;
    }
    setCountdown(AUTO_RETRY_SECONDS);
    const tick = window.setInterval(() => setCountdown((left) => (left > 1 ? left - 1 : 0)), 1000);
    const fire = window.setTimeout(() => {
      setAttempts((done) => done + 1);
      void retry();
    }, AUTO_RETRY_SECONDS * 1000);
    return () => {
      window.clearInterval(tick);
      window.clearTimeout(fire);
    };
  }, [attempts, error, retry, retrying]);

  if (authRoute) {
    if (ready && user) {
      return <SessionSkeleton />;
    }
    if (error) {
      return <ServerDownScreen countdown={countdown} retrying={retrying} onRetry={manualRetry} />;
    }
    return (
      <>
        <a className="skip-link" href="#auth-main">
          Skip to form
        </a>
        {children}
      </>
    );
  }

  if (!ready || !user) {
    if (error) {
      return <ServerDownScreen countdown={countdown} retrying={retrying} onRetry={manualRetry} />;
    }
    return <SessionSkeleton />;
  }

  // Hidden routes are never rendered: the effect above sends the browser to
  // the overview, and this keeps the retired page from flashing first.
  if (HIDDEN_PATHS.has(path)) {
    return (
      <div className="content">
        <DashboardSkeleton />
      </div>
    );
  }

  return (
    <>
      <a className="skip-link" href="#view">
        Skip to content
      </a>
      <FarmProvider>
        <AppShell>{children}</AppShell>
      </FarmProvider>
      <noscript>
        <p className="empty">This dashboard needs JavaScript to show live readings.</p>
      </noscript>
    </>
  );
}
