/* ==========================================================================
   Charts — dependency-free SVG line chart with an optional optimal band.
   ========================================================================== */

import { esc, tm } from "./ui.js";

export function lineChart({ series, band, h, w, yLabel = "" }) {
  const small = window.innerWidth < 600;
  w = w || (small ? 420 : 700);
  h = h || (small ? 230 : 210);

  const all = series.flatMap((s) => s.pts.map((p) => p.v)).filter((v) => v != null && !isNaN(v));
  if (!all.length) return `<div class="empty">No data yet.</div>`;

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
  const pad = (hi - lo) * .12;
  lo -= pad;
  hi += pad;
  if (lo < 0 && Math.min(...all) >= 0) lo = Math.max(lo, 0);

  const t0 = Math.min(...series.flatMap((s) => s.pts.map((p) => p.t)));
  const t1 = Math.max(...series.flatMap((s) => s.pts.map((p) => p.t)));
  const L = 44;
  const R = 10;
  const T = 10;
  const B = 26;
  const iw = w - L - R;
  const ih = h - T - B;
  const X = (t) => L + (t1 === t0 ? 0 : (t - t0) / (t1 - t0)) * iw;
  const Y = (v) => T + ih - ((v - lo) / (hi - lo)) * ih;

  let grid = "";
  for (let i = 0; i <= 4; i++) {
    const v = lo + (hi - lo) * i / 4;
    const y = Y(v);
    const label = Math.abs(hi - lo) < 5 ? v.toFixed(1) : Math.round(v);
    grid += `<line x1="${L}" x2="${w - R}" y1="${y}" y2="${y}" stroke="var(--line)"/><text x="${L - 6}" y="${y + 4}" text-anchor="end" font-size="11" fill="var(--ink-3)">${label}</text>`;
  }
  for (let i = 0; i <= 4; i++) {
    const t = t0 + (t1 - t0) * i / 4;
    const anchor = i === 0 ? "start" : i === 4 ? "end" : "middle";
    grid += `<text x="${X(t)}" y="${h - 6}" text-anchor="${anchor}" font-size="11" fill="var(--ink-3)">${tm(t)}</text>`;
  }

  let bandRect = "";
  if (band) {
    const y1 = Y(Math.min(band[1], hi));
    const y2 = Y(Math.max(band[0], lo));
    if (y2 > y1) {
      bandRect = `<rect x="${L}" y="${y1}" width="${iw}" height="${y2 - y1}" fill="var(--good)" opacity=".12"/><text x="${w - R - 4}" y="${y1 + 13}" text-anchor="end" font-size="11" fill="var(--good)" font-weight="600">optimal</text>`;
    }
  }

  const lines = series.map((s) => {
    const d = s.pts
      .filter((p) => p.v != null)
      .map((p, i) => (i ? "L" : "M") + X(p.t).toFixed(1) + "," + Y(p.v).toFixed(1))
      .join("");
    const last = s.pts[s.pts.length - 1];
    const dot = last && last.v != null ? `<circle cx="${X(last.t)}" cy="${Y(last.v)}" r="3.5" fill="${s.color}"/>` : "";
    return `<path d="${d}" fill="none" stroke="${s.color}" stroke-width="2" stroke-linejoin="round"/>${dot}`;
  }).join("");

  return `<svg class="chart" viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(yLabel)} trend">${bandRect}${grid}${lines}</svg>`;
}
