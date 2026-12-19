"use client";

/* ==========================================================================
   Shared cards — the dashboard blocks reused by more than one page.

   Cards, headers, pills and the actuator control now come from components/ui
   (Tailwind + shadcn primitives). Bespoke visuals that no primitive covers —
   the crop-cycle strip, chart wrapper, photo result panels — keep their CSS.
   ========================================================================== */

import type { AlertEvent, PlantHealthResponse, PlantRiskLevel, SensorChannel } from "@agri/contracts";
import { ShieldAlert } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";

import { ACTUATORS, CYCLE_END, ON_WORD, P, STAGES, param, type RangeSpec } from "@/lib/config";
import { latestPointTime, sliceWindow } from "@/lib/analytics";
import { fmt, LVL_TXT, tm } from "@/lib/format";
import { Icon } from "@/lib/icons";
import { visionFrameUrl } from "@/lib/api";
import { LineChart } from "@/lib/chart";
import { describeSensorFault } from "@/lib/sensor-faults";
import { fmtRange, specFor, stageForDay, type Level } from "@/lib/spec";
import { toast } from "@/lib/toast";
import { dayNow, stageNow } from "@/lib/time";
import { useFarm } from "@/state/farm-provider";
import { cn } from "@/lib/utils";

import { AlertIcon, alertLevelLabel } from "@/components/ui/alert-icon";
import { Badge, badgeTone } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardActions, CardHeader, CardTitle } from "@/components/ui/card";
import { ChartSkeleton } from "@/components/skeletons";
import { EmptyState } from "@/components/ui/empty-state";
import { Skeleton } from "@/components/ui/skeleton";
import { TBody, TD, TH, THead, TR, Table } from "@/components/ui/table";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";

/* -------------------------------------------------------------------- tiles */

/** "Optimal 55-70 %" — or the plain reason when the spec has no range. */
const rangeText = (range: string) => (range === "No range in spec" ? range : `Optimal ${range}`);

export function Tile({ channel }: { channel: SensorChannel }) {
  const { readings, live, settings } = useFarm();
  const p = param(channel);
  const value = readings[channel];
  const status = value == null ? { lvl: "none" as Level } : live[channel] ?? { lvl: "none" as Level };
  const stage = stageNow(settings.planting).id;
  const soil = p.grp === "soil";
  const toneText =
    status.lvl === "good"
      ? "text-good"
      : status.lvl === "warn"
        ? "text-warn"
        : status.lvl === "crit"
          ? "text-crit"
          : "text-ink-3";

  return (
    <Card
      className={cn(
        "flex items-start gap-3 p-3.5",
        status.lvl === "crit" && "border-crit shadow-[0_0_0_1px_var(--crit)]",
        status.lvl === "warn" && "[border-color:color-mix(in_srgb,var(--warn)_45%,var(--line))]",
      )}
    >
      <div
        className={cn(
          "grid size-10 flex-none place-items-center rounded-full",
          soil ? "bg-soil-bg text-soil" : "bg-sprout text-leaf",
        )}
      >
        <Icon name={p.icon} size={20} />
      </div>
      <div className="min-w-0">
        <div className="text-[13px] font-medium text-ink-2">{p.label}</div>
        <div className="num my-0.5 mb-1 text-[26px] leading-[1.15] font-bold">
          {readings._meta === undefined && value == null ? (
            <Skeleton className="inline-block h-7 w-20 align-middle" />
          ) : (
            <>
              {fmt(channel, value)}
              <small className="ml-0.5 text-[15px] font-semibold text-ink-2">{p.unit}</small>
            </>
          )}
        </div>
        <div
          className={cn(
            "inline-flex items-center gap-1.5 text-[12.5px] font-semibold",
            toneText,
          )}
        >
          {readings._meta === undefined && value == null ? (
            <Skeleton className="h-3.5 w-16" />
          ) : (
            <>
              <span className="size-2 rounded-full bg-current" />
              {value == null ? "No data" : LVL_TXT[status.lvl]}
            </>
          )}
        </div>
        <div className="text-[11.5px] text-ink-3">{rangeText(fmtRange(channel, stage))}</div>
      </div>
    </Card>
  );
}

/* --------------------------------------------------------------- readings band */

/**
 * Overview headline band.
 *
 * Deliberately card-less (Tremor reference): eight identically framed tiles
 * compete for attention, so the summary reads as hairline-separated columns.
 * A channel the Pi cannot measure is dimmed and says "No data" — never a
 * number-shaped placeholder (Home Assistant reference).
 */
export function ReadingsBand({ channels }: { channels: SensorChannel[] }) {
  const { readings, live, settings, device } = useFarm();
  const stage = stageNow(settings.planting).id;
  const stale = Boolean(readings._meta?.stale);
  const lastSeen = readings._meta?.last_seen;

  return (
    <section aria-label="Headline readings" className="min-w-0">
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="m-0 text-base font-bold">Live readings</h2>
        <span className={cn("text-[12.5px] font-semibold", stale ? "text-crit" : "text-ink-3")}>
          <span className={`dot${stale ? " crit" : ""}`} />
          {device?.online
            ? "Updating from the board"
            : lastSeen
              ? `Board offline · last frame ${lastSeen}`
              : "Waiting for the first frame"}
        </span>
      </div>
      <div className="grid grid-cols-2 gap-x-6 gap-y-4 lg:grid-cols-4">
        {channels.map((channel) => {
          const p = param(channel);
          const value = readings[channel];
          const status = live[channel] ?? ({ lvl: "none" } as { lvl: Level });
          const awaiting = readings._meta === undefined && value == null;
          const dim = value == null && !awaiting;
          return (
            <div key={channel} className="min-w-0 border-t border-line pt-2.5">
              <div className="flex items-center gap-1.5 text-[12px] font-medium text-ink-3">
                <Icon name={p.icon} size={14} /> {p.label}
              </div>
              <div
                className={cn(
                  "num mt-0.5 text-[24px] leading-tight font-bold",
                  dim && "text-ink-3 opacity-60",
                )}
              >
                {awaiting ? (
                  <Skeleton className="inline-block h-6 w-16 align-middle" />
                ) : (
                  <>
                    {fmt(channel, value)}
                    <small className="ml-0.5 text-[13px] font-semibold text-ink-2">{p.unit}</small>
                  </>
                )}
              </div>
              <div
                className={cn(
                  "mt-0.5 flex items-center gap-1.5 text-[12px] font-semibold",
                  dim
                    ? "text-ink-3"
                    : status.lvl === "good"
                      ? "text-good"
                      : status.lvl === "warn"
                        ? "text-warn"
                        : status.lvl === "crit"
                          ? "text-crit"
                          : "text-ink-3",
                  dim && "opacity-60",
                )}
              >
                {awaiting ? (
                  <Skeleton className="h-3 w-12" />
                ) : (
                  <>
                    <span className="size-1.5 rounded-full bg-current" />
                    {value == null ? "No data" : LVL_TXT[status.lvl]}
                  </>
                )}
              </div>
              <div className={cn("text-[11.5px] text-ink-3", dim && "opacity-60")}>
                {rangeText(fmtRange(channel, stage))}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

/* --------------------------------------------------------------- cycle card */

export function CycleCard() {
  const { settings } = useFarm();
  const day = dayNow(settings.planting);
  const stage = stageForDay(day);
  const pct = Math.max(0, Math.min(1, (day - 0.5) / CYCLE_END));
  const planted = new Date(settings.planting + "T00:00:00");
  const hasDate = settings.planting !== "" && !Number.isNaN(planted.getTime());
  const harvest = hasDate ? new Date(planted.getTime() + (CYCLE_END - 1) * 864e5) : null;

  const dayText = !hasDate ? (
    <div className="cycle-day">
      –
      <small>planting date not set</small>
    </div>
  ) : day < 1 ? (
      <div className="cycle-day">
        –{1 - day}
        <small>days to planting</small>
      </div>
    ) : day > CYCLE_END ? (
      <div className="cycle-day">
        {day}
        <small>days</small>
      </div>
    ) : (
      <div className="cycle-day num">
        {day}
        <small>of {CYCLE_END} days</small>
      </div>
    );

  return (
    <Card asChild className="bg-forest text-on-deep border-0 p-[20px_22px_18px]" aria-label="Crop cycle">
      <section>
        <div className="cycle-top">
          {dayText}
          <div>
            <div className="cycle-stage">
              {stage.id && stage.id <= 4 ? "Stage " + stage.id + ": " : ""}
              {stage.name}
            </div>
            <div className="cycle-focus">{stage.focus}</div>
          </div>
          <div className="cycle-meta" suppressHydrationWarning>
            Kinigi, {settings.farm}
            <br />
            {hasDate && harvest ? (
              <>
                Planted{" "}
                {planted.toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" })}, harvest from{" "}
                {harvest.toLocaleDateString([], { day: "numeric", month: "short" })}
              </>
            ) : (
              <>Planting date not set</>
            )}
          </div>
        </div>
        <div className="track-wrap">
          <div className="track">
            {STAGES.map((s) => {
              const width = ((s.to - s.from + 1) / CYCLE_END) * 100;
              const cls = day > s.to ? "done" : day >= s.from ? "now" : "next";
              return (
                <div key={s.id} className={`seg ${cls}`} style={{ width: `${width}%` }}>
                  {cls === "now" ? (
                    <div
                      className="fill"
                      style={{ width: `${(((day - s.from + 1) / (s.to - s.from + 1)) * 100).toFixed(1)}%` }}
                    />
                  ) : null}
                  <b>{s.name}</b>
                  <span>
                    Days {s.from}–{s.to}
                  </span>
                </div>
              );
            })}
          </div>
          {day >= 1 && day <= CYCLE_END ? (
            <div
              className="marker"
              style={{ left: `calc(${(pct * 100).toFixed(2)}% - 1px)` }}
              title="Today"
            />
          ) : null}
        </div>
        <div className="track-scale">
          <span>Day 1</span>
          <span>Day 115</span>
        </div>
      </section>
    </Card>
  );
}

/* --------------------------------------------------------------- alert rows */

export function AlertRows({ list, max = 4 }: { list: AlertEvent[]; max?: number }) {
  if (!list.length) {
    return <div className="empty">No alerts. Every reading is inside the Kinigi spec.</div>;
  }
  return (
    <div className="flex flex-col gap-2.5">
      {list.slice(0, max).map((e) => (
        <article key={e.id} className={`alert-item ${e.level}`}>
          <AlertIcon level={e.level} />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
              <h3 className="m-0 text-sm leading-snug font-bold">{e.title}</h3>
              <span className="shrink-0 text-[11.5px] leading-5 font-medium tabular-nums text-ink-3">
                {tm(e.t)}
              </span>
            </div>
            {e.detail ? <p className="mt-1 mb-0 text-[12.5px] leading-relaxed text-ink-2">{e.detail}</p> : null}
            <div className="mt-2">
              <Badge tone={badgeTone(e.level)}>{alertLevelLabel(e.level)}</Badge>
            </div>
          </div>
        </article>
      ))}
    </div>
  );
}

/* --------------------------------------------------------------- camera card */

export function CamCard({ compact = false }: { compact?: boolean }) {
  const { device, latestVision, photoBusy, requestPhotoCheck } = useFarm();
  const [nonce, setNonce] = useState(0);
  const [failed, setFailed] = useState(false);

  // The Pi posts a still with every photo check; re-fetch it periodically so a
  // new capture appears without a page reload.
  useEffect(() => {
    const timer = window.setInterval(() => setNonce(Date.now()), 20000);
    return () => window.clearInterval(timer);
  }, []);

  const online = device?.online ?? false;
  const hasFrame = Boolean(latestVision?.has_frame);
  const stamp = latestVision?.t ?? "";

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <Icon name="cam" size={18} /> Camera view
        </CardTitle>
        <CardActions>
          <span className="text-[12.5px]">
            <span className={`dot${online ? "" : " crit"}`} aria-hidden="true" />
            {online ? "Snapshot" : "Board offline"}
          </span>
        </CardActions>
      </CardHeader>
      <div className="cam" id="cam">
        {!hasFrame || failed ? (
          <div className="cam-error small muted" role="status">
            {online
              ? "No snapshot yet. Use \u201cAsk the board for a photo check\u201d below to capture one."
              : "The board has not reported recently. The last stored snapshot appears when it reconnects."}
          </div>
        ) : (
          <img
            id="camImg"
            src={visionFrameUrl(nonce)}
            crossOrigin="use-credentials"
            alt="Latest snapshot from the board camera"
            onError={() => setFailed(true)}
          />
        )}
        <div className="cam-tag">
          <Icon name="cam" size={15} /> {device?.name || "Kinigi block A"}
        </div>
        <div className="cam-ts num" id="camTs">
          {stamp}
        </div>
      </div>
      {compact ? (
        <div className="mt-3 flex flex-wrap gap-2">
          <Button asChild variant="default">
            <a href="/health">
              <Icon name="leaf" size={16} /> Run plant health check
            </a>
          </Button>
        </div>
      ) : (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Button type="button" variant="primary" disabled={photoBusy} onClick={() => void requestPhotoCheck()}>
            <Icon name="cam" size={16} /> {photoBusy ? "Waiting for the board…" : "Ask the board for a photo check"}
          </Button>
          <span className="tiny muted">Captured and classified on the board.</span>
        </div>
      )}
    </Card>
  );
}

/* --------------------------------------------------------------- health card */

export function HealthCard() {
  const { device, latestVision } = useFarm();
  const [online, setOnline] = useState(true);

  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);

  const name = device?.name || "Greenhouse board";
  const pi = device?.online
    ? { t: name, s: "Online" + (device.age_s != null ? " · last frame " + device.age_s + "s ago" : ""), l: "good" }
    : device?.last_seen
      ? { t: name, s: "Offline · last frame " + device.last_seen, l: "crit" }
      : { t: name, s: "Waiting for the first frame", l: "crit" };

  const items: Array<[string, string, string, string]> = [
    ["chip", pi.t, pi.s, pi.l],
    ["db", "Farm database", "Saving on the server", "good"],
    [
      "cam",
      "Board camera",
      latestVision ? "Last check " + latestVision.t : "No photo check yet",
      latestVision ? "good" : "info",
    ],
    ["wifi", "Network", online ? "Connected" : "Offline", online ? "good" : "crit"],
  ];

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <Icon name="shield" size={18} /> System health
        </CardTitle>
      </CardHeader>
      <div className="health">
        {items.map(([icon, title, state, level]) => (
          <div key={title} className="hbox">
            <Icon name={icon} size={20} />
            <div>
              <div className="t">{title}</div>
              <div className="tiny">
                <span className={`dot ${level === "good" ? "" : level}`} />
                {state}
              </div>
            </div>
          </div>
        ))}
      </div>
    </Card>
  );
}

/* ---------------------------------------------------------------- trend card */

const TREND_KEYS: SensorChannel[] = ["airTemp", "rh", "soilTemp", "moist", "ph"];

/** Last-24-hours slice ending at the newest sample, so a 7-day history is not plotted here. */
function TrendChart({
  seriesKey,
  spec,
}: {
  seriesKey: SensorChannel;
  spec: RangeSpec | null;
}) {
  const { history } = useFarm();
  const latest = latestPointTime({ [seriesKey]: history[seriesKey] });
  const points = sliceWindow(history[seriesKey], latest, 24);
  const p = param(seriesKey);
  return (
    <LineChart
      series={[{ color: p.grp === "soil" ? "var(--soil)" : "var(--leaf)", pts: points }]}
      band={spec?.g ?? null}
      yLabel={p.label}
      unit={p.unit}
      formatValue={(value) => fmt(seriesKey, value)}
      h={220}
    />
  );
}

export function TrendCard() {
  const { chartKey, setChartKey, history, settings } = useFarm();
  const key = TREND_KEYS.includes(chartKey as SensorChannel) ? (chartKey as SensorChannel) : "airTemp";
  const stage = stageNow(settings.planting).id;
  const spec = specFor(key, stage);

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <Icon name="chart" size={18} /> Last 24 hours
        </CardTitle>
        <CardActions>
          <ToggleGroup
            type="single"
            value={key}
            onValueChange={(next) => next && setChartKey(next)}
            aria-label="Trend parameter"
          >
            {TREND_KEYS.map((k) => (
              <ToggleGroupItem key={k} value={k} data-chart={k} aria-label={P[k]!.label}>
                {P[k]!.label.replace(" (4 cm)", "").replace("Air temperature", "Air temp")}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </CardActions>
      </CardHeader>
      {(history[key] ?? []).length === 0 ? (
        <ChartSkeleton height={220} />
      ) : (
        <TrendChart seriesKey={key} spec={spec} />
      )}
      <div className="tiny muted">
        {P[key]!.label} in {P[key]!.unit || "pH units"}. Shaded band is the optimal range for stage{" "}
        {stage || "–"}.
      </div>
    </Card>
  );
}

/* ------------------------------------------------------------ active actuators */

export function ActiveActs() {
  const { actions } = useFarm();
  const on = ACTUATORS.filter((a) => actions[a.k]?.on);

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <Icon name="sliders" size={18} /> Automation
        </CardTitle>
        <CardActions>
          <Button asChild variant="ghost" size="sm">
            <a href="/controls">Open controls</a>
          </Button>
        </CardActions>
      </CardHeader>
      {on.length ? (
        <div className="grid g-2">
          {on.map((a) => (
            <div key={a.k} className="act on">
              <div className="grow">
                <div className="t">
                  {a.label}: {ON_WORD[a.k]}
                </div>
                <div className="why">{actions[a.k].why.join(", ")}</div>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="small muted">All actuators idle. Nothing needs correcting right now.</div>
      )}
    </Card>
  );
}

/* ------------------------------------------------------------------- ai card */

export function AiCard() {
  const { ai } = useFarm();

  const head = (
    <CardHeader>
      <CardTitle>
        <Icon name="chart" size={18} /> AI forecast
      </CardTitle>
      <CardActions className="tiny muted">1 h and 3 h ahead, from the server model</CardActions>
    </CardHeader>
  );

  if (!ai) {
    return (
      <Card>
        {head}
        <div className="grid gap-2">
          <Skeleton className="h-3.5 w-1/3" />
          <Skeleton className="h-3.5 w-full" />
          <Skeleton className="h-3.5 w-5/6" />
        </div>
        <p className="small muted mt-2 mb-0">Loading forecast…</p>
      </Card>
    );
  }
  if (!ai.ok) {
    return (
      <Card className="flex min-h-36 flex-col">
        {head}
        <DiseaseRiskLine />
        <p className="small mx-0 mb-0 mt-auto text-warn">{ai.error}</p>
      </Card>
    );
  }

  const keys = ["moist", "soilTemp", "airTemp", "rh"] as const;
  const arrow = (now: number, future: number) => {
    const delta = future - now;
    return Math.abs(delta) < 0.05 ? "→" : delta > 0 ? "↑" : "↓";
  };

  const warnings = ai.warnings ?? [];
  const faults = ai.sensor_faults ?? [];
  const outOfRange = (value: number, stage: number, channel: string) => {
    const spec = specFor(channel, stage);
    return spec && (value < spec.g[0] || value > spec.g[1]) ? "font-bold text-warn" : undefined;
  };

  return (
    <Card>
      {head}
      <DiseaseRiskLine />
      <Table>
        <THead>
          <TR>
            <TH>Parameter</TH>
            <TH>Now</TH>
            <TH>In 1 h</TH>
            <TH>In 3 h</TH>
          </TR>
        </THead>
        <TBody>
          {keys.map((key) => {
            const f = ai.forecast[key];
            if (!f) {
              return (
                <TR key={key}>
                  <TD>
                    <b>{P[key]!.label}</b>
                  </TD>
                  <TD colSpan={3} className="small muted">
                    No data — sensor not reporting
                  </TD>
                </TR>
              );
            }
            return (
              <TR key={key}>
                <TD>
                  <b>{P[key]!.label}</b>
                </TD>
                <TD className="num">{fmt(key, f.now)}</TD>
                <TD className={cn("num", outOfRange(f["1h"], ai.stage, key))}>
                  {arrow(f.now, f["1h"])} {fmt(key, f["1h"])}
                </TD>
                <TD className={cn("num", outOfRange(f["3h"], ai.stage, key))}>
                  {arrow(f.now, f["3h"])} {fmt(key, f["3h"])} {P[key]!.unit}
                </TD>
              </TR>
            );
          })}
        </TBody>
      </Table>
      {warnings.length ? (
        <div className="mt-3 flex flex-col gap-2">
          {warnings.map((w) => (
            <div key={w.action + w.message} className={`alert-item ${w.level}`}>
              <AlertIcon level={w.level} />
              <div className="min-w-0 flex-1">
                <div className="text-sm leading-snug font-bold">{w.action}</div>
                <p className="mt-1 mb-0 text-[12.5px] leading-relaxed text-ink-2">{w.message}</p>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="small muted mt-2">No threshold crossings expected in the next 3 hours.</div>
      )}
      {faults.length ? (
        <div className="mt-3 flex flex-col gap-2">
          {faults.map((fault) => {
            const copy = describeSensorFault(fault);
            return (
              <div key={fault.sensor} className="alert-item warn">
                <AlertIcon level="warn" />
                <div className="min-w-0 flex-1">
                  <div className="text-sm leading-snug font-bold">{copy.title}</div>
                  <p className="mt-1 mb-0 text-[12.5px] leading-relaxed text-ink-2">{copy.detail}</p>
                </div>
              </div>
            );
          })}
        </div>
      ) : null}
    </Card>
  );
}

/* ----------------------------------------------------------------- photo card */

const humanLabel = (label: string) => label.replace(/_/g, " ");

function rankProbs(probs: Record<string, number> | undefined, limit = 2): Array<{ label: string; prob: number }> {
  return Object.entries(probs ?? {})
    .filter(([, p]) => typeof p === "number" && Number.isFinite(p))
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([label, prob]) => ({ label, prob }));
}

function ProbBars({ rows }: { rows: Array<{ label: string; prob: number }> }) {
  if (!rows.length) return null;
  return (
    <div className="probs" aria-label="Ranked model probabilities">
      {rows.map((row, index) => (
        <div key={row.label} className={cn("prob", index === 0 && "lead")}>
          <span className="prob-label">{humanLabel(row.label)}</span>
          <span className="prob-pct num">{Math.round(row.prob * 100)}%</span>
          <span className="pbar" aria-hidden="true">
            <i style={{ width: `${Math.max(2, Math.round(row.prob * 100))}%` }} />
          </span>
        </div>
      ))}
    </div>
  );
}

export function PhotoCard({ showRequest = true }: { showRequest?: boolean }) {
  const { vision, latestVision, photoBusy, classifyPhoto, requestPhotoCheck } = useFarm();
  const tone = (label: string) =>
    label === "healthy" ? "good" : label === "uncertain" ? "info" : label.includes("late") ? "crit" : "warn";
  const known = Object.keys(vision?.probs ?? latestVision?.probs ?? {}).map(humanLabel);
  const uploadRows = vision
    ? vision.top2?.map((c) => ({ label: c.label, prob: c.prob })) ?? rankProbs(vision.probs)
    : [];

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <Icon name="leaf" size={18} /> AI photo check
        </CardTitle>
      </CardHeader>
      <p className="small muted mt-0 mr-0 mb-2.5 ml-0">
        Classify a leaf on the board or upload a close, well-lit photo. Board checks are stored on the server; uploads are
        shown for this session only.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <Button asChild variant="primary" className="w-fit">
          <label>
            <Icon name="cam" size={16} /> Analyze uploaded photo
            <input
              id="photoIn"
              type="file"
              accept="image/*"
              capture="environment"
              hidden
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) {
                  if (!file.type.startsWith("image/")) toast("Choose an image file (JPEG or PNG).");
                  else if (file.size > 15_000_000) toast("That photo is too large. Choose one under 15 MB.");
                  else if (file.size === 0) toast("That file is empty. Choose another photo.");
                  else void classifyPhoto(file);
                }
                event.target.value = "";
              }}
            />
          </label>
        </Button>
        {showRequest ? (
          <Button id="camCapture" type="button" disabled={photoBusy} onClick={() => void requestPhotoCheck()}>
            <Icon name="cam" size={16} /> {photoBusy ? "Waiting for the board…" : "Ask the board for a photo check"}
          </Button>
        ) : null}
      </div>
      <p className="tiny muted mt-2 mb-0">Capture tip: one leaf, close, even light, filling the frame.</p>
      {vision ? (
        vision.busy ? (
          <p className="small muted" role="status">
            Analysing…
          </p>
        ) : vision.error ? (
          <p className="small text-crit" role="alert">
            {vision.error}
          </p>
        ) : (
          <div className={`result ${tone(vision.label ?? "")} mt-3`}>
            <h3>
              {humanLabel(vision.label ?? "")}{" "}
              <span className="small muted">
                {Math.round((vision.confidence ?? 0) * 100)}%{" "}
                {vision.calibrated ? "calibrated confidence" : "confidence score"}
              </span>
            </h3>
            <ProbBars rows={uploadRows} />
            <p className="small mt-2 mb-0">{vision.advice}</p>
            <p className="tiny muted mt-2 mb-0">
              {vision.source || "Uploaded photo"}
              {vision.analyzedAt ? " · " + new Date(vision.analyzedAt).toLocaleTimeString() : ""}
            </p>
          </div>
        )
      ) : null}
      {latestVision ? (
        <div className={`result ${tone(latestVision.label)} mt-3`}>
          <h3>
            Board check: {humanLabel(latestVision.label)}{" "}
            <span className="small muted">
              {latestVision.confidence == null
                ? ""
                : `${Math.round(latestVision.confidence * 100)}% confidence score`}
            </span>
          </h3>
          <ProbBars rows={rankProbs(latestVision.probs)} />
          <p className="small mt-2 mb-0">{latestVision.advice}</p>
          <p className="tiny muted mt-2 mb-0">Classified on the board · {latestVision.t}</p>
        </div>
      ) : null}
      <p className="tiny muted mt-3 mb-0">
        {known.length ? `Knows ${known.join(", ")}. ` : ""}
        Trained on plain-background leaf photos, so retake unclear photos. It does not diagnose water stress; the
        score is a model output, not a field diagnosis.
      </p>
    </Card>
  );
}

/* -------------------------------------------------------------- disease risk */

const RISK_TONE: Record<PlantRiskLevel, "good" | "warn" | "crit" | "none"> = {
  low: "good",
  moderate: "warn",
  high: "crit",
  unknown: "none",
};

const RISK_WORD: Record<PlantRiskLevel, string> = {
  low: "Low",
  moderate: "Moderate",
  high: "High",
  unknown: "Unknown",
};

const RISK_TEXT: Record<PlantRiskLevel, string> = {
  low: "text-good",
  moderate: "text-warn",
  high: "text-crit",
  unknown: "text-ink-3",
};

function diseaseBadge(plantHealth: PlantHealthResponse): ReactNode {
  if (!plantHealth.ok) return null;
  const condition = plantHealth.classification?.condition;
  if (plantHealth.detected) {
    return <Badge tone="crit">{condition === "early_blight" ? "Early blight detected" : "Late blight detected"}</Badge>;
  }
  if (plantHealth.possible_disease) return <Badge tone="warn">Possible disease — low confidence</Badge>;
  if (condition === "early_stress") return <Badge tone="warn">Early water stress</Badge>;
  if (condition === "advanced_stress") return <Badge tone="crit">Advanced water stress</Badge>;
  return null;
}

/**
 * Fused late-blight risk: the forecast microclimate and the newest leaf photo
 * in one verdict. The two halves stay separate underneath (the camera cannot
 * move the climate number), exactly as `/api/plant-health` reports them.
 */
export function DiseaseRiskBand() {
  const { plantHealth, readings } = useFarm();
  const stale = Boolean(readings._meta?.stale);
  const lastSeen = readings._meta?.last_seen;

  const head = (
    <CardHeader>
      <CardTitle>
        <Icon name="shield" size={18} /> Disease risk
      </CardTitle>
      <CardActions className="tiny muted">Late blight · 1 h and 3 h ahead</CardActions>
    </CardHeader>
  );

  if (!plantHealth) {
    return (
      <Card aria-label="Disease risk" aria-busy="true">
        {head}
        <div role="status" aria-label="Loading disease risk" className="grid gap-2">
          <div className="grid gap-2" aria-hidden="true">
            <Skeleton className="h-3.5 w-1/4" />
            <Skeleton className="h-8 w-1/3" />
            <Skeleton className="h-3.5 w-full" />
          </div>
          <p className="small muted m-0">Loading the fused risk…</p>
        </div>
      </Card>
    );
  }

  if (!plantHealth.ok) {
    return (
      <Card aria-label="Disease risk">
        {head}
        <EmptyState
          icon={ShieldAlert}
          tone="warn"
          className="py-6"
          title="No verdict yet"
          description={
            <>
              {plantHealth.error ? <span className="mb-1 block font-medium text-ink-2">{plantHealth.error}</span> : null}
              The band fills once the board has sent a leaf photo or 13 sensor samples.
            </>
          }
        />
      </Card>
    );
  }

  const risk = plantHealth.risk;
  const level: PlantRiskLevel = stale ? "unknown" : risk.level;
  const forecastReady = plantHealth.forecast.available;
  const holding = forecastReady && plantHealth.forecast.method === "persistence";

  return (
    <Card aria-label="Disease risk">
      {head}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <span className={cn("text-[22px] leading-tight font-bold", RISK_TEXT[level])}>{RISK_WORD[level]}</span>
        {risk.horizon && !stale ? <Badge tone={RISK_TONE[level]}>Next {risk.horizon}</Badge> : null}
        {stale ? <Badge tone="none">Stale</Badge> : null}
        {diseaseBadge(plantHealth)}
        <span className="ml-auto flex flex-wrap items-center gap-1.5">
          <Badge tone={holding ? "warn" : "none"}>
            {forecastReady ? (holding ? "Warming up: holding current" : "Forecast 1 h + 3 h") : "No forecast yet"}
          </Badge>
          <Badge tone="none">{plantHealth.vision ? "Leaf photo" : "No leaf photo"}</Badge>
        </span>
      </div>

      {forecastReady && !stale ? (
        <div className={cn("mt-3 grid gap-x-6 gap-y-2", holding ? "grid-cols-1" : "grid-cols-2")}>
          {(holding ? (["1h"] as const) : (["1h", "3h"] as const)).map((horizon) => {
            const item = risk.horizons[horizon];
            if (!item) return null;
            return (
              <div key={horizon} className="min-w-0 border-t border-line pt-2">
                <div className="flex items-center gap-1.5 text-[12px] font-medium text-ink-3">
                  <span className={cn("size-1.5 rounded-full bg-current", RISK_TEXT[item.level])} />
                  {holding ? "Current climate (held while warming up)" : `In ${horizon.replace("h", " h")}`}
                </div>
                <div className="num mt-0.5 text-[19px] leading-tight font-bold">
                  {item.rh == null ? "—" : `${Math.round(item.rh)} %`}
                  <small className="ml-1.5 text-[12px] font-semibold text-ink-2">
                    {item.airTemp == null ? "" : `${item.airTemp.toFixed(1)} °C`}
                  </small>
                </div>
                <div className={cn("text-[11.5px] font-semibold", RISK_TEXT[item.level])}>{RISK_WORD[item.level]}</div>
              </div>
            );
          })}
        </div>
      ) : null}

      {stale ? (
        <p className="small mt-3 mb-0 text-ink-2">
          The board has not reported recently{lastSeen ? ` (last frame ${lastSeen})` : ""}, so this risk is out of date.
        </p>
      ) : (
        <p className="small mt-3 mb-0">{plantHealth.advice}</p>
      )}

      {!forecastReady && !stale ? (
        <p className="small muted mt-2 mb-0" title={plantHealth.forecast.error ?? undefined}>
          The sensor forecast is not available yet, so this is the photo result only.
        </p>
      ) : null}
      {holding && !stale ? (
        <p className="small muted mt-2 mb-0">
          Less than 3 h of readings so far, so the 1 h and 3 h cells repeat the current climate instead of a
          model forecast.
        </p>
      ) : null}

      <p className="tiny muted mt-2 mb-0">
        Simplified late-blight risk from forecast humidity and temperature — not a validated Smith-period model.
        {plantHealth.vision ? "" : " Forecast only: no leaf photo yet."}
      </p>
    </Card>
  );
}

/** One-line version for the Overview AI card. */
export function DiseaseRiskLine() {
  const { plantHealth } = useFarm();
  if (!plantHealth || !plantHealth.ok || plantHealth.risk.level === "unknown") return null;
  const level = plantHealth.risk.level;
  return (
    <div className="mt-2 flex flex-wrap items-center gap-2 text-[13px]">
      <span className={cn("size-2 rounded-full bg-current", RISK_TEXT[level])} />
      <span className={cn("font-semibold", RISK_TEXT[level])}>Disease risk {RISK_WORD[level].toLowerCase()}</span>
      {plantHealth.risk.horizon ? <span className="muted">next {plantHealth.risk.horizon}</span> : null}
      {diseaseBadge(plantHealth)}
      <a href="/health" className="ml-auto text-[12.5px] font-semibold text-leaf hover:underline">
        Plant health
      </a>
    </div>
  );
}

/* ---------------------------------------------------------------- soil helper */

export function SoilNow() {
  const { readings, live, settings } = useFarm();
  const status = live.moist ?? { lvl: "none" as Level };
  const stage = stageNow(settings.planting).id;
  return (
    <div className="small">
      <b>Soil moisture now:</b> <span className="num">{fmt("moist", readings.moist)}% FC</span>{" "}
      <Badge tone={badgeTone(status.lvl)}>{LVL_TXT[status.lvl]}</Badge>{" "}
      <span className="muted">(optimal {fmtRange("moist", stage)})</span>
    </div>
  );
}

/* -------------------------------------------------------------- stat tile */

export function StatCard({ label, value }: { label: string; value: string | number }) {
  return (
    <Card className="tile block p-3.5">
      <div className="lbl">{label}</div>
      <div className="val num" style={{ fontSize: 22 }}>
        {value}
      </div>
    </Card>
  );
}
