import type { Metadata } from "next";

import { ControlsPage } from "@/components/pages/controls";

export const metadata: Metadata = {
  title: "Controls — Agri-Atlas",
  description: "Actuator modes, rules firing now and the Kinigi control rule set.",
};

export default function Page() {
  return <ControlsPage />;
}
