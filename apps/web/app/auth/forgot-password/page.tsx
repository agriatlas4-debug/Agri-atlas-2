import type { Metadata } from "next";

import { ForgotPasswordPage } from "@/components/auth-pages";

export const metadata: Metadata = {
  title: "Forgot password — Agri-Atlas",
  description: "Request a password reset link for your Agri-Atlas account.",
};

export default function Page() {
  return <ForgotPasswordPage />;
}
