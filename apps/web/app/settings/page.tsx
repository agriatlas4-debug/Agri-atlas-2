import type { Metadata } from "next";

import { SettingsPage } from "@/components/pages/settings";

export const metadata: Metadata = {
  title: "Settings — Agri-Atlas",
  description: "Farm identity, crop clock, live data source and reset for the Kinigi greenhouse.",
};

export default function Page() {
  return <SettingsPage />;
}
