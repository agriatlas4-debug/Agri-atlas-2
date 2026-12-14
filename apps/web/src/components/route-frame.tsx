"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect, type ReactNode } from "react";

import { AppShell } from "@/components/shell";
import { FarmProvider } from "@/state/farm-provider";
import { AuthProvider, useAuth } from "@/state/auth-provider";

const AUTH_PATHS = new Set(["/sign-in", "/create-account"]);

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

  useEffect(() => {
    if (!ready) return;
    if (authRoute && user) router.replace("/");
    else if (!authRoute && !user && !error) router.replace("/sign-in/");
  }, [authRoute, error, ready, router, user]);

  useEffect(() => {
    if (ready && !authRoute && path === "/users" && user?.role !== "Admin") router.replace("/");
  }, [authRoute, path, ready, router, user]);

  if (authRoute) {
    if (ready && user) return <div className="auth-check" role="status">Opening your dashboard…</div>;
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
    return (
      <div className="auth-check" role="status" aria-live="polite">
        {error ? (
          <>
            <p>{error}</p>
            <button type="button" onClick={() => void refresh().catch(() => undefined)}>
              Try again
            </button>
          </>
        ) : (
          "Checking your session…"
        )}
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
