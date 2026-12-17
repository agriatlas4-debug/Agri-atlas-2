/* ==========================================================================
   Chart — dependency-free SVG line chart with an optional optimal band.
   Area fill, min/max callouts, out-of-range markers, gaps for missing
   samples and a hover/touch crosshair tooltip.
   ========================================================================== */

"use client";

import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";

import { dt, tm } from "./format";
import type { Point } from "./spec";

export interface Series {
  color: string;
  pts: Point[];
}

interface MappedPoint extends Point {
  x: number;
  y: number;
}

interface MappedSeries {
  color: string;
  segments: MappedPoint[][];
  lines: string[];
  areas: string[];
  last: MappedPoint | null;
}

export interface LineChartProps {
  series: Series[];
  band?: [number, number] | null;
  h?: number;
  w?: number;
  yLabel?: string;
  formatValue?: (value: number) => string;
  unit?: string;
  /** Override the automatic gap threshold (ms) that breaks the line. */
  gapMs?: number;
  callouts?: boolean;
}

/** Median spacing × 5, never under five minutes — a missing stretch breaks the line. */
function gapThreshold(points: Point[], override?: number): number {
  if (override && override > 0) return override;
  const deltas: number[] = [];
  for (let i = 1; i < points.length; i++) {
    const delta = points[i]!.t - points[i - 1]!.t;
    if (delta > 0) deltas.push(delta);
  }
  if (!deltas.length) return Number.POSITIVE_INFINITY;
  deltas.sort((a, b) => a - b);
  const median = deltas[Math.floor(deltas.length / 2)] ?? 0;
  return Math.max(median * 5, 5 * 60_000);
}

function splitSegments(points: Point[], maxGap: number): Point[][] {
  const segments: Point[][] = [];
  let current: Point[] = [];
  for (const point of points) {
    const previous = current[current.length - 1];
    if (previous && point.t - previous.t > maxGap) {
      if (current.length) segments.push(current);
      current = [];
    }
    current.push(point);
  }
  if (current.length) segments.push(current);
  return segments;
}

function pathFor(points: MappedPoint[]): string {
  return points.map((p, i) => (i ? "L" : "M") + p.x.toFixed(1) + "," + p.y.toFixed(1)).join("");
}

function bandStatus(band: [number, number] | null, value: number): { color: string; text: string } {
  if (!band) return { color: "var(--ink-3)", text: "No optimal range" };
  if (value < band[0]) return { color: "var(--warn)", text: "Below optimal" };
  if (value > band[1]) return { color: "var(--warn)", text: "Above optimal" };
  return { color: "var(--good)", text: "In optimal range" };
}

export function LineChart({
  series,
  band = null,
  h,
  w,
  yLabel = "",
  formatValue,
  unit = "",
  gapMs,
  callouts = true,
}: LineChartProps) {
  const [small, setSmall] = useState(false);
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const gradientId = `ana-grad-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;

  useEffect(() => {
    const mq = window.matchMedia("(max-width: 600px)");
    const update = () => setSmall(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);

  const width = w ?? (small ? 420 : 700);
  const height = h ?? (small ? 230 : 210);

  const geom = useMemo(() => {
    const cleaned = series.map((s) => ({
      color: s.color,
      pts: s.pts
        .filter((p) => Number.isFinite(p.t) && Number.isFinite(p.v))
        .slice()
        .sort((a, b) => a.t - b.t),
    }));
    const primaryPts = cleaned[0]?.pts ?? [];
    if (!primaryPts.length) return null;

    const allValues = cleaned.flatMap((s) => s.pts.map((p) => p.v));
    const dataMin = Math.min(...allValues);
    let lo = dataMin;
    let hi = Math.max(...allValues);
    if (band) {
      lo = Math.min(lo, band[0]);
      hi = Math.max(hi, band[1]);
    }
    if (hi - lo < 1e-6) {
      hi += 1;
      lo -= 1;
    }
    const pad = (hi - lo) * 0.12;
    lo -= pad;
    hi += pad;
    if (lo < 0 && dataMin >= 0) lo = Math.max(lo, 0);

    const times = cleaned.flatMap((s) => s.pts.map((p) => p.t));
    const t0 = Math.min(...times);
    const t1 = Math.max(...times);
    const L = 44;
    const R = 12;
    const T = 12;
    const B = 26;
    const iw = Math.max(1, width - L - R);
    const ih = Math.max(1, height - T - B);
    const X = (t: number) => L + (t1 === t0 ? iw / 2 : ((t - t0) / (t1 - t0)) * iw);
    const Y = (v: number) => T + ih - ((v - lo) / (hi - lo)) * ih;
    const baseY = T + ih;
    const maxGap = gapThreshold(primaryPts, gapMs);

    const mapped: MappedSeries[] = cleaned.map((s) => {
      const segments = splitSegments(s.pts, maxGap)
        .map((seg) => seg.map((p) => ({ ...p, x: X(p.t), y: Y(p.v) })))
        .filter((seg) => seg.length > 0);
      const lines = segments.map(pathFor);
      const areas = segments
        .filter((seg) => seg.length > 1)
        .map(
          (seg) =>
            pathFor(seg) +
            `L${seg[seg.length - 1]!.x.toFixed(1)},${baseY.toFixed(1)}` +
            `L${seg[0]!.x.toFixed(1)},${baseY.toFixed(1)}Z`,
        );
      const lastPoint = s.pts[s.pts.length - 1];
      const last = lastPoint ? { ...lastPoint, x: X(lastPoint.t), y: Y(lastPoint.v) } : null;
      return { color: s.color, segments, lines, areas, last };
    });

    const yTicks: Array<{ value: number; y: number }> = [];
    for (let i = 0; i <= 4; i++) {
      const value = lo + ((hi - lo) * i) / 4;
      yTicks.push({ value, y: Y(value) });
    }
    const span = t1 - t0;
    const xTicks: Array<{ t: number; x: number; anchor: "start" | "middle" | "end" }> = [];
    const xCount = t1 === t0 ? 1 : 5;
    for (let i = 0; i < xCount; i++) {
      const t = xCount === 1 ? t0 : t0 + (span * i) / 4;
      xTicks.push({
        t,
        x: X(t),
        anchor: xCount === 1 ? "middle" : i === 0 ? "start" : i === xCount - 1 ? "end" : "middle",
      });
    }

    const mappedPrimary = mapped[0]?.segments.flat() ?? [];
    let minPoint = primaryPts[0]!;
    let maxPoint = primaryPts[0]!;
    for (const point of primaryPts) {
      if (point.v < minPoint.v) minPoint = point;
      if (point.v > maxPoint.v) maxPoint = point;
    }

    const outMarkers: MappedPoint[] = [];
    if (band) {
      for (const point of mappedPrimary) {
        if (point.v < band[0] || point.v > band[1]) outMarkers.push(point);
      }
    }
    const markerStride = Math.max(1, Math.ceil(outMarkers.length / 400));
    const markers = outMarkers.filter((_, i) => i % markerStride === 0);

    const bandRect = band
      ? (() => {
          const top = Y(Math.min(band[1], hi));
          const bottom = Y(Math.max(band[0], lo));
          if (bottom <= top) return null;
          return { x: L, y: top, width: iw, height: bottom - top, top, bottom };
        })()
      : null;

    return {
      mapped,
      primaryPts: mappedPrimary,
      t0,
      t1,
      span,
      L,
      R,
      T,
      B,
      iw,
      ih,
      lo,
      hi,
      X,
      Y,
      yTicks,
      xTicks,
      minPoint,
      maxPoint,
      markers,
      bandRect,
    };
  }, [series, band, width, height, gapMs]);

  if (!geom) return <div className="empty">No data yet.</div>;

  const show = formatValue ?? ((value: number) => (Math.abs(value) >= 100 ? value.toFixed(0) : value.toFixed(1)));
  const multiDay = geom.span > 30 * 3600e3;
  const stamp = (t: number) =>
    multiDay
      ? new Date(t).toLocaleString([], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })
      : tm(t);
  const xTickLabel = (t: number) =>
    multiDay ? new Date(t).toLocaleDateString([], { day: "numeric", month: "short" }) : tm(t);

  const hovered =
    hoverIndex != null && hoverIndex >= 0 && hoverIndex < geom.primaryPts.length
      ? geom.primaryPts[hoverIndex]!
      : null;

  const handlePointer = (event: ReactPointerEvent<SVGSVGElement>) => {
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return;
    const px = ((event.clientX - rect.left) / rect.width) * width;
    const targetT =
      geom.t1 === geom.t0
        ? geom.t0
        : geom.t0 + ((px - geom.L) / geom.iw) * (geom.t1 - geom.t0);
    const pts = geom.primaryPts;
    let loIndex = 0;
    let hiIndex = pts.length - 1;
    while (loIndex < hiIndex) {
      const mid = (loIndex + hiIndex) >> 1;
      if (pts[mid]!.t < targetT) loIndex = mid + 1;
      else hiIndex = mid;
    }
    let best = loIndex;
    if (loIndex > 0) {
      const prev = loIndex - 1;
      if (Math.abs(pts[prev]!.t - targetT) < Math.abs(pts[loIndex]!.t - targetT)) best = prev;
    }
    setHoverIndex((current) => (current === best ? current : best));
  };

  const tooltipWidth = 182;
  const tooltipHeight = 58;
  let tooltip: ReactNode = null;
  if (hovered) {
    const status = bandStatus(band, hovered.v);
    const boxX =
      hovered.x + 12 + tooltipWidth <= width - geom.R
        ? hovered.x + 12
        : Math.max(geom.L, hovered.x - 12 - tooltipWidth);
    const boxY = geom.T + 6;
    tooltip = (
      <g pointerEvents="none">
        <line
          x1={hovered.x}
          x2={hovered.x}
          y1={geom.T}
          y2={geom.T + geom.ih}
          stroke="var(--ink-3)"
          strokeWidth="1"
          strokeDasharray="3 3"
          opacity=".8"
        />
        <circle cx={hovered.x} cy={hovered.y} r="4.5" fill={series[0]?.color ?? "var(--leaf)"} stroke="var(--card)" strokeWidth="2" />
        <g transform={`translate(${boxX.toFixed(1)},${boxY.toFixed(1)})`}>
          <rect
            width={tooltipWidth}
            height={tooltipHeight}
            rx="8"
            fill="var(--card)"
            stroke="var(--line)"
            filter="drop-shadow(0 4px 10px rgba(0,0,0,.12))"
          />
          <text x="10" y="16" fontSize="10.5" fill="var(--ink-3)">
            {dt(hovered.t)}
          </text>
          <text x="10" y="34" fontSize="14" fontWeight="700" fill="var(--ink)" className="num">
            {show(hovered.v)}
            {unit ? ` ${unit}` : ""}
          </text>
          <circle cx="13" cy="46" r="3" fill={status.color} />
          <text x="21" y="49.5" fontSize="10.5" fontWeight="600" fill={status.color}>
            {status.text}
          </text>
        </g>
      </g>
    );
  }

  const renderCallout = (kind: "min" | "max", point: Point, x: number, y: number) => {
    const value = show(point.v) + (unit ? ` ${unit}` : "");
    const text = `${kind === "min" ? "Min" : "Max"} ${value} · ${stamp(point.t)}`;
    const approxWidth = text.length * 5.3 + 12;
    const cx = Math.max(geom.L + approxWidth / 2, Math.min(width - geom.R - approxWidth / 2, x));
    const below = kind === "min";
    let ty = below ? y + 15 : y - 9;
    if (below && ty > geom.T + geom.ih - 2) ty = y - 9;
    if (!below && ty < geom.T + 11) ty = y + 15;
    return (
      <g key={kind} pointerEvents="none">
        <circle cx={x} cy={y} r="3.4" fill="var(--card)" stroke="var(--ink-2)" strokeWidth="1.5" />
        <text
          x={cx}
          y={ty}
          textAnchor="middle"
          fontSize="10.5"
          fontWeight="600"
          fill="var(--ink-2)"
          stroke="var(--card)"
          strokeWidth="3"
          paintOrder="stroke"
        >
          {text}
        </text>
      </g>
    );
  };

  const minMapped = geom.primaryPts.find((p) => p.t === geom.minPoint.t && p.v === geom.minPoint.v) ?? { ...geom.minPoint, x: geom.X(geom.minPoint.t), y: geom.Y(geom.minPoint.v) };
  const maxMapped = geom.primaryPts.find((p) => p.t === geom.maxPoint.t && p.v === geom.maxPoint.v) ?? { ...geom.maxPoint, x: geom.X(geom.maxPoint.t), y: geom.Y(geom.maxPoint.v) };
  const sameExtremes = geom.minPoint.t === geom.maxPoint.t && geom.minPoint.v === geom.maxPoint.v;

  return (
    <svg
      ref={svgRef}
      className="chart"
      viewBox={`0 0 ${width} ${height}`}
      role="img"
      aria-label={`${yLabel} trend`}
      style={{ touchAction: "pan-y", cursor: "crosshair" }}
      onPointerMove={handlePointer}
      onPointerDown={handlePointer}
      onPointerLeave={() => setHoverIndex(null)}
      onPointerCancel={() => setHoverIndex(null)}
    >
      <defs>
        {geom.mapped.map((s, index) => (
          <linearGradient key={`grad-${index}`} id={`${gradientId}-${index}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={s.color} stopOpacity="0.22" />
            <stop offset="100%" stopColor={s.color} stopOpacity="0.02" />
          </linearGradient>
        ))}
      </defs>

      {geom.bandRect ? (
        <>
          <rect
            x={geom.bandRect.x}
            y={geom.bandRect.y}
            width={geom.bandRect.width}
            height={geom.bandRect.height}
            fill="var(--good)"
            opacity=".10"
          />
          <line
            x1={geom.L}
            x2={width - geom.R}
            y1={geom.bandRect.top}
            y2={geom.bandRect.top}
            stroke="var(--good)"
            strokeWidth="1"
            strokeDasharray="4 4"
            opacity=".28"
          />
          <line
            x1={geom.L}
            x2={width - geom.R}
            y1={geom.bandRect.bottom}
            y2={geom.bandRect.bottom}
            stroke="var(--good)"
            strokeWidth="1"
            strokeDasharray="4 4"
            opacity=".28"
          />
          <text
            x={width - geom.R - 4}
            y={geom.bandRect.top + 12}
            textAnchor="end"
            fontSize="10.5"
            fill="var(--good)"
            fontWeight="600"
          >
            optimal
          </text>
        </>
      ) : null}

      {geom.yTicks.map((tick, i) => {
        const label = Math.abs(geom.hi - geom.lo) < 5 ? tick.value.toFixed(1) : Math.abs(geom.hi - geom.lo) < 20 ? tick.value.toFixed(0) : Math.round(tick.value);
        return (
          <g key={`y${i}`}>
            <line x1={geom.L} x2={width - geom.R} y1={tick.y} y2={tick.y} stroke="var(--line)" />
            <text x={geom.L - 6} y={tick.y + 4} textAnchor="end" fontSize="11" fill="var(--ink-3)">
              {label}
            </text>
          </g>
        );
      })}
      {geom.xTicks.map((tick, i) => (
        <text
          key={`x${i}`}
          x={tick.x}
          y={height - 6}
          textAnchor={tick.anchor}
          fontSize="11"
          fill="var(--ink-3)"
        >
          {xTickLabel(tick.t)}
        </text>
      ))}

      {geom.mapped.map((s, index) => (
        <g key={`area-${index}`}>
          {s.areas.map((d, i) => (
            <path key={i} d={d} fill={`url(#${gradientId}-${index})`} />
          ))}
        </g>
      ))}

      {geom.mapped.map((s, index) => (
        <g key={`line-${index}`}>
          {s.lines.map((d, i) => (
            <path
              key={i}
              d={d}
              fill="none"
              stroke={s.color}
              strokeWidth="2"
              strokeLinejoin="round"
              strokeLinecap="round"
            />
          ))}
          {s.last ? (
            <circle cx={s.last.x} cy={s.last.y} r="3.5" fill={s.color} stroke="var(--card)" strokeWidth="1.5" />
          ) : null}
        </g>
      ))}

      {geom.bandRect
        ? geom.markers.map((point, i) => (
            <circle
              key={`out-${i}`}
              cx={point.x}
              cy={point.y}
              r="2.3"
              fill="var(--warn)"
              stroke="var(--card)"
              strokeWidth="0.8"
              opacity=".9"
            />
          ))
        : null}

      {callouts && geom.primaryPts.length > 1
        ? [
            renderCallout("min", geom.minPoint, minMapped.x, minMapped.y),
            sameExtremes ? null : renderCallout("max", geom.maxPoint, maxMapped.x, maxMapped.y),
          ]
        : null}

      {tooltip}
    </svg>
  );
}
