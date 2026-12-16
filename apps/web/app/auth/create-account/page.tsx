import type { Metadata } from "next";

import { AuthPage } from "@/components/auth-pages";

export const metadata: Metadata = {
  title: "Create account — Agri-Atlas",
  description: "Create an invite-only Agri-Atlas greenhouse monitoring account.",
};

export default function CreateAccountPage() {
  return <AuthPage mode="create-account" />;
}
