"use client";

/* ==========================================================================
   Page: Analytics — persisted history for one channel: range controls,
   chart/table view, summary tiles, optimal-compliance breakdown and an
   all-channel snapshot.
   ========================================================================== */

import Link from "next/link";
import {
  Activity,
  ArrowDown,
  ArrowUp,
  ChartLine,
  ChartNoAxesColumn,
  DatabaseZap,
  Download,
  Info,
  Minus,
  Radio,
  RefreshCw,
  Table2,
} from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";

import { ChartSkeleton, TableSkeleton } from "@/components/skeletons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardActions, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { TBody, TD, TH, THead, TR, Table } from "@/components/ui/table";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import {
  RANGE_OPTIONS,
  buildHistoryCsv,
  computeStats,
  latestPointTime,
  sliceWindow,
  statusForValue,
  statusToneText,
} from "@/lib/analytics";
import { LineChart } from "@/lib/chart";
import { PARAMS, param } from "@/lib/config";
import { dt, fmt, tm } from "@/lib/format";
import { fmtRange, specFor } from "@/lib/spec";
import { stageNow } from "@/lib/time";
import { useFarm } from "@/state/farm-provider";

const unitLabel = (key: string) => param(key).unit || (key === "ph" ? "pH" : "");

function valueText(key: string, value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return "—";
  const unit = unitLabel(key);
  return `${fmt(key, value)}${unit ? ` ${unit}` : ""}`;
}

function MetricTile({
  label,
  value,
  sub,
  badge,
}: {
  label: string;
  value: string;
  sub?: ReactNode;
  badge?: ReactNode;
}) {
  return (
    <Card className="tile block p-3.5">
      <div className="flex items-center justify-between gap-2">
        <div className="lbl">{label}</div>
        {badge}
      </div>
      <div className="val num" style={{ fontSize: 22 }}>
        {value}
      </div>
      {sub ? <div className="tiny muted">{sub}</div> : null}
    </Card>
  );
}

function TrendArrow({ keyName, delta }: { keyName: string; delta: number | null }) {
  if (delta == null) return <span className="muted">—</span>;
  const eps = 0.5 / 10 ** param(keyName).d;
  const flat = Math.abs(delta) < eps;
  const Icon = flat ? Minus : delta > 0 ? ArrowUp : ArrowDown;
  const text = flat ? "Steady" : `${delta > 0 ? "+" : "-"}${fmt(keyName, Math.abs(delta))}`;
  return (
    <span
      className="inline-flex items-center gap-1 num"
      aria-label={flat ? "Steady" : delta > 0 ? "Rising" : "Falling"}
    >
      <Icon size={13} strokeWidth={2} aria-hidden="true" />
      {text}
    </span>
  );
}

export function AnalyticsPage() {
  const {
    chartKey,
    chartRange,
    setChartKey,
    setChartRange,
    history,
    historyLoading,
    historyError,
    reloadHistory,
    readings,
    settings,
    connected,
  } = useFarm();
  const [view, setView] = useState<"chart" | "table">("chart");

  const key = chartKey;
  const p = param(key);
  const unit = unitLabel(key);
  const stage = stageNow(settings.planting).id;
  const spec = specFor(key, stage);

  const latest = useMemo(() => latestPointTime(history), [history]);
  const points = useMemo(() => sliceWindow(history[key], latest, chartRange), [history, key, latest, chartRange]);
  const stats = useMemo(() => computeStats(points, spec), [points, spec]);
  const color = p.grp === "soil" ? "var(--soil)" : "var(--leaf)";
  const rangeLabel = RANGE_OPTIONS.find((option) => option.hours === chartRange)?.label ?? `${chartRange} h`;

  const snapshot = useMemo(
    () =>
      PARAMS.map((entry) => {
        const channelSpec = specFor(entry.k, stage);
        const channelPoints = sliceWindow(history[entry.k], latest, chartRange);
        return {
          key: entry.k,
          label: entry.label,
          stats: computeStats(channelPoints, channelSpec),
        };
      }),
    [history, latest, chartRange, stage],
  );

  const currentStatus = stats.latest ? statusForValue(spec, stats.latest.v) : null;
  const delta = stats.delta;
  const deltaFlat = delta != null ? Math.abs(delta) < 0.5 / 10 ** p.d : true;
  const DeltaIcon = deltaFlat ? Minus : (delta ?? 0) > 0 ? ArrowUp : ArrowDown;
  const deltaText =
    delta != null
      ? deltaFlat
        ? "No change vs range start"
        : `${delta > 0 ? "+" : "-"}${fmt(key, Math.abs(delta))}${unit ? ` ${unit}` : ""} vs range start`
      : null;

  const breakdownRows =
    spec && stats.count
      ? [
          {
            key: "below",
            label: "Below optimal",
            pct: stats.belowPct ?? 0,
            count: stats.below,
            color: "var(--info)",
          },
          {
            key: "optimal",
            label: "Optimal",
            pct: stats.inPct ?? 0,
            count: stats.inRange,
            color: "var(--good)",
          },
          {
            key: "above",
            label: "Above optimal",
            pct: stats.abovePct ?? 0,
            count: stats.above,
            color: "var(--warn)",
          },
        ]
      : [];

  const handleExport = () => {
    if (!points.length) return;
    const csv = buildHistoryCsv(p.label, unit, points, spec);
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `agri-atlas-${key}-${chartRange}h-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const initialLoading = historyLoading && points.length === 0 && !historyError;
  const tablePoints = view === "table" ? [...points].reverse() : [];

  return (
    <>
      <Card>
        <div className="ana-toolbar">
          <Select value={key} onValueChange={setChartKey}>
            <SelectTrigger
              id="anaKey"
              aria-label="Channel"
              icon={ChartNoAxesColumn}
              className="h-11 w-[220px] max-w-full"
            >
              <SelectValue placeholder="Select channel" />
            </SelectTrigger>
            <SelectContent>
              {PARAMS.map((entry) => (
                <SelectItem key={entry.k} value={entry.k}>
                  {entry.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <ToggleGroup
            type="single"
            value={String(chartRange)}
            onValueChange={(next) => next && setChartRange(Number(next))}
            aria-label="Range"
            className="h-11 rounded-[8px]"
          >
            {RANGE_OPTIONS.map((option) => (
              <ToggleGroupItem
                key={option.hours}
                value={String(option.hours)}
                data-rng={option.hours}
                className="h-full px-3.5"
              >
                {option.label}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
          <div className="ana-toolbar-right">
            <ToggleGroup
              type="single"
              value={view}
              onValueChange={(next) => {
                if (next === "chart" || next === "table") setView(next);
              }}
              aria-label="View"
              className="h-11 rounded-[8px]"
            >
              <ToggleGroupItem
                value="chart"
                aria-label="Chart view"
                className="inline-flex h-full items-center gap-1.5 px-3.5"
              >
                <ChartLine size={14} strokeWidth={1.9} aria-hidden="true" />
                Chart
              </ToggleGroupItem>
              <ToggleGroupItem
                value="table"
                aria-label="Table view"
                className="inline-flex h-full items-center gap-1.5 px-3.5"
              >
                <Table2 size={14} strokeWidth={1.9} aria-hidden="true" />
                Table
              </ToggleGroupItem>
            </ToggleGroup>
            <Button
              type="button"
              onClick={handleExport}
              disabled={points.length === 0}
              title="Download the visible range as CSV"
              className="h-11 rounded-[8px] px-[18px]"
            >
              <Download size={15} strokeWidth={1.9} aria-hidden="true" />
              Export CSV
            </Button>
          </div>
        </div>
      </Card>

      <Card aria-busy={historyLoading}>
        <CardHeader>
          <CardTitle>
            <ChartLine size={18} strokeWidth={1.9} aria-hidden="true" />
            {p.label}
            <span className="tiny muted" style={{ fontWeight: 500 }}>
              {rangeLabel}
            </span>
          </CardTitle>
          <CardActions>
            <Badge tone={connected ? "good" : "none"} title={connected ? "Live readings connected" : "Live feed offline"}>
              <span
                aria-hidden="true"
                style={{
                  display: "inline-block",
                  width: 7,
                  height: 7,
                  borderRadius: "50%",
                  background: "currentColor",
                }}
              />
              {connected ? "Live" : "Offline"}
            </Badge>
          </CardActions>
        </CardHeader>

        {historyError && points.length > 0 ? (
          <div className="note mb-2" role="status">
            <Info size={16} strokeWidth={1.9} aria-hidden="true" />
            <span className="grow">{"Couldn't refresh history — showing the samples already loaded."}</span>
            <Button type="button" size="sm" onClick={reloadHistory}>
              <RefreshCw size={13} strokeWidth={1.9} aria-hidden="true" />
              Retry
            </Button>
          </div>
        ) : null}

        {view === "table" ? (
          initialLoading ? (
            <TableSkeleton rows={5} />
          ) : historyError && points.length === 0 ? (
            <EmptyState
              icon={Info}
              tone="crit"
              role="alert"
              title="Could not load history"
              description={historyError}
              action={
                <>
                  <Button type="button" variant="primary" size="sm" onClick={reloadHistory}>
                    <RefreshCw size={13} strokeWidth={1.9} aria-hidden="true" />
                    Try again
                  </Button>
                  <Button asChild size="sm">
                    <Link href="/monitoring">
                      <Radio size={13} strokeWidth={1.9} aria-hidden="true" />
                      Open monitoring
                    </Link>
                  </Button>
                </>
              }
            />
          ) : points.length === 0 ? (
            <EmptyState
              icon={DatabaseZap}
              title="No history yet"
              description="Readings are stored every minute as the board reports. Come back after the first samples arrive, or check live readings on Monitoring."
              action={
                <>
                  <Button asChild variant="primary" size="sm">
                    <Link href="/monitoring">
                      <Radio size={13} strokeWidth={1.9} aria-hidden="true" />
                      Open monitoring
                    </Link>
                  </Button>
                  <Button type="button" size="sm" onClick={reloadHistory}>
                    <RefreshCw size={13} strokeWidth={1.9} aria-hidden="true" />
                    Refresh
                  </Button>
                </>
              }
            />
          ) : (
            <div className="ana-table-wrap" style={{ maxHeight: 340 }}>
              <Table aria-label={`${p.label} samples in the last ${rangeLabel}`}>
                <THead>
                  <TR>
                    <TH scope="col">Time</TH>
                    <TH scope="col">Value{unit ? ` (${unit})` : ""}</TH>
                    <TH scope="col">Status</TH>
                  </TR>
                </THead>
                <TBody>
                  {tablePoints.map((point, index) => {
                    const status = statusForValue(spec, point.v);
                    return (
                      <TR key={`${point.t}-${point.v}-${index}`}>
                        <TD className="whitespace-nowrap num">{dt(point.t)}</TD>
                        <TD className="whitespace-nowrap num font-semibold">{fmt(key, point.v)}</TD>
                        <TD>
                          <Badge tone={status.tone} title={status.label}>
                            {statusToneText(status)}
                          </Badge>
                        </TD>
                      </TR>
                    );
                  })}
                </TBody>
              </Table>
            </div>
          )
        ) : initialLoading ? (
          <ChartSkeleton height={260} />
        ) : historyError && points.length === 0 ? (
          <EmptyState
            icon={Info}
            tone="crit"
            role="alert"
            title="Could not load history"
            description={historyError}
            action={
              <>
                <Button type="button" variant="primary" size="sm" onClick={reloadHistory}>
                  <RefreshCw size={13} strokeWidth={1.9} aria-hidden="true" />
                  Try again
                </Button>
                <Button asChild size="sm">
                  <Link href="/monitoring">
                    <Radio size={13} strokeWidth={1.9} aria-hidden="true" />
                    Open monitoring
                  </Link>
                </Button>
              </>
            }
          />
        ) : points.length === 0 ? (
          <EmptyState
            icon={DatabaseZap}
            title="No history yet"
            description="Readings are stored every minute as the board reports. Come back after the first samples arrive, or check live readings on Monitoring."
            action={
              <>
                <Button asChild variant="primary" size="sm">
                  <Link href="/monitoring">
                    <Radio size={13} strokeWidth={1.9} aria-hidden="true" />
                    Open monitoring
                  </Link>
                </Button>
                <Button type="button" size="sm" onClick={reloadHistory}>
                  <RefreshCw size={13} strokeWidth={1.9} aria-hidden="true" />
                  Refresh
                </Button>
              </>
            }
          />
        ) : (
          <LineChart
            series={[{ color, pts: points }]}
            band={spec?.g ?? null}
            h={260}
            yLabel={p.label}
            unit={unit}
            formatValue={(value) => fmt(key, value)}
          />
        )}

        {view === "chart" && points.length > 0 ? (
          <div className="legend mt-1.5">
            <span>
              <i style={{ background: color }} />
              {p.label}
              {unit ? ` (${unit})` : ""}
            </span>
            {spec ? (
              <>
                <span>
                  <i style={{ background: "var(--good)", opacity: 0.35 }} />
                  Optimal for stage {stage || "–"}: {fmtRange(key, stage)}
                </span>
                <span>
                  <i style={{ background: "var(--warn)" }} />
                  Outside optimal range
                </span>
              </>
            ) : null}
          </div>
        ) : null}
        <div className="tiny muted mt-1.5">
          {p.label} in {unit || "pH"}. History is stored server-side; live readings fill in between stored
          samples.
        </div>
      </Card>

      <div className="tiles">
        <MetricTile
          label="Current"
          value={valueText(key, stats.latest?.v)}
          badge={
            currentStatus ? (
              <Badge tone={currentStatus.tone} title={currentStatus.label}>
                {statusToneText(currentStatus)}
              </Badge>
            ) : undefined
          }
          sub={
            deltaText ? (
              <span className="inline-flex items-center gap-1">
                <DeltaIcon size={12} strokeWidth={2} aria-hidden="true" />
                {deltaText}
              </span>
            ) : stats.latest ? (
              tm(stats.latest.t)
            ) : (
              "No samples in range"
            )
          }
        />
        <MetricTile
          label="Average"
          value={valueText(key, stats.average)}
          sub={stats.count ? `Mean over ${rangeLabel}` : undefined}
        />
        <MetricTile
          label="Minimum"
          value={valueText(key, stats.min?.v)}
          sub={stats.min ? dt(stats.min.t) : undefined}
        />
        <MetricTile
          label="Maximum"
          value={valueText(key, stats.max?.v)}
          sub={stats.max ? dt(stats.max.t) : undefined}
        />
        <MetricTile
          label="Time in optimal"
          value={stats.inPct == null ? "—" : `${Math.round(stats.inPct)}%`}
          sub={spec ? `${stats.inRange} of ${stats.count} samples` : "No optimal range for stage"}
        />
        <MetricTile
          label="Samples"
          value={stats.count.toLocaleString()}
          sub={`${rangeLabel} window`}
        />
      </div>

      <div className="ana-split">
        <Card>
          <CardHeader>
            <CardTitle>
              <Activity size={18} strokeWidth={1.9} aria-hidden="true" />
              Optimal compliance
            </CardTitle>
            <CardActions>
              <span className="tiny muted">{spec ? fmtRange(key, stage) : `Stage ${stage}`}</span>
            </CardActions>
          </CardHeader>
          {!spec ? (
            <div className="note">
              <Info size={16} strokeWidth={1.9} aria-hidden="true" />
              <span>No optimal range is defined for {p.label.toLowerCase()} at this stage.</span>
            </div>
          ) : stats.count === 0 ? (
            <EmptyState
              icon={Activity}
              title="No samples in this range"
              description={`Nothing was stored in the ${rangeLabel} window. Try a wider range to see more of the history.`}
              className="py-7"
              action={
                chartRange !== 168 ? (
                  <Button type="button" size="sm" onClick={() => setChartRange(168)}>
                    Show 7 d
                  </Button>
                ) : undefined
              }
            />
          ) : (
            <>
              <div className="flex items-baseline gap-2">
                <span className="num" style={{ fontSize: 26, fontWeight: 700 }}>
                  {Math.round(stats.inPct ?? 0)}%
                </span>
                <span className="muted small">
                  of samples in the optimal range ({fmtRange(key, stage)})
                </span>
              </div>
              <div
                className="ana-bar mt-2.5"
                role="img"
                aria-label={breakdownRows
                  .map((row) => `${row.label}: ${Math.round(row.pct)}%, ${row.count} samples`)
                  .join("; ")}
              >
                {breakdownRows.map((row) => (
                  <i
                    key={row.key}
                    title={`${row.label}: ${Math.round(row.pct)}%`}
                    style={{ width: `${row.pct}%`, background: row.color }}
                  />
                ))}
              </div>
              <div className="ana-breakdown">
                {breakdownRows.map((row) => (
                  <div key={row.key} className="ana-breakdown-row">
                    <span className="ana-swatch" style={{ background: row.color }} aria-hidden="true" />
                    <span className="font-semibold">{row.label}</span>
                    <span className="muted num">
                      {row.count} {row.count === 1 ? "sample" : "samples"} · {Math.round(row.pct)}%
                    </span>
                  </div>
                ))}
              </div>
            </>
          )}
        </Card>

        <Card aria-busy={initialLoading}>
          <CardHeader>
            <CardTitle>
              <Table2 size={18} strokeWidth={1.9} aria-hidden="true" />
              All channels
            </CardTitle>
            <CardActions>
              <span className="tiny muted">Click a row to chart it</span>
            </CardActions>
          </CardHeader>
          {initialLoading ? (
            <TableSkeleton rows={5} />
          ) : latest === 0 ? (
            <EmptyState
              icon={DatabaseZap}
              title="No history yet"
              description="Saved samples for every channel will appear here once the board starts reporting."
              className="py-7"
              action={
                <Button asChild variant="primary" size="sm">
                  <Link href="/monitoring">
                    <Radio size={13} strokeWidth={1.9} aria-hidden="true" />
                    Open monitoring
                  </Link>
                </Button>
              }
            />
          ) : (
            <div className="ana-table-wrap">
              <Table aria-label="All channels snapshot">
                <THead>
                  <TR>
                    <TH scope="col">Channel</TH>
                    <TH scope="col">Current</TH>
                    <TH scope="col">Average</TH>
                    <TH scope="col">Min – Max</TH>
                    <TH scope="col">In optimal</TH>
                    <TH scope="col">Trend</TH>
                  </TR>
                </THead>
                <TBody>
                  {snapshot.map((row) => {
                    const live = readings[row.key];
                    const current = typeof live === "number" && Number.isFinite(live) ? live : row.stats.latest?.v;
                    const rowUnit = unitLabel(row.key);
                    const minMax =
                      row.stats.min && row.stats.max
                        ? `${fmt(row.key, row.stats.min.v)} – ${fmt(row.key, row.stats.max.v)}`
                        : "—";
                    const active = row.key === key;
                    return (
                      <TR
                        key={row.key}
                        className="ana-row"
                        data-active={active ? "true" : "false"}
                        onClick={() => setChartKey(row.key)}
                      >
                        <TD>
                          <button
                            type="button"
                            className="ana-channel"
                            onClick={(event) => {
                              event.stopPropagation();
                              setChartKey(row.key);
                            }}
                            aria-pressed={active}
                            title={`Show ${row.label} on the chart`}
                          >
                            {row.label}
                          </button>
                          <div className="tiny muted">{rowUnit || "pH"}</div>
                        </TD>
                        <TD className="whitespace-nowrap num">
                          {current == null ? "—" : `${fmt(row.key, current)}${rowUnit ? ` ${rowUnit}` : ""}`}
                        </TD>
                        <TD className="whitespace-nowrap num">
                          {row.stats.average == null ? "—" : fmt(row.key, row.stats.average)}
                        </TD>
                        <TD className="whitespace-nowrap num">{minMax}</TD>
                        <TD className="whitespace-nowrap num">
                          {row.stats.inPct == null ? "—" : `${Math.round(row.stats.inPct)}%`}
                        </TD>
                        <TD className="whitespace-nowrap">
                          <TrendArrow keyName={row.key} delta={row.stats.delta} />
                        </TD>
                      </TR>
                    );
                  })}
                </TBody>
              </Table>
            </div>
          )}
        </Card>
      </div>
    </>
  );
}
