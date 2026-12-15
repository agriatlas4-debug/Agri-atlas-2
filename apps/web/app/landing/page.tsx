import type { Metadata } from "next";

import { LandingPage } from "@/components/landing";

export const metadata: Metadata = {
  title: "Agri-Atlas — Smart Greenhouse Monitoring for Kinigi Potatoes",
  description:
    "Camera AI that spots potato blight, live greenhouse sensors and automated control — built for the Kinigi highlands. See the prototype features, how it works, and the live system status.",
};

export default function Page() {
  return <LandingPage />;
}
