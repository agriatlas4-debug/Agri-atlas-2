import type { Metadata } from "next";

import { MonitoringPage } from "@/components/pages/monitoring";

export const metadata: Metadata = {
  title: "Monitoring — Agri-Atlas",
  description: "Every sensor channel in the Kinigi greenhouse, with optimal ranges and critical limits by stage.",
};

export default function Page() {
  return <MonitoringPage />;
}
