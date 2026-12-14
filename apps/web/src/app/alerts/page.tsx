import type { Metadata } from "next";

import { AlertsPage } from "@/components/pages/alerts";

export const metadata: Metadata = {
  title: "Alerts — Agri-Atlas",
  description: "What is out of range now and the full alert log for the Kinigi greenhouse.",
};

export default function Page() {
  return <AlertsPage />;
}
