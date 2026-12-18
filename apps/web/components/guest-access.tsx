"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowRight, KeyRound } from "lucide-react";

import { Brand } from "@/components/brand";
import { FieldError } from "@/components/ui/field-error";
import { Input } from "@/components/ui/input";
import * as api from "@/lib/api";
import { requiredText, type Errors } from "@/lib/validation";

type Field = "token";

/**
 * Guest landing page: exchanges a `?token=` link (or a pasted token) for a
 * read-only Guest session. The shell renders this route bare — there is no
 * signed-in session yet, and signing in as a guest is exactly what this page
 * does.
 */
export function GuestAccess() {
  const router = useRouter();
  const params = useSearchParams();
  const linkToken = (params?.get("token") ?? "").trim();
  const [token, setToken] = useState(linkToken);
  const [errors, setErrors] = useState<Errors<Field>>({});
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const autoTried = useRef(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const signIn = useCallback(
    async (value: string) => {
      const clean = value.trim();
      const next: Errors<Field> = { token: requiredText(clean, "Guest access token", 512) };
      setErrors(next);
      setNotice("");
      if (next.token) {
        inputRef.current?.focus();
        return;
      }
      setBusy(true);
      try {
        await api.signInAsGuest(clean);
        router.replace("/overview");
      } catch (error) {
        setBusy(false);
        setNotice(error instanceof Error ? error.message : "This guest link is invalid or has expired.");
      }
    },
    [router],
  );

  useEffect(() => {
    if (!linkToken || autoTried.current) return;
    autoTried.current = true;
    void signIn(linkToken);
  }, [linkToken, signIn]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void signIn(token);
  }

  return (
    <main className="auth-page">
      <div
        className="auth-card"
        style={{ gridTemplateColumns: "minmax(0, 1fr)", width: "min(100%, 600px)", minHeight: 0 }}
      >
        <section className="auth-form-panel" aria-labelledby="guest-title">
          <div className="auth-form-inner">
            <div className="auth-form-brand-row">
              <Brand />
            </div>
            <header className="auth-heading">
              <h1 id="guest-title">Guest access</h1>
              <p>Enter the guest access token you were given to view the greenhouse dashboard read-only.</p>
            </header>
            <form className="auth-form" noValidate onSubmit={submit}>
              <div className="auth-field">
                <label className="auth-field-label" htmlFor="guest-token">
                  Guest access token
                </label>
                <Input
                  id="guest-token"
                  name="token"
                  ref={inputRef}
                  icon={KeyRound}
                  value={token}
                  placeholder="Paste your guest access token"
                  autoComplete="off"
                  disabled={busy}
                  aria-invalid={Boolean(errors.token) || undefined}
                  aria-describedby={errors.token ? "guest-token-error" : undefined}
                  onChange={(event) => {
                    setToken(event.currentTarget.value);
                    setNotice("");
                    setErrors({});
                  }}
                />
                <FieldError id="guest-token-error">{errors.token}</FieldError>
              </div>
              {notice ? (
                <p className="auth-notice is-error" role="alert">
                  {notice}
                </p>
              ) : null}
              <button className="auth-primary" type="submit" disabled={busy} aria-busy={busy}>
                {busy ? "Signing in…" : "Continue as guest"} <ArrowRight size={17} aria-hidden="true" />
              </button>
            </form>
            <p className="auth-bottom-link">
              Have an account? <Link href="/auth/sign-in">Sign in</Link>
            </p>
          </div>
        </section>
      </div>
    </main>
  );
}
