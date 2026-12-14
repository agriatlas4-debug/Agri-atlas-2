import type { Metadata } from "next";

import { UsersPage } from "@/components/pages/users";

export const metadata: Metadata = {
  title: "Users — Agri-Atlas",
  description: "Team members and access state for the Kinigi greenhouse.",
};

export default function Page() {
  return <UsersPage />;
}
