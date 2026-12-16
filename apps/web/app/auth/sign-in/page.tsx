import type { Metadata } from "next";

import { AuthPage } from "@/components/auth-pages";

export const metadata: Metadata = {
  title: "Sign in — Agri-Atlas",
  description: "Sign in to the Agri-Atlas greenhouse monitoring dashboard.",
};

export default function SignInPage() {
  return <AuthPage mode="sign-in" />;
}
