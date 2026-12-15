import type { Metadata } from "next";

import { LandingPage } from "@/components/landing";
import { LANDING_DESCRIPTION, LANDING_TITLE } from "@/lib/site";

/**
 * The index page is the public landing page. It is exported to index.html, so
 * a visitor (and a crawler) gets the project page without JavaScript, without a
 * session and without the dashboard shell. The dashboard itself lives at
 * /overview.
 */
export const metadata: Metadata = {
  title: LANDING_TITLE,
  description: LANDING_DESCRIPTION,
};

export default function Page() {
  return <LandingPage />;
}
