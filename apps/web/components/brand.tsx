"use client";

import Link from "next/link";

/**
 * The Agri-Atlas lockup: leaf mark plus wordmark.
 *
 * Shared by the auth pages and the full-page session/offline screens so the
 * brand is defined once and an unreachable API still looks like this product.
 *
 * `onLeaf` switches the wordmark to `--on-leaf` for the landing header, which
 * sits on the same `--leaf` fill as the hero (white in the light theme, near
 * black in the dark one — the mark itself is unchanged).
 */
export function Brand({ onLeaf = false }: { onLeaf?: boolean }) {
  return (
    <Link className={onLeaf ? "auth-brand auth-brand--on-leaf" : "auth-brand"} href="/" aria-label="Agri-Atlas home">
      <svg className="auth-brand-mark" viewBox="0 0 32 32" aria-hidden="true">
        {/* Same artwork as public/favicon.svg: dark rounded badge, lime leaf,
            dark stem. Keep the two in sync when the mark changes. */}
        <rect width="32" height="32" rx="8" fill="#0e3a28" />
        <path
          d="M16 27c-6.5-3.9-9-9.1-9-14.3 3.9-1.3 7.8 0 9 2.6 1.3-5.2 5.2-9.1 10.4-9.1 0 9.1-3.9 16.9-10.4 20.8Z"
          fill="#B7EE65"
        />
        <path d="M16 27V15.3" stroke="#0e3a28" strokeWidth="2" strokeLinecap="round" />
      </svg>
      <span className="auth-brand-copy">
        <strong>Agri-Atlas</strong>
        <small>Smart Greenhouse Monitoring</small>
      </span>
    </Link>
  );
}
