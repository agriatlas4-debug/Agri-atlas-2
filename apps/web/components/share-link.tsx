"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { QRCodeCanvas } from "qrcode.react";
import {
  ArrowRight,
  CalendarDays,
  Clock,
  Copy,
  Download,
  KeyRound,
  LockKeyhole,
  Mail,
  Maximize2,
  QrCode,
  ShieldCheck,
  UserRound,
  UsersRound,
  type LucideIcon,
} from "lucide-react";

import { Brand } from "@/components/brand";
import { Button } from "@/components/ui/button";
import { FullscreenQr } from "@/components/ui/fullscreen-qr";
import * as api from "@/lib/api";
import { toast } from "@/lib/toast";

const MAX_TOKEN = 512;

function formatDate(value: string | null | undefined): string {
  if (!value) return "Not available";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString();
}

function DetailRow({
  icon: Icon,
  label,
  children,
}: {
  icon: LucideIcon;
  label: string;
  children: ReactNode;
}) {
  return (
    <div className="flex items-start gap-3 py-2.5">
      <Icon size={17} aria-hidden="true" className="mt-0.5 shrink-0 text-[#3e8b59]" />
      <div className="min-w-0">
        <dt className="text-[11.5px] font-semibold tracking-wide text-[#68786f] uppercase">{label}</dt>
        <dd className="m-0 break-words text-[14px] font-semibold text-[#13231b]">{children}</dd>
      </div>
    </div>
  );
}

/**
 * Public share page: validates a guest access token server-side, then shows the
 * QR code image for the share link plus the read-only Guest account details.
 * The guest can scan on a phone or continue straight into the dashboard.
 */
export function ShareLink() {
  const router = useRouter();
  const params = useSearchParams();
  const rawToken = (params?.get("token") ?? "").trim();
  const tooLong = rawToken.length > MAX_TOKEN;
  const token = rawToken.length > 0 && !tooLong ? rawToken : "";

  const [details, setDetails] = useState<api.GuestLinkDetails | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [qrExpanded, setQrExpanded] = useState(false);
  const [origin, setOrigin] = useState("");
  const qrRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    setOrigin(window.location.origin);
  }, []);

  // Opening a scanned QR link is the sign-in: there is no "Continue" tap.
  // A browser without a session exchanges the token for a read-only Guest
  // session and goes straight to the dashboard. An already signed-in Guest is
  // sent there too; an Admin/Viewer previewing the share page keeps their
  // session and sees the QR/details.
  useEffect(() => {
    if (!token) {
      setLoading(false);
      return;
    }
    let active = true;
    setLoading(true);
    setError("");
    setDetails(null);

    const loadDetails = async () => {
      try {
        const result = await api.fetchGuestDetails(token);
        if (active) setDetails(result);
      } catch (reason) {
        if (!active) return;
        setDetails(null);
        setError(reason instanceof Error ? reason.message : "This guest link is invalid or has expired.");
      } finally {
        if (active) setLoading(false);
      }
    };

    void (async () => {
      let session: api.AuthSession | null = null;
      try {
        session = await api.fetchAuthSession();
      } catch {
        // The guest exchange below reports the real API/network error.
      }
      if (!active) return;
      if (session?.authenticated && session.user) {
        if (session.user.role === "Guest") {
          router.replace("/overview");
          return;
        }
        await loadDetails();
        return;
      }

      try {
        await api.signInAsGuest(token);
        if (!active) return;
        router.replace("/overview");
      } catch (reason) {
        if (!active) return;
        const message =
          reason instanceof Error ? reason.message : "This guest link is invalid or has expired.";
        // If the token itself is valid (for example a transient cookie or API
        // problem), still show the share page details with the error.
        try {
          const result = await api.fetchGuestDetails(token);
          if (!active) return;
          setDetails(result);
        } catch {
          if (active) setDetails(null);
        }
        if (active) {
          setError(message);
          setLoading(false);
        }
      }
    })();

    return () => {
      active = false;
    };
  }, [router, token]);

  const shareUrl = useMemo(() => {
    if (!token || !origin) return "";
    return `${origin}/share/link/?token=${encodeURIComponent(token)}`;
  }, [origin, token]);

  const copyLink = useCallback(() => {
    if (!shareUrl) return;
    void navigator.clipboard?.writeText(shareUrl);
    toast("Guest share link copied");
  }, [shareUrl]);

  const downloadQr = useCallback(() => {
    const canvas = qrRef.current;
    if (!canvas) return;
    const link = document.createElement("a");
    link.href = canvas.toDataURL("image/png");
    link.download = "agri-atlas-guest-qr.png";
    link.click();
  }, []);

  const enterDashboard = useCallback(async () => {
    if (!token) return;
    setBusy(true);
    setError("");
    try {
      await api.signInAsGuest(token);
      router.replace("/overview");
    } catch (reason) {
      setBusy(false);
      setError(reason instanceof Error ? reason.message : "This guest link is invalid or has expired.");
    }
  }, [router, token]);

  const problem =
    rawToken.length === 0
      ? "This link does not include a guest access token. Ask the administrator to generate a fresh guest share link."
      : tooLong
        ? "This guest link is invalid or has expired."
        : error;

  return (
    <main className="auth-page">
      <div className="w-full max-w-[860px] rounded-3xl border border-white/90 bg-[#fffefa] p-6 text-[#13231b] shadow-[0_24px_70px_rgba(37,71,44,0.12)] sm:p-9">
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
          <Brand />
          <Link
            className="text-[13px] font-semibold text-[#07533d] underline decoration-[#b7ee65] decoration-2 underline-offset-4"
            href="/auth/sign-in"
          >
            Sign in
          </Link>
        </div>

        <header className="mb-6">
          <p className="mt-0 mb-1 text-[12px] font-bold tracking-[0.12em] text-[#3e8b59] uppercase">Guest access</p>
          <h1 className="m-0 text-[clamp(28px,3vw,38px)] leading-[1.08] font-bold tracking-[-0.04em] text-[#101d17]">
            Share this link with a guest
          </h1>
          <p className="mt-2 mb-0 max-w-[580px] text-[15px] leading-relaxed text-[#68766f]">
            They scan the QR code or open this page to sign in as a Guest and view the greenhouse dashboard
            read-only. No account or password is needed until the link expires or is revoked.
          </p>
        </header>

        {loading && !details ? (
          <div className="flex items-center gap-3 rounded-2xl border border-[#d7e2da] bg-white px-4 py-6" role="status">
            <span className="status-spinner text-[#07533d]" aria-hidden="true" />
            <span className="text-[14px] font-semibold text-[#13231b]">Signing in as Guest…</span>
          </div>
        ) : null}

        {!loading && !details ? (
          <div role="alert" className="rounded-2xl border border-[#e3b6b2] bg-[#fdf3f2] p-5">
            <div className="flex items-start gap-3">
              <span className="grid size-10 shrink-0 place-items-center rounded-full bg-white text-[#c83d38]">
                <LockKeyhole size={18} aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <h2 className="m-0 text-[17px] font-bold text-[#101d17]">Guest link unavailable</h2>
                <p className="mt-1 mb-0 text-[14px] leading-relaxed text-[#68766f]">{problem}</p>
              </div>
            </div>
            <div className="mt-4 flex flex-wrap items-center gap-2 pl-[52px]">
              <Button variant="primary" size="sm" asChild>
                <Link href="/guest/">Enter a token instead</Link>
              </Button>
              <Button variant="ghost" size="sm" asChild>
                <Link href="/auth/sign-in">Sign in</Link>
              </Button>
            </div>
          </div>
        ) : null}

        {details ? (
          <div className="grid gap-7 lg:grid-cols-[380px_minmax(0,1fr)]">
            <section
              aria-labelledby="share-qr-title"
              className="flex flex-col items-center rounded-2xl border border-[#d7e2da] bg-white p-5 text-center"
            >
              <h2
                id="share-qr-title"
                className="m-0 inline-flex items-center gap-2 text-[15px] font-bold text-[#101d17]"
              >
                <QrCode size={17} aria-hidden="true" /> Scan to open
              </h2>
              <button
                type="button"
                className="mt-3 flex aspect-square w-full max-w-[340px] cursor-zoom-in items-center justify-center rounded-xl border border-[#d7e2da] bg-white p-2 transition-colors hover:border-[#3e8b59]"
                onClick={() => setQrExpanded(true)}
                aria-label="Expand QR code full screen"
                title="Expand QR code full screen"
              >
                {shareUrl ? (
                  <QRCodeCanvas
                    ref={qrRef}
                    value={shareUrl}
                    size={320}
                    level="M"
                    marginSize={2}
                    bgColor="#ffffff"
                    fgColor="#0e3a28"
                    title="Guest access QR code"
                    aria-label="Guest access QR code"
                    style={{ width: "100%", height: "auto", display: "block" }}
                  />
                ) : null}
              </button>
              <p className="mt-3 mb-0 text-[12.5px] leading-snug text-[#68766f]">
                Scan with a phone camera to sign in as a Guest and open the dashboard. Tap the QR code to expand it
                full screen.
              </p>
              <div className="mt-4 flex flex-wrap justify-center gap-2">
                <Button variant="default" size="sm" type="button" onClick={copyLink}>
                  <Copy size={14} aria-hidden="true" /> Copy link
                </Button>
                <Button variant="ghost" size="sm" type="button" onClick={downloadQr}>
                  <Download size={14} aria-hidden="true" /> Download QR image
                </Button>
                <Button variant="ghost" size="sm" type="button" disabled={!shareUrl} onClick={() => setQrExpanded(true)}>
                  <Maximize2 size={14} aria-hidden="true" /> Expand full screen
                </Button>
              </div>
              <div
                className="code mt-4 w-full text-left text-[11.5px] leading-snug"
                style={{ userSelect: "all", overflowWrap: "anywhere", padding: 10, background: "#f3f6f2", borderRadius: 8 }}
              >
                {shareUrl}
              </div>
            </section>

            <section aria-labelledby="share-user-title" className="min-w-0">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2
                  id="share-user-title"
                  className="m-0 inline-flex items-center gap-2 text-[15px] font-bold text-[#101d17]"
                >
                  <UsersRound size={17} aria-hidden="true" /> Guest user details
                </h2>
                <span className="inline-flex items-center gap-1.5 rounded-full bg-[#e7f3dd] px-2.5 py-1 text-[11.5px] font-bold text-[#07533d]">
                  <ShieldCheck size={13} aria-hidden="true" /> Read-only
                </span>
              </div>

              <div className="mt-3 flex items-center gap-3 rounded-2xl bg-[#f0f7e9] p-4">
                <span
                  className="grid size-11 shrink-0 place-items-center rounded-full bg-[#07533d] text-[#b7ee65]"
                  aria-hidden="true"
                >
                  <UserRound size={20} />
                </span>
                <div className="min-w-0">
                  <p className="m-0 truncate text-[16px] font-bold text-[#101d17]">{details.user.name}</p>
                  <p className="m-0 text-[13px] text-[#68766f]">
                    {details.user.role} · view-only dashboard access
                  </p>
                </div>
              </div>

              <dl className="mt-3 mb-0 divide-y divide-[#e4ece6] rounded-2xl border border-[#d7e2da] bg-white px-4 py-1">
                <DetailRow icon={UserRound} label="Full name">
                  {details.user.name}
                </DetailRow>
                <DetailRow icon={Mail} label="Email">
                  {details.user.email}
                </DetailRow>
                <DetailRow icon={KeyRound} label="Username">
                  @{details.user.username}
                </DetailRow>
                <DetailRow icon={ShieldCheck} label="Role and access">
                  {details.user.role} · read-only (view only) · {details.user.active ? "active" : "inactive"}
                </DetailRow>
                <DetailRow icon={UsersRound} label="Shared by">
                  {details.shared_by?.name
                    ? `${details.shared_by.name}${details.shared_by.email ? ` (${details.shared_by.email})` : ""}`
                    : "Administrator"}
                </DetailRow>
                <DetailRow icon={Clock} label="Link created">
                  {formatDate(details.created_at)}
                </DetailRow>
                <DetailRow icon={CalendarDays} label="Valid until">
                  {formatDate(details.expires_at)}
                </DetailRow>
              </dl>

              {error ? (
                <p role="alert" className="mt-3 mb-0 rounded-xl bg-[#fdf3f2] px-3 py-2 text-[13px] text-[#c83d38]">
                  {error}
                </p>
              ) : null}

              <div className="mt-4 flex flex-wrap items-center gap-3">
                <Button
                  variant="primary"
                  type="button"
                  disabled={busy}
                  aria-busy={busy}
                  onClick={() => void enterDashboard()}
                >
                  {busy ? "Signing in…" : "Continue to dashboard"} <ArrowRight size={15} aria-hidden="true" />
                </Button>
                <span className="text-[12.5px] text-[#68766f]">Creates a read-only Guest session</span>
              </div>
              <p className="mt-3 mb-0 text-[12.5px] text-[#68766f]">
                Have a different token?{" "}
                <Link className="font-semibold text-[#07533d] underline underline-offset-2" href="/guest/">
                  Enter it here
                </Link>
                .
              </p>
            </section>
          </div>
        ) : null}

        {shareUrl && details ? (
          <FullscreenQr
            value={shareUrl}
            open={qrExpanded}
            onOpenChange={setQrExpanded}
            title="Scan to open the guest dashboard"
            subtitle={`${details.user.name} · ${details.user.role} (read-only)`}
          />
        ) : null}
      </div>
    </main>
  );
}
