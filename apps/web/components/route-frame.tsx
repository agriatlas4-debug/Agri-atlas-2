"use client";

import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";

import { AppShell } from "@/components/shell";
import { StatusScreen } from "@/components/status-screen";
import { FarmProvider } from "@/state/farm-provider";
import { AuthProvider, useAuth } from "@/state/auth-provider";

const AUTH_PATHS = new Set(["/sign-in", "/create-account", "/forgot-password", "/reset-password"]);

/** Public marketing page: rendered bare, no session, no app shell. */
const PUBLIC_PATHS = new Set(["/landing"]);

/**
 * Routes that still build but are not part of the product any more. No nav
 * entry points at them; visiting one lands on the overview instead.
 */
const HIDDEN_PATHS = new Set(["/stock"]);

/** Automatic retries after a failed session check, and the wait between them. */
const AUTO_RETRIES = 3;
const AUTO_RETRY_SECONDS = 5;

/** Heading (and tab title) for the unreachable-server screen. */
const SERVER_ERROR_TITLE = "Can't reach the farm server";

export function RouteFrame({ children }: { children: ReactNode }) {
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
  const publicRoute = PUBLIC_PATHS.has(path);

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
    if (authRoute && user) router.replace("/");
    else if (!authRoute && !publicRoute && !user && !error) router.replace("/sign-in/");
  }, [authRoute, error, publicRoute, ready, router, user]);

  useEffect(() => {
    if (!ready || authRoute || !user) return;
    if (HIDDEN_PATHS.has(path) || (path === "/users" && user.role !== "Admin")) router.replace("/");
  }, [authRoute, path, ready, router, user]);

  // A fresh failure restarts the retry budget.
  useEffect(() => {
    if (error) setAttempts(0);
  }, [error]);

  // While the error screen is up, the tab must not keep the underlying page's
  // title (e.g. "Overview — Agri-Atlas"); restore it once the error clears.
  useEffect(() => {
    if (!error) return;
    const previous = document.title;
    document.title = `${SERVER_ERROR_TITLE} — Agri-Atlas`;
    return () => {
      document.title = previous;
    };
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

  if (publicRoute) {
    return <>{children}</>;
  }

  if (authRoute) {
    if (ready && user) {
      return (
        <StatusScreen
          state="loading"
          title="Opening your dashboard…"
          description="Loading your greenhouse data."
        />
      );
    }
    if (error) {
      return (
        <StatusScreen
          state="error"
          title={SERVER_ERROR_TITLE}
          description="Check that the greenhouse server is powered and on the same network, then try again."
          countdown={countdown}
          retrying={retrying}
          onRetry={manualRetry}
        />
      );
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
      return (
        <StatusScreen
          state="error"
          title={SERVER_ERROR_TITLE}
          description="Check that the greenhouse server is powered and on the same network, then try again."
          countdown={countdown}
          retrying={retrying}
          onRetry={manualRetry}
        />
      );
    }
    return (
      <StatusScreen
        state="loading"
        title="Checking your session…"
        description="One moment while we confirm your sign-in."
      />
    );
  }

  // Hidden routes are never rendered: the effect above sends the browser to
  // the overview, and this keeps the retired page from flashing first.
  if (HIDDEN_PATHS.has(path)) {
    return (
      <StatusScreen
        state="loading"
        title="Opening your dashboard…"
        description="Loading your greenhouse data."
      />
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
