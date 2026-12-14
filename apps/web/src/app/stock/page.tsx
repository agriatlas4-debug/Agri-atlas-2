import type { Metadata } from "next";

import { StockPage } from "@/components/pages/stock";

export const metadata: Metadata = {
  title: "Stock — Agri-Atlas",
  description: "Inventory, minimum levels and adjustments for the Kinigi greenhouse.",
};

export default function Page() {
  return <StockPage />;
}
