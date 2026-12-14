import type { Metadata } from "next";

import { AnalyticsPage } from "@/components/pages/analytics";

export const metadata: Metadata = {
  title: "Analytics — Agri-Atlas",
  description: "Sensor history for one channel, with range selector and statistics.",
};

export default function Page() {
  return <AnalyticsPage />;
}
