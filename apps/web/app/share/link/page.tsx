import type { Metadata } from "next";
import { Suspense } from "react";

import { ShareLink } from "@/components/share-link";

export const metadata: Metadata = {
  title: "Share guest link — Agri-Atlas",
  description: "Scan the QR code or open the link to view guest access details for the Agri-Atlas greenhouse dashboard.",
};

export default function ShareLinkPage() {
  return (
    <Suspense fallback={<main className="auth-page" />}>
      <ShareLink />
    </Suspense>
  );
}
