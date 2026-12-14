/* ==========================================================================
   Chart — dependency-free SVG line chart with an optional optimal band.
   ========================================================================== */

"use client";

import { useEffect, useState, type ReactNode } from "react";

import type { Point } from "./spec";
import { tm } from "./format";

export interface Series {
  color: string;
  pts: Point[];
}

export function LineChart({
  series,
  band,
  h,
  w,
  yLabel = "",
}: {
  series: Series[];
  band?: [number, number] | null;
  h?: number;
  w?: number;
  yLabel?: string;
}) {
  const [small, setSmall] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(max-width: 600px)");
    const update = () => setSmall(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);

  const width = w ?? (small ? 420 : 700);
  const height = h ?? (small ? 230 : 210);
  const all = series.flatMap((s) => s.pts.map((p) => p.v)).filter((v) => v != null && !Number.isNaN(v));
  if (!all.length) return <div className="empty">No data yet.</div>;

  let lo = Math.min(...all);
  let hi = Math.max(...all);
  if (band) {
    lo = Math.min(lo, band[0]);
    hi = Math.max(hi, Math.min(band[1], hi + (band[1] - band[0])));
  }
  if (hi - lo < 1e-6) {
    hi += 1;
    lo -= 1;
  }
  const pad = (hi - lo) * 0.12;
  lo -= pad;
  hi += pad;
  if (lo < 0 && Math.min(...all) >= 0) lo = Math.max(lo, 0);

  const times = series.flatMap((s) => s.pts.map((p) => p.t));
  const t0 = Math.min(...times);
  const t1 = Math.max(...times);
  const L = 44;
  const R = 10;
  const T = 10;
  const B = 26;
  const iw = width - L - R;
  const ih = height - T - B;
  const X = (t: number) => L + (t1 === t0 ? 0 : ((t - t0) / (t1 - t0)) * iw);
  const Y = (v: number) => T + ih - ((v - lo) / (hi - lo)) * ih;

  const grid: ReactNode[] = [];
  for (let i = 0; i <= 4; i++) {
    const v = lo + ((hi - lo) * i) / 4;
    const y = Y(v);
    const label = Math.abs(hi - lo) < 5 ? v.toFixed(1) : Math.round(v);
    grid.push(
      <g key={`y${i}`}>
        <line x1={L} x2={width - R} y1={y} y2={y} stroke="var(--line)" />
        <text x={L - 6} y={y + 4} textAnchor="end" fontSize="11" fill="var(--ink-3)">
          {label}
        </text>
      </g>,
    );
  }
  for (let i = 0; i <= 4; i++) {
    const t = t0 + ((t1 - t0) * i) / 4;
    const anchor = i === 0 ? "start" : i === 4 ? "end" : "middle";
    grid.push(
      <text key={`x${i}`} x={X(t)} y={height - 6} textAnchor={anchor} fontSize="11" fill="var(--ink-3)">
        {tm(t)}
      </text>,
    );
  }

  let bandRect: ReactNode = null;
  if (band) {
    const y1 = Y(Math.min(band[1], hi));
    const y2 = Y(Math.max(band[0], lo));
    if (y2 > y1) {
      bandRect = (
        <>
          <rect x={L} y={y1} width={iw} height={y2 - y1} fill="var(--good)" opacity=".12" />
          <text x={width - R - 4} y={y1 + 13} textAnchor="end" fontSize="11" fill="var(--good)" fontWeight="600">
            optimal
          </text>
        </>
      );
    }
  }

  const lines = series.map((s, index) => {
    const d = s.pts
      .filter((p) => p.v != null)
      .map((p, i) => (i ? "L" : "M") + X(p.t).toFixed(1) + "," + Y(p.v).toFixed(1))
      .join("");
    const last = s.pts[s.pts.length - 1];
    const dot = last && last.v != null ? <circle cx={X(last.t)} cy={Y(last.v)} r="3.5" fill={s.color} /> : null;
    return (
      <g key={`s${index}`}>
        <path d={d} fill="none" stroke={s.color} strokeWidth="2" strokeLinejoin="round" />
        {dot}
      </g>
    );
  });

  return (
    <svg className="chart" viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`${yLabel} trend`}>
      {bandRect}
      {grid}
      {lines}
    </svg>
  );
}
