"use client";

import { Compass, RotateCcw, ServerOff } from "lucide-react";
import Link from "next/link";

import { Brand } from "@/components/brand";
import { Button } from "@/components/ui/button";

interface StatusScreenProps {
  state: "loading" | "error" | "not-found";
  title: string;
  description: string;
  /** Seconds until the next automatic retry; 0 hides the line. */
  countdown?: number;
  retrying?: boolean;
  onRetry?: () => void;
}

/**
 * Full-page state shown while the session is checked, when the API cannot
 * be reached and when a route does not exist. Same lockup as the auth pages,
 * one action, no decoration: the page should read "this product, waiting"
 * rather than "crashed tab".
 */
export function StatusScreen({ state, title, description, countdown = 0, retrying = false, onRetry }: StatusScreenProps) {
  const failed = state === "error";
  const missing = state === "not-found";

  return (
    <div className="status-page">
      <header className="status-brand">
        <Brand />
      </header>

      <main className="status-main">
        <div className="status-panel" role={failed ? "alert" : "status"} aria-live="polite">
          <span className="status-icon" aria-hidden="true">
            {failed ? (
              <ServerOff size={24} strokeWidth={1.7} />
            ) : missing ? (
              <Compass size={24} strokeWidth={1.7} />
            ) : (
              <span className="status-spinner" />
            )}
          </span>

          <h1 className="status-title">{title}</h1>
          <p className="status-body">{description}</p>

          {failed ? (
            <Button className="status-action" variant="primary" onClick={onRetry} disabled={retrying} aria-busy={retrying}>
              {retrying ? null : <RotateCcw size={15} strokeWidth={2} aria-hidden="true" />}
              Try again
            </Button>
          ) : missing ? (
            <Button className="status-action" variant="primary" asChild>
              <Link href="/overview">Go to overview</Link>
            </Button>
          ) : null}

          {failed && countdown > 0 ? <p className="status-meta num">Retrying automatically in {countdown}s</p> : null}
        </div>
      </main>
    </div>
  );
}
