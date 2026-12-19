import type { Metadata, Viewport } from "next";

import { RouteFrame } from "@/components/route-frame";
import { Toaster } from "@/components/ui/toaster";

import "./globals.css";

export const metadata: Metadata = {
  title: "Overview — Agri-Atlas",
  description: "Live overview of the Kinigi potato greenhouse: crop stage, sensor readings, AI forecast and camera.",
  icons: [{ url: "/favicon.svg", type: "image/svg+xml" }],
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#07533d",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body>
        <RouteFrame>{children}</RouteFrame>
        <Toaster />
      </body>
    </html>
  );
}
