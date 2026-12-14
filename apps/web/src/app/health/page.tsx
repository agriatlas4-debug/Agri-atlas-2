import type { Metadata } from "next";

import { HealthPage } from "@/components/pages/health";

export const metadata: Metadata = {
  title: "Camera & plant health — Agri-Atlas",
  description: "Live camera, AI photo check and field assessment for the Kinigi potato crop.",
};

export default function Page() {
  return <HealthPage />;
}
