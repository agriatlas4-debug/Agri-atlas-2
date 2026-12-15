import type { Metadata } from "next";

import { LandingPage } from "@/components/landing";
import { LANDING_DESCRIPTION, LANDING_TITLE } from "@/lib/site";

export const metadata: Metadata = {
  title: LANDING_TITLE,
  description: LANDING_DESCRIPTION,
};

export default function Page() {
  return <LandingPage />;
}
