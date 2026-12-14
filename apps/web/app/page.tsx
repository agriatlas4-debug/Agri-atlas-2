import type { Metadata } from "next";

import { OverviewPage } from "@/components/pages/overview";

export const metadata: Metadata = {
  title: "Overview — Agri-Atlas",
  description: "Live overview of the Kinigi potato greenhouse: crop stage, sensor readings, AI forecast and camera.",
};

export default function Page() {
  return <OverviewPage />;
}
