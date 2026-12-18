"use client";

/* ==========================================================================
   Landing — public project page for Agri-Atlas.
   No session, no app shell: rendered bare by RouteFrame. The hero status
   card is live data from GET /api/health (public), so what visitors see is
   the actual prototype state, including honest "not measured yet" channels.
   ========================================================================== */

import Link from "next/link";
import { useEffect, useState, type ComponentType } from "react";
import {
  Activity,
  ArrowRight,
  Camera,
  Check,
  Clock,
  Cpu,
  Gauge,
  LayoutDashboard,
  Leaf,
  ShieldCheck,
  Sprout,
  Thermometer,
  Wifi,
} from "lucide-react";

import { Brand } from "@/components/brand";
import { accountName, initialsFor } from "@/lib/account";
import { apiUrl, fetchAuthSession, type AuthUser } from "@/lib/api";

/**
 * Accent rule under a section heading. `--lime` (#B7EE65) is the brand accent;
 * on the cream page it is only legible as a fill, so it is a bar, never text.
 */
function AccentRule() {
  return <span aria-hidden="true" className="mb-3 block h-1.5 w-10 rounded-full bg-lime" />;
}

interface LiveStatus {
  history_rows?: number;
  device?: { online?: boolean; last_seen?: string | null; name?: string };
  camera?: {
    available?: boolean;
    last_result?: { label?: string; confidence?: number; t?: string } | null;
  };
  models?: { forecast?: boolean; vision?: boolean };
}

const LABEL_TEXT: Record<string, string> = {
  healthy: "Healthy",
  early_blight: "Early blight pattern",
  late_blight: "Late blight pattern",
  uncertain: "Uncertain — retake closer",
};

function useLiveStatus(): LiveStatus | null {
  const [status, setStatus] = useState<LiveStatus | null>(null);
  useEffect(() => {
    let live = true;
    fetch(apiUrl("/api/health"), { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (live) setStatus(d);
      })
      .catch(() => {
        /* offline landing still renders; status card shows fallback copy */
      });
    return () => {
      live = false;
    };
  }, []);
  return status;
}

/**
 * Silent session probe for the public header.
 *
 * The landing page renders without AuthProvider (see RouteFrame), so it asks
 * /api/auth/session itself. Failure is ignored: the page stays public and the
 * header keeps the Sign in link. Re-checks when the tab regains focus so
 * signing in or out in another tab updates the avatar.
 */
function useSessionUser(): AuthUser | null {
  const [user, setUser] = useState<AuthUser | null>(null);
  useEffect(() => {
    let live = true;
    let sequence = 0;
    let lastStarted = 0;

    const check = (force = false) => {
      const now = Date.now();
      if (!force && now - lastStarted < 1500) return;
      lastStarted = now;
      const id = ++sequence;
      fetchAuthSession()
        .then((session) => {
          if (!live || id !== sequence) return;
          setUser(session.authenticated === true && session.user ? session.user : null);
        })
        .catch(() => {
          /* offline landing still renders; the header keeps its current state */
        });
    };

    check(true);
    const onVisible = () => {
      if (document.visibilityState === "visible") check();
    };
    const onPageShow = () => check();
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onPageShow);
    window.addEventListener("pageshow", onPageShow);
    return () => {
      live = false;
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onPageShow);
      window.removeEventListener("pageshow", onPageShow);
    };
  }, []);
  return user;
}

const FEATURES: Array<{ icon: ComponentType<{ size?: number; className?: string }>; title: string; body: string }> = [
  {
    icon: Camera,
    title: "Camera disease check",
    body: "A photo of a potato leaf is classified on the greenhouse board itself — healthy, early blight or late blight — with a confidence score and a practical next step. No network needed for the diagnosis.",
  },
  {
    icon: Thermometer,
    title: "Live sensor monitoring",
    body: "Air temperature, humidity, CO₂ estimate and soil N/P/K stream into the dashboard every 5 minutes. Channels a sensor cannot read show “No data” — never invented values.",
  },
  {
    icon: Gauge,
    title: "Automated greenhouse control",
    body: "Crop-stage rules (ventilation, shade, misting, irrigation, dosing) run on the server and drive relays on the board. If the link drops for 3 minutes, every relay fails safe to off.",
  },
  {
    icon: Activity,
    title: "Forecast & fault alerts",
    body: "1 h / 3 h LightGBM forecasts and sensor-fault detection (drift, stuck, spike, dropout) watch over the targets. The model retrains on real greenhouse logs as they accumulate.",
  },
  {
    icon: Wifi,
    title: "Live dashboard",
    body: "Readings arrive over a persistent stream — the farmer sees the same numbers the controller acts on, from the field or from town, on phone or laptop.",
  },
  {
    icon: Cpu,
    title: "Edge-first by design",
    body: "The controller board reads sensors, takes photos and drives relays. Frames buffer locally when the network is down and replay safely — ingest is idempotent, so nothing duplicates.",
  },
];

const SENSORS: Array<{ name: string; detail: string; state: "live" | "wiring" | "roadmap" }> = [
  { name: "Air temperature & humidity", detail: "DHT11 on the board", state: "live" },
  { name: "CO₂ (estimated)", detail: "MQ135 air-quality sensor", state: "wiring" },
  { name: "Soil N · P · K", detail: "RS485 probe via Nano bridge", state: "wiring" },
  { name: "Soil moisture & temperature", detail: "7-in-1 probe (roadmap)", state: "roadmap" },
  { name: "Soil pH & EC", detail: "7-in-1 probe (roadmap)", state: "roadmap" },
  { name: "Leaf disease", detail: "CSI camera + MobileNetV3 on the board", state: "live" },
];

const STATE_TEXT = { live: "Live now", wiring: "Being restored", roadmap: "Roadmap" } as const;

/** Nav link inside the leaf-coloured header: on-leaf ink, lime rule on hover. */
const HEADER_LINK =
  "no-underline decoration-lime decoration-2 underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-on-leaf";

const FOOTER_LINK =
  "text-[15px] font-semibold text-foreground/75 no-underline hover:text-leaf focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-leaf";

export function LandingPage() {
  const status = useLiveStatus();
  const user = useSessionUser();
  const last = status?.camera?.last_result ?? null;
  const deviceOnline = status?.device?.online === true;
  const signedInName = user ? accountName(user, user.email || "Farm member") : "";

  return (
    <div id="top" className="min-h-screen bg-background text-foreground text-[16px] font-medium tracking-[0.01em]">
      {/* ------------------------------------------------------------ header */}
      {/* Same fill as the hero, so the bar and the hero read as one block. */}
      <header className="sticky top-0 z-40 bg-leaf text-on-leaf">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-5 py-3">
          <Brand onLeaf />
          <nav className="hidden items-center gap-6 text-sm font-medium md:flex" aria-label="Landing">
            <Link className={HEADER_LINK} href="#features">Features</Link>
            <Link className={HEADER_LINK} href="#how">How it works</Link>
            <Link className={HEADER_LINK} href="#sensors">Sensors</Link>
            <Link className={HEADER_LINK} href="#roadmap">Roadmap</Link>
          </nav>
          {user ? (
            <Link
              href="/overview"
              prefetch={false}
              aria-label={`Open dashboard — signed in as ${signedInName}`}
              title={`Open dashboard — ${signedInName}`}
              className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-lime text-[13px] font-extrabold tracking-[0.02em] text-forest no-underline transition hover:outline-2 hover:outline-offset-2 hover:outline-lime focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-on-leaf"
            >
              <span aria-hidden="true">{initialsFor(signedInName)}</span>
            </Link>
          ) : (
            <Link
              href="/auth/sign-in"
              className="inline-flex items-center gap-2 rounded-full bg-lime px-4 py-2 text-sm font-semibold text-forest no-underline hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-forest"
            >
              Sign in <ArrowRight size={15} aria-hidden="true" />
            </Link>
          )}
        </div>
      </header>

      {/* -------------------------------------------------------------- hero */}
      <section className="bg-leaf text-on-leaf">
        <div className="mx-auto grid max-w-6xl items-center gap-10 px-5 py-16 lg:grid-cols-2 lg:py-24">
          <div>
            <p className="mb-4 inline-flex items-center gap-2 rounded-full bg-lime px-3 py-1 text-xs font-semibold tracking-wide text-forest uppercase">
              <Sprout size={14} aria-hidden="true" /> Kinigi potato greenhouse · Working prototype
            </p>
            <h1 className="text-4xl leading-tight font-bold text-balance lg:text-5xl">
              Spot blight before it spreads.{" "}
              <span className="text-lime font-extrabold">Control the greenhouse from anywhere.</span>
            </h1>
            <p className="mt-5 max-w-xl text-base/7 opacity-90">
              Agri-Atlas pairs a camera that recognises potato disease on the greenhouse board
              with live soil and air sensing and automated control — so problems are caught in hours,
              not after the canopy is lost.
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <Link
                href="/auth/sign-in"
                className="inline-flex items-center gap-2 rounded-full bg-lime px-6 py-3 font-semibold text-forest no-underline hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-forest"
              >
                Sign in to the dashboard <ArrowRight size={16} aria-hidden="true" />
              </Link>
              <Link
                href="/auth/create-account"
                className="inline-flex items-center gap-2 rounded-full border border-on-leaf/40 px-6 py-3 font-semibold no-underline hover:bg-on-leaf/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-on-leaf"
              >
                Create an account
              </Link>
            </div>
            <dl className="mt-10 grid max-w-xl grid-cols-3 gap-4 text-center">
              <div>
                <dt className="text-xs tracking-wide uppercase opacity-75">Disease model</dt>
                <dd className="mt-1 text-2xl font-bold">99.1%</dd>
                <dd className="text-xs opacity-75">held-out test photos</dd>
              </div>
              <div>
                <dt className="text-xs tracking-wide uppercase opacity-75">Reading cycle</dt>
                <dd className="mt-1 text-2xl font-bold">5 min</dd>
                <dd className="text-xs opacity-75">sensor → server → relays</dd>
              </div>
              <div>
                <dt className="text-xs tracking-wide uppercase opacity-75">Fail-safe</dt>
                <dd className="mt-1 text-2xl font-bold">180 s</dd>
                <dd className="text-xs opacity-75">relays off if link is lost</dd>
              </div>
            </dl>
          </div>

          <div className="relative">
            <img
              src="/greenhouse-auth.jpg"
              alt="Potato plants growing inside a greenhouse"
              className="aspect-[4/3] w-full rounded-3xl object-cover shadow-2xl"
            />
            <div className="absolute -bottom-6 left-5 max-w-sm rounded-2xl bg-background p-4 text-foreground shadow-xl">
              <p className="flex items-center gap-2 text-xs font-semibold tracking-wide text-leaf uppercase">
                <Camera size={14} aria-hidden="true" /> Latest camera check
              </p>
              {last ? (
                <>
                  <p className="mt-1 text-lg font-bold">
                    {LABEL_TEXT[last.label ?? ""] ?? last.label}
                    {typeof last.confidence === "number" ? (
                      <span className="ml-2 rounded-full bg-lime px-2 py-0.5 text-xs font-bold text-forest">
                        {Math.round(last.confidence * 100)}%
                      </span>
                    ) : null}
                  </p>
                  <p className="text-sm text-foreground/70">
                    {last.t ? `Taken ${last.t}` : "From the greenhouse board"}
                  </p>
                </>
              ) : (
                <p className="mt-1 font-semibold">
                  {status ? "Waiting for the first photo check…" : "Live status unavailable right now"}
                </p>
              )}
              <p className="mt-2 flex items-center gap-2 text-sm text-foreground/70">
                <span className={`inline-block h-2 w-2 rounded-full ${deviceOnline ? "bg-good" : "bg-crit"}`} aria-hidden="true" />
                {status
                  ? deviceOnline
                    ? `Greenhouse device online · ${status.history_rows ?? 0} readings stored`
                    : "Greenhouse device offline — showing last known state"
                  : "Connecting to the farm server…"}
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* ---------------------------------------------------------- problem */}
      <section className="mx-auto max-w-6xl px-5 py-16">
        <h2 className="text-3xl font-bold">
          <AccentRule />
          Why Kinigi potatoes need this
        </h2>
        <div className="mt-8 grid gap-5 md:grid-cols-3">
          {[
            {
              title: "Disease moves faster than visits",
              body: "Late blight thrives in cool, wet highland weather and can take a field in days. A camera that checks leaves every few minutes catches the first spots while there is still time to act.",
            },
            {
              title: "Soil stress is invisible",
              body: "Too little moisture, wrong pH or unbalanced NPK stunt tubers long before leaves yellow. Continuous sensing turns guesswork fertilising into measured decisions.",
            },
            {
              title: "Greenhouse climate drifts",
              body: "Heat spikes at tuber initiation or humidity above 85% invites disease. Automated ventilation, shade and misting react in minutes — at night and on weekends too.",
            },
          ].map((c) => (
            <article key={c.title} className="rounded-2xl border border-black/10 bg-card p-6">
              <h3 className="text-lg font-bold">{c.title}</h3>
              <p className="mt-2 text-sm/6 text-foreground/75">{c.body}</p>
            </article>
          ))}
        </div>
      </section>

      {/* ---------------------------------------------------------- features */}
      <section id="features" className="scroll-mt-20 border-y border-black/10">
        <div className="mx-auto max-w-6xl px-5 py-16">
          <h2 className="text-3xl font-bold">
            <AccentRule />
            What the prototype does today
          </h2>
          <div className="mt-8 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {FEATURES.map((f) => (
              <article key={f.title} className="rounded-2xl border border-black/10 bg-card p-6">
                <span className="inline-flex rounded-xl bg-lime p-2.5 text-forest">
                  <f.icon size={20} aria-hidden="true" />
                </span>
                <h3 className="mt-4 text-lg font-bold">{f.title}</h3>
                <p className="mt-2 text-sm/6 text-foreground/75">{f.body}</p>
              </article>
            ))}
          </div>
        </div>
      </section>

      {/* ------------------------------------------------------- how it works */}
      <section id="how" className="mx-auto max-w-6xl scroll-mt-20 px-5 py-16">
        <h2 className="text-3xl font-bold">
          <AccentRule />
          How it works
        </h2>
        <ol className="mt-8 grid list-none gap-5 p-0 md:grid-cols-3">
          {[
            {
              step: "1",
              title: "The board watches the greenhouse",
              body: "The board reads air and soil sensors every 5 minutes, photographs leaves on schedule or on request, and classifies each photo locally with the ONNX model.",
            },
            {
              step: "2",
              title: "The server decides",
              body: "Frames are posted to the cloud API, which stores them, runs the Kinigi crop-stage rules R1–R7 plus safety interlocks, and answers with the exact relay states to apply.",
            },
            {
              step: "3",
              title: "You see and control everything",
              body: "The dashboard streams readings live, shows the latest camera verdict with probabilities, and lets signed-in operators override any actuator. Viewers stay read-only.",
            },
          ].map((s) => (
            <li key={s.step} className="rounded-2xl border border-black/10 p-6">
              <span aria-hidden="true" className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-lime text-lg font-bold text-forest">
                {s.step}
              </span>
              <h3 className="mt-4 text-lg font-bold">{s.title}</h3>
              <p className="mt-2 text-sm/6 text-foreground/75">{s.body}</p>
            </li>
          ))}
        </ol>
      </section>

      {/* ----------------------------------------------------------- sensors */}
      <section id="sensors" className="scroll-mt-20 border-y border-black/10">
        <div className="mx-auto max-w-6xl px-5 py-16">
          <h2 className="text-3xl font-bold">
            <AccentRule />
            Sensors — honest by design
          </h2>
          <p className="mt-3 max-w-3xl text-foreground/75">
            Every channel in the dashboard either comes from a real sensor or shows “No data”.
            There is no simulator in production.
          </p>
          <ul className="mt-8 divide-y divide-black/10 rounded-2xl border border-black/10 bg-card">
            {SENSORS.map((s) => (
              <li key={s.name} className="flex flex-wrap items-center gap-3 px-5 py-4">
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold ${
                    s.state === "live" ? "bg-lime text-forest" : s.state === "wiring" ? "bg-warn-bg text-warn" : "bg-black/5 text-foreground/60"
                  }`}
                >
                  {s.state === "live" ? <Check size={13} aria-hidden="true" /> : <Clock size={13} aria-hidden="true" />}
                  {STATE_TEXT[s.state]}
                </span>
                <span className="font-semibold">{s.name}</span>
                <span className="text-sm text-foreground/65">{s.detail}</span>
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* ----------------------------------------------------------- roadmap */}
      <section id="roadmap" className="mx-auto max-w-6xl scroll-mt-20 px-5 py-16">
        <h2 className="text-3xl font-bold">
          <AccentRule />
          Roadmap
        </h2>
        <div className="mt-8 grid gap-5 md:grid-cols-2">
          {[
            {
              title: "7-in-1 soil probe",
              body: "Swap the NPK-only probe for the TR-RS 7-in-1: moisture, soil temperature, EC and pH go live with no code change — the Nano bridge already speaks both maps.",
            },
            {
              title: "Retrain on real data",
              body: "The forecaster ships trained on simulated seasons. After 3–4 weeks of real logs it retrains on the greenhouse itself and its published metrics become field truth.",
            },
            {
              title: "Nutrient-stress vision",
              body: "Extend the camera dataset with nitrogen-deficiency and pH-stress examples so leaf colour stops being a guess and becomes a measured second opinion.",
            },
            {
              title: "Production hardening",
              body: "PostgreSQL-backed cloud deployment, password-reset email and health monitoring are in place; the remaining step is restoring the CO₂/soil wiring checks on the board.",
            },
          ].map((r) => (
            <article key={r.title} className="rounded-2xl border border-black/10 p-6">
              <h3 className="flex items-center gap-2 text-lg font-bold">
                <Leaf size={18} className="text-leaf" aria-hidden="true" /> {r.title}
              </h3>
              <p className="mt-2 text-sm/6 text-foreground/75">{r.body}</p>
            </article>
          ))}
        </div>
      </section>

      {/* -------------------------------------------------------------- cta */}
      <section className="bg-leaf text-on-leaf">
        <div className="mx-auto max-w-6xl px-5 py-16 text-center">
          <LayoutDashboard size={36} className="mx-auto" aria-hidden="true" />
          <h2 className="mt-4 text-3xl font-bold">See your greenhouse the way Agri-Atlas does</h2>
          <p className="mx-auto mt-3 max-w-2xl opacity-90">
            Sign in to the live dashboard — readings, camera verdicts, forecasts and controls in one place.
            No account yet? Create one with the invite code from the farm administrator.
          </p>
          <div className="mt-7 flex flex-wrap justify-center gap-3">
            <Link
              href="/auth/create-account"
              className="inline-flex items-center gap-2 rounded-full bg-lime px-7 py-3 font-semibold text-forest no-underline hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-forest"
            >
              Create an account <ArrowRight size={16} aria-hidden="true" />
            </Link>
            <Link
              href="/auth/sign-in"
              className="inline-flex items-center gap-2 rounded-full border border-on-leaf/40 px-7 py-3 font-semibold no-underline hover:bg-on-leaf/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-on-leaf"
            >
              Sign in
            </Link>
          </div>
        </div>
      </section>

      {/* ----------------------------------------------------------- footer */}
      <footer className="border-t border-black/10 bg-background">
        <div className="mx-auto max-w-6xl px-5 py-12">
          <div className="grid gap-10 md:grid-cols-2 lg:grid-cols-[minmax(0,1.2fr)_repeat(3,minmax(0,0.55fr))]">
            <div>
              <Brand />
              <p className="mt-4 max-w-sm text-sm/6 text-foreground/75">
                Smart greenhouse monitoring for Kinigi potatoes.
              </p>
              <p className="mt-3 text-sm text-foreground/65">
                Edge AI on the controller board · live dashboard
              </p>
            </div>

            <nav aria-label="Product" className="text-sm">
              <p className="font-semibold text-foreground">Product</p>
              <ul className="mt-4 grid list-none gap-3 p-0">
                <li><Link className={FOOTER_LINK} href="#features">Features</Link></li>
                <li><Link className={FOOTER_LINK} href="#how">How it works</Link></li>
                <li><Link className={FOOTER_LINK} href="#sensors">Sensors</Link></li>
                <li><Link className={FOOTER_LINK} href="#roadmap">Roadmap</Link></li>
              </ul>
            </nav>

            <nav aria-label="Account" className="text-sm">
              <p className="font-semibold text-foreground">Account</p>
              <ul className="mt-4 grid list-none gap-3 p-0">
                <li><Link className={FOOTER_LINK} href="/auth/sign-in">Sign in</Link></li>
                <li><Link className={FOOTER_LINK} href="/auth/create-account">Create an account</Link></li>
              </ul>
            </nav>

            <div className="text-sm">
              <p className="font-semibold text-foreground">Project</p>
              <ul className="mt-4 grid list-none gap-3 p-0 text-foreground/75">
                <li>Kinigi greenhouse prototype</li>
                <li>Camera + sensors + relay control</li>
                <li className="flex items-start gap-2">
                  <ShieldCheck size={15} className="mt-0.5 shrink-0 text-leaf" aria-hidden="true" />
                  <span>No simulated sensor data</span>
                </li>
              </ul>
            </div>
          </div>

          <div className="mt-10 flex flex-wrap items-center justify-between gap-4 border-t border-black/10 pt-6 text-sm text-foreground/65">
            <p>© 2026 Agri-Atlas. Kinigi potato greenhouse monitoring.</p>
            <Link className={FOOTER_LINK} href="#top">Back to top</Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
