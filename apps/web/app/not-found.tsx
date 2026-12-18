import type { Metadata } from "next";

import { StatusScreen } from "@/components/status-screen";

export const metadata: Metadata = {
  title: "Page not found — Agri-Atlas",
  description: "That address does not match a page on the Agri-Atlas dashboard.",
};

export default function NotFound() {
  return (
    <StatusScreen
      state="not-found"
      title="Page not found"
      description="That address does not match a page on this dashboard. Check the link or head back to the overview."
    />
  );
}
