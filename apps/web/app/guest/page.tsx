import type { Metadata } from "next";
import { Suspense } from "react";

import { GuestAccess } from "@/components/guest-access";

export const metadata: Metadata = {
  title: "Guest access — Agri-Atlas",
  description: "Use a guest access link or token for read-only access to the Agri-Atlas greenhouse dashboard.",
};

export default function GuestAccessPage() {
  return (
    <Suspense fallback={<main className="auth-page" />}>
      <GuestAccess />
    </Suspense>
  );
}
