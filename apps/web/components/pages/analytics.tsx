"use client";

/* ==========================================================================
   Page: Analytics — history for one channel, range selector and statistics.
   ========================================================================== */

import { ChartNoAxesColumn } from "lucide-react";

import { StatCard } from "@/components/cards";
import { ChartSkeleton } from "@/components/skeletons";
import { Card, CardActions, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { PARAMS, P } from "@/lib/config";
import { fmt } from "@/lib/format";
import { Icon } from "@/lib/icons";
import { LineChart } from "@/lib/chart";
import { fmtRange, specFor } from "@/lib/spec";
import { stageNow } from "@/lib/time";
import { useFarm } from "@/state/farm-provider";

export function AnalyticsPage() {
  const { chartKey, chartRange, setChartKey, setChartRange, history, settings } = useFarm();
  const key = chartKey;
  const stage = stageNow(settings.planting).id;
  const spec = specFor(key, stage);
  // Window ends at the newest sample so the chart stays pure during render.
  const latest = Math.max(
    0,
    ...Object.values(history).flatMap((points) => points.map((p) => p.t)),
  );
  const points = latest ? (history[key] ?? []).filter((p) => p.t >= latest - chartRange * 3600e3) : [];
  const values = points.map((p) => p.v);
  const inRange = spec ? values.filter((v) => v >= spec.g[0] && v <= spec.g[1]).length : 0;
  const color = P[key]?.grp === "soil" ? "var(--soil)" : "var(--leaf)";

  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle>
            <Icon name="chart" size={18} /> Sensor history
          </CardTitle>
          <CardActions className="flex-wrap">
            <Select value={key} onValueChange={setChartKey}>
              <SelectTrigger id="anaKey" aria-label="Parameter" icon={ChartNoAxesColumn}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {PARAMS.map((p) => (
                  <SelectItem key={p.k} value={p.k}>
                    {p.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <ToggleGroup
              type="single"
              value={String(chartRange)}
              onValueChange={(next) => next && setChartRange(Number(next))}
              aria-label="Range"
            >
              {[6, 12, 24].map((h) => (
                <ToggleGroupItem key={h} value={String(h)} data-rng={h}>
                  {h} h
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          </CardActions>
        </CardHeader>
        {points.length === 0 ? (
          <ChartSkeleton height={260} />
        ) : (
          <LineChart
            series={[{ color, pts: points }]}
            band={spec?.g ?? null}
            h={260}
            yLabel={P[key]?.label}
          />
        )}
        <div className="legend mt-1.5">
          <span>
            <i style={{ background: color }} />
            {P[key]?.label} ({P[key]?.unit || "pH"})
          </span>
          <span>
            <i style={{ background: "var(--good)", opacity: 0.35 }} />
            Optimal for stage {stage || "–"}: {fmtRange(key, stage)}
          </span>
        </div>
      </Card>
      <div className="tiles">
        <StatCard label="Average" value={values.length ? fmt(key, values.reduce((a, b) => a + b, 0) / values.length) : "—"} />
        <StatCard label="Minimum" value={values.length ? fmt(key, Math.min(...values)) : "—"} />
        <StatCard label="Maximum" value={values.length ? fmt(key, Math.max(...values)) : "—"} />
        <StatCard
          label="Time in optimal"
          value={spec && values.length ? Math.round((inRange / values.length) * 100) + "%" : "—"}
        />
        <StatCard label="Samples" value={values.length} />
      </div>
    </>
  );
}
