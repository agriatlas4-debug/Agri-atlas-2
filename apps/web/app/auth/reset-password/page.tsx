import type { Metadata } from "next";

import { ResetPasswordPage } from "@/components/auth-pages";

export const metadata: Metadata = {
  title: "Reset password — Agri-Atlas",
  description: "Choose a new password for your Agri-Atlas account.",
};

export default function Page() {
  return <ResetPasswordPage />;
}
