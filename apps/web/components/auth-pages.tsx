"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import {
  ArrowRight,
  Bell,
  ChartNoAxesColumn,
  Eye,
  EyeOff,
  KeyRound,
  Leaf,
  LockKeyhole,
  Mail,
  Thermometer,
  UserRound,
  UsersRound,
  type LucideIcon,
} from "lucide-react";

import { Brand } from "@/components/brand";
import { FieldError } from "@/components/ui/field-error";
import { Input } from "@/components/ui/input";
import { useAuth } from "@/state/auth-provider";
import { emailError, passwordError, requiredText, usernameError, type Errors } from "@/lib/validation";

type AuthMode = "sign-in" | "create-account";
type FieldIconName = "person" | "mail" | "lock" | "key";

const FIELD_ICONS: Record<FieldIconName, LucideIcon> = {
  person: UserRound,
  mail: Mail,
  lock: LockKeyhole,
  key: KeyRound,
};

function EyeIcon({ visible }: { visible: boolean }) {
  const Icon = visible ? EyeOff : Eye;
  return <Icon size={19} strokeWidth={1.7} aria-hidden="true" />;
}

function TextField({
  id,
  label,
  icon,
  type = "text",
  placeholder,
  autoComplete,
  required = false,
  pattern,
  title,
  minLength,
  value,
  onChange,
  inputRef,
  invalid,
  describedBy,
  error,
  children,
}: {
  id: string;
  label: string;
  icon: FieldIconName;
  type?: string;
  placeholder?: string;
  autoComplete?: string;
  required?: boolean;
  pattern?: string;
  title?: string;
  minLength?: number;
  value?: string;
  onChange?: (value: string) => void;
  inputRef?: React.RefObject<HTMLInputElement | null>;
  invalid?: boolean;
  describedBy?: string;
  error?: string | null;
  children?: ReactNode;
}) {
  return (
    <div className="auth-field">
      <label className="auth-field-label" htmlFor={id}>
        {label}
        {required ? <span aria-hidden="true"> *</span> : null}
      </label>
      <Input
        id={id}
        name={id}
        ref={inputRef}
        type={type}
        placeholder={placeholder}
        autoComplete={autoComplete}
        required={required}
        pattern={pattern}
        title={title}
        minLength={minLength}
        value={value}
        aria-invalid={invalid || Boolean(error) || undefined}
        aria-describedby={describedBy || (error ? `${id}-error` : undefined)}
        icon={FIELD_ICONS[icon]}
        className="auth-input-wrap"
        onChange={onChange ? (event) => onChange(event.currentTarget.value) : undefined}
      >
        {children}
      </Input>
      <FieldError id={`${id}-error`}>{error}</FieldError>
    </div>
  );
}

function PasswordField({
  id,
  label,
  autoComplete,
  placeholder,
  required,
  value,
  onChange,
  inputRef,
  invalid,
  describedBy,
  error,
  minLength,
}: {
  id: string;
  label: string;
  autoComplete: string;
  placeholder: string;
  required: boolean;
  value?: string;
  onChange?: (value: string) => void;
  inputRef?: React.RefObject<HTMLInputElement | null>;
  invalid?: boolean;
  describedBy?: string;
  error?: string | null;
  minLength?: number;
}) {
  const [visible, setVisible] = useState(false);

  return (
    <TextField
      id={id}
      label={label}
      icon="lock"
      type={visible ? "text" : "password"}
      placeholder={placeholder}
      autoComplete={autoComplete}
      required={required}
      minLength={minLength}
      value={value}
      onChange={onChange}
      inputRef={inputRef}
      invalid={invalid}
      describedBy={describedBy}
      error={error}
    >
      <button
        className="auth-eye"
        type="button"
        aria-label={visible ? "Hide password" : "Show password"}
        aria-pressed={visible}
        onClick={() => setVisible((current) => !current)}
      >
        <EyeIcon visible={visible} />
      </button>
    </TextField>
  );
}

function FeatureList() {
  return (
    <ul className="auth-features">
      <li>
        <span className="auth-feature-icon">
          <Thermometer size={19} strokeWidth={1.7} aria-hidden="true" />
        </span>
        <span>
          <strong>Live monitoring</strong>
          <small>See greenhouse readings and device status in one place.</small>
        </span>
      </li>
      <li>
        <span className="auth-feature-icon">
          <ChartNoAxesColumn size={19} strokeWidth={1.7} aria-hidden="true" />
        </span>
        <span>
          <strong>Crop insights</strong>
          <small>Review sensor trends, forecasts and plant checks.</small>
        </span>
      </li>
      <li>
        <span className="auth-feature-icon">
          <Bell size={19} strokeWidth={1.7} aria-hidden="true" />
        </span>
        <span>
          <strong>Timely alerts</strong>
          <small>Notice when readings move outside expected ranges.</small>
        </span>
      </li>
    </ul>
  );
}

function VisualPanel({ mode }: { mode: AuthMode }) {
  const isSignIn = mode === "sign-in";

  return (
    <aside className="auth-visual" aria-label="Agri-Atlas greenhouse monitoring">
      <div className="auth-visual-green" aria-hidden="true" />
      <div className="auth-visual-content">
        {isSignIn ? <Brand /> : null}
        {isSignIn ? (
          <>
            <h2>
              Smarter monitoring.
              <br />
              <span className="auth-visual-accent">Better growing decisions.</span>
            </h2>
            <p className="auth-visual-lead">
              Monitor greenhouse conditions, devices and crop insights from one connected workspace.
            </p>
          </>
        ) : (
          <>
            <p className="auth-welcome">Welcome to</p>
            <h2 className="auth-visual-title">Agri-Atlas</h2>
            <p className="auth-visual-lead">Smarter greenhouse monitoring for healthier crops.</p>
          </>
        )}
        <FeatureList />
        <div className="auth-visual-invite">
          <span className="auth-invite-mark">
            <UsersRound size={22} strokeWidth={1.7} aria-hidden="true" />
          </span>
          <div>
            <strong>{isSignIn ? "New to Agri-Atlas?" : "Already have an account?"}</strong>
            <p>
              {isSignIn
                ? "Access is invite-only. Ask your farm administrator for a code."
                : "Welcome back. Sign in to continue to your greenhouse."}
            </p>
            <Link href={isSignIn ? "/auth/create-account" : "/auth/sign-in"} className="auth-outline-link">
              {isSignIn ? "Create account" : "Sign in"}
              <ArrowRight size={16} aria-hidden="true" />
            </Link>
          </div>
        </div>
      </div>
      <a
        className="auth-photo-credit"
        href="https://www.pexels.com/photo/plants-in-greenhouse-16678080/"
        target="_blank"
        rel="noreferrer"
      >
        Photo by Mark Stebnicki · Pexels
      </a>
    </aside>
  );
}

function Notice({ children, error = false }: { children: ReactNode; error?: boolean }) {
  if (!children) return null;
  return (
    <p className={`auth-notice${error ? " is-error" : ""}`} role={error ? "alert" : "status"} aria-live={error ? "assertive" : "polite"}>
      {children}
    </p>
  );
}

function SignInForm() {
  const { signIn } = useAuth();
  const [notice, setNotice] = useState("");
  const [noticeError, setNoticeError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<Errors<"username" | "password">>({});
  const usernameRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setNotice("");
    setNoticeError(false);
    const formData = new FormData(event.currentTarget);
    const username = String(formData.get("username") ?? "").trim();
    const password = String(formData.get("password") ?? "");
    const next: Errors<"username" | "password"> = {
      username: requiredText(username, "Username or email", 190),
      password: requiredText(password, "Password", 128),
    };
    setErrors(next);
    if (next.username) {
      usernameRef.current?.focus();
      return;
    }
    if (next.password) {
      passwordRef.current?.focus();
      return;
    }
    setBusy(true);
    try {
      await signIn(username, password);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Could not sign in.");
      setNoticeError(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="auth-form-panel" aria-labelledby="sign-in-title">
      <div className="auth-form-inner">
        <BrandRow />
        <header className="auth-heading">
          <h1 id="sign-in-title">Welcome back</h1>
          <p>Sign in to continue monitoring your greenhouse.</p>
        </header>

        <form className="auth-form auth-form--sign-in" autoComplete="off" noValidate onSubmit={submit}>
          <TextField
            id="username"
            label="Username or email"
            icon="person"
            placeholder="Enter your username or email"
            autoComplete="off"
            required
            inputRef={usernameRef}
            error={errors.username}
            onChange={() => setErrors((current) => ({ ...current, username: undefined }))}
          />
          <div className="auth-password-group">
            <PasswordField
              id="password"
              label="Password"
              placeholder="Enter your password"
              autoComplete="off"
              required
              inputRef={passwordRef}
              error={errors.password}
              onChange={() => setErrors((current) => ({ ...current, password: undefined }))}
            />
            <Link className="auth-text-button auth-forgot" href="/auth/forgot-password">
              Forgot password?
            </Link>
          </div>
          <Notice error={noticeError}>{notice}</Notice>
          <button className="auth-primary" type="submit" disabled={busy} aria-busy={busy}>
            Sign in <ArrowRight size={17} aria-hidden="true" />
          </button>
        </form>

        <div className="auth-divider"><span>or</span></div>
        <button
          className="auth-google"
          type="button"
          onClick={() => {
            setNotice("Google sign-in is not configured for this app yet.");
            setNoticeError(false);
          }}
        >
          <svg width="20" height="20" viewBox="0 0 48 48" aria-hidden="true">
            <path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.8 2.4 30.4 0 24 0 14.6 0 6.5 5.4 2.6 13.2l7.9 6.1C12.4 13.6 17.7 9.5 24 9.5Z" />
            <path fill="#4285F4" d="M47 24.5c0-1.6-.2-3.2-.5-4.7H24v9h13c-.6 3-2.3 5.5-4.8 7.2l7.5 5.8C44.2 37.5 47 31.5 47 24.5Z" />
            <path fill="#FBBC05" d="M10.5 28.7c-.5-1.4-.8-3-.8-4.7s.3-3.2.8-4.7l-7.9-6.1C.9 16.6 0 20.1 0 24s.9 7.4 2.6 10.8l7.9-6.1Z" />
            <path fill="#34A853" d="M24 48c6.4 0 11.8-2.1 15.7-5.7l-7.5-5.8c-2.1 1.4-4.8 2.3-8.2 2.3-6.3 0-11.6-4.2-13.5-9.8l-7.9 6.1C6.5 43 14.6 48 24 48Z" />
          </svg>
          Continue with Google
        </button>
        <p className="auth-bottom-link">
          New to Agri-Atlas? <Link href="/auth/create-account">Create account</Link> ·{" "}
          <Link href="/landing">About the project</Link>
        </p>
      </div>
    </section>
  );
}

function CreateAccountForm() {
  const { register } = useAuth();
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [formError, setFormError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<Errors<"first-name" | "last-name" | "new-username" | "email" | "invite-code" | "new-password">>({});
  const confirmRef = useRef<HTMLInputElement>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setNotice("");
    const formData = new FormData(event.currentTarget);
    const next: typeof errors = {
      "first-name": requiredText(formData.get("first-name"), "First name"),
      "last-name": requiredText(formData.get("last-name"), "Last name"),
      "new-username": usernameError(formData.get("new-username")),
      email: emailError(formData.get("email")),
      "invite-code": requiredText(formData.get("invite-code"), "Invite code", 256),
      "new-password": passwordError(password),
    };
    setErrors(next);
    const firstInvalid = Object.keys(next).find((key) => next[key as keyof typeof next]);
    if (firstInvalid) {
      event.currentTarget.querySelector<HTMLElement>(`[name="${CSS.escape(firstInvalid)}"]`)?.focus();
      return;
    }

    if (password !== confirmPassword) {
      setFormError("Passwords do not match. Check both fields and try again.");
      confirmRef.current?.focus();
      return;
    }

    setFormError("");
    setBusy(true);
    try {
      await register({
        firstName: String(formData.get("first-name") ?? "").trim(),
        lastName: String(formData.get("last-name") ?? "").trim(),
        username: String(formData.get("new-username") ?? "").trim(),
        email: String(formData.get("email") ?? "").trim(),
        inviteCode: String(formData.get("invite-code") ?? "").trim(),
        password,
      });
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Could not create your account.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="auth-form-panel auth-form-panel--create" aria-labelledby="create-account-title">
      <div className="auth-form-inner">
        <BrandRow />
        <header className="auth-heading auth-heading--create">
          <h1 id="create-account-title">Create your account</h1>
          <p>Join your greenhouse workspace with an invitation from your administrator.</p>
        </header>

        <form className="auth-form auth-form--create" noValidate onSubmit={submit}>
          <div className="auth-field-grid">
            <TextField
              id="first-name"
              label="First name"
              icon="person"
              placeholder="Enter your first name"
              autoComplete="given-name"
              required
              error={errors["first-name"]}
              onChange={() => setErrors((current) => ({ ...current, "first-name": undefined }))}
            />
            <TextField
              id="last-name"
              label="Last name"
              icon="person"
              placeholder="Enter your last name"
              autoComplete="family-name"
              required
              error={errors["last-name"]}
              onChange={() => setErrors((current) => ({ ...current, "last-name": undefined }))}
            />
            <TextField
              id="new-username"
              label="Username"
              icon="person"
              placeholder="Choose a username"
              autoComplete="username"
              pattern="[A-Za-z0-9._\-]{3,24}"
              title="Use 3–24 letters, numbers, dots, underscores or hyphens."
              minLength={3}
              required
              error={errors["new-username"]}
              onChange={() => setErrors((current) => ({ ...current, "new-username": undefined }))}
            />
            <TextField
              id="email"
              label="Email"
              icon="mail"
              type="email"
              placeholder="name@example.com"
              autoComplete="email"
              required
              error={errors.email}
              onChange={() => setErrors((current) => ({ ...current, email: undefined }))}
            />
            <TextField
              id="invite-code"
              label="Invite code"
              icon="key"
              placeholder="Enter your invite code"
              autoComplete="off"
              required
              error={errors["invite-code"]}
              onChange={() => setErrors((current) => ({ ...current, "invite-code": undefined }))}
            />
            <PasswordField
              id="new-password"
              label="Password"
              placeholder="At least 12 characters"
              autoComplete="new-password"
              required
              minLength={12}
              value={password}
              error={errors["new-password"]}
              onChange={(value) => {
                setPassword(value);
                setFormError("");
                setErrors((current) => ({ ...current, "new-password": undefined }));
              }}
            />
            <PasswordField
              id="confirm-password"
              label="Confirm password"
              placeholder="Re-enter your password"
              autoComplete="new-password"
              required
              minLength={12}
              value={confirmPassword}
              onChange={(value) => {
                setConfirmPassword(value);
                setFormError("");
              }}
              inputRef={confirmRef}
              invalid={Boolean(formError)}
              describedBy={formError ? "confirm-password-error" : undefined}
            />
          </div>
          <p className="auth-help">Invite codes are issued by your farm administrator.</p>
          {formError ? (
            <p className="auth-notice is-error" id="confirm-password-error" role="alert" aria-live="assertive">
              {formError}
            </p>
          ) : null}
          <Notice error={Boolean(notice)}>{notice}</Notice>
          <button className="auth-primary" type="submit" disabled={busy} aria-busy={busy}>
            Create account <ArrowRight size={17} aria-hidden="true" />
          </button>
        </form>

        <p className="auth-bottom-link">
          Already have an account? <Link href="/auth/sign-in">Sign in</Link>
        </p>
      </div>
    </section>
  );
}

export function AuthPage({ mode }: { mode: AuthMode }) {
  const form = mode === "sign-in" ? <SignInForm /> : <CreateAccountForm />;
  const visual = <VisualPanel mode={mode} />;

  return (
    <main className={`auth-page auth-page--${mode}`} id="auth-main">
      <div className="auth-card">
        {mode === "sign-in" ? (
          <>
            {visual}
            {form}
          </>
        ) : (
          <>
            {form}
            {visual}
          </>
        )}
      </div>
    </main>
  );
}

function BrandRow() {
  return (
    <div className="auth-form-brand-row">
      <Brand />
      <span className="auth-form-motto">
        <Leaf size={17} strokeWidth={1.7} aria-hidden="true" />
        Grow smarter, harvest better
      </span>
    </div>
  );
}

export function ForgotPasswordPage() {
  const { forgotPassword } = useAuth();
  const [notice, setNotice] = useState("");
  const [noticeError, setNoticeError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [identifierError, setIdentifierError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setNotice("");
    setNoticeError(false);
    const formData = new FormData(event.currentTarget);
    const identifier = String(formData.get("identifier") ?? "").trim();
    const message = requiredText(identifier, "Username or email", 190);
    setIdentifierError(message ?? "");
    if (message) return;
    setBusy(true);
    try {
      setNotice(await forgotPassword(identifier));
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Could not send the reset link.");
      setNoticeError(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="auth-page auth-page--sign-in" id="auth-main">
      <div className="auth-card">
        <VisualPanel mode="sign-in" />
        <section className="auth-form-panel" aria-labelledby="forgot-password-title">
          <div className="auth-form-inner">
            <BrandRow />
            <header className="auth-heading">
              <h1 id="forgot-password-title">Forgot your password?</h1>
              <p>Enter the username or email on your account and we will email you a reset link.</p>
            </header>
            <form className="auth-form auth-form--sign-in" autoComplete="off" noValidate onSubmit={submit}>
              <TextField
                id="identifier"
                label="Username or email"
                icon="person"
                placeholder="Enter your username or email"
                autoComplete="username"
                required
                error={identifierError}
                onChange={() => setIdentifierError("")}
              />
              <Notice error={noticeError}>{notice}</Notice>
              <button className="auth-primary" type="submit" disabled={busy} aria-busy={busy}>
                {busy ? "Sending link…" : "Send reset link"} <ArrowRight size={17} aria-hidden="true" />
              </button>
            </form>
            <p className="auth-bottom-link">
              Remembered your password? <Link href="/auth/sign-in">Sign in</Link>
            </p>
            <p className="auth-bottom-link">
              New to Agri-Atlas? <Link href="/auth/create-account">Create account</Link>
            </p>
          </div>
        </section>
      </div>
    </main>
  );
}

export function ResetPasswordPage() {
  const { resetPassword } = useAuth();
  const [token, setToken] = useState("");
  const [checked, setChecked] = useState(false);
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [formError, setFormError] = useState("");
  const [notice, setNotice] = useState("");
  const [noticeError, setNoticeError] = useState(false);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const confirmRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    setToken(params.get("token") ?? "");
    setChecked(true);
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setNotice("");
    setNoticeError(false);
    if (!token) return;
    const message = passwordError(password);
    setFormError(message ?? "");
    if (message) return;
    if (password !== confirmPassword) {
      setFormError("Passwords do not match. Check both fields and try again.");
      confirmRef.current?.focus();
      return;
    }
    setFormError("");
    setBusy(true);
    try {
      await resetPassword(token, password);
      setDone(true);
      setNotice("Your password is updated. Sign in with the new one.");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Could not reset your password.");
      setNoticeError(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="auth-page auth-page--sign-in" id="auth-main">
      <div className="auth-card">
        <VisualPanel mode="sign-in" />
        <section className="auth-form-panel" aria-labelledby="reset-password-title">
          <div className="auth-form-inner">
            <BrandRow />
            <header className="auth-heading">
              <h1 id="reset-password-title">Choose a new password</h1>
              <p>Use at least 12 characters. Saving the new password signs out any other session.</p>
            </header>
            {done ? (
              <div className="auth-form">
                <Notice>{notice}</Notice>
                <Link className="auth-primary" href="/auth/sign-in">
                  Sign in <ArrowRight size={17} aria-hidden="true" />
                </Link>
              </div>
            ) : !checked ? null : !token ? (
              <div className="auth-form">
                <Notice error>This reset link is missing its token. Request a new email below.</Notice>
                <Link className="auth-primary" href="/auth/forgot-password">
                  Request a new link <ArrowRight size={17} aria-hidden="true" />
                </Link>
              </div>
            ) : (
              <form className="auth-form auth-form--sign-in" noValidate onSubmit={submit}>
                <PasswordField
                  id="reset-new-password"
                  label="New password"
                  placeholder="At least 12 characters"
                  autoComplete="new-password"
                  required
                  minLength={12}
                  value={password}
                  onChange={(value) => {
                    setPassword(value);
                    setFormError("");
                  }}
                />
                <PasswordField
                  id="reset-confirm-password"
                  label="Confirm new password"
                  placeholder="Re-enter your new password"
                  autoComplete="new-password"
                  required
                  minLength={12}
                  value={confirmPassword}
                  onChange={(value) => {
                    setConfirmPassword(value);
                    setFormError("");
                  }}
                  inputRef={confirmRef}
                  invalid={Boolean(formError)}
                  describedBy={formError ? "reset-password-error" : undefined}
                />
                {formError ? (
                  <p className="auth-notice is-error" id="reset-password-error" role="alert" aria-live="assertive">
                    {formError}
                  </p>
                ) : null}
                <Notice error={noticeError}>{notice}</Notice>
                <button className="auth-primary" type="submit" disabled={busy} aria-busy={busy}>
                  {busy ? "Saving…" : "Reset password"} <ArrowRight size={17} aria-hidden="true" />
                </button>
              </form>
            )}
            {done ? null : (
              <p className="auth-bottom-link">
                Need a new link? <Link href="/auth/forgot-password">Request another</Link>
              </p>
            )}
          </div>
        </section>
      </div>
    </main>
  );
}
