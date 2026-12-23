/**
 * 1 and 3 minute bars, volume at price, chart overlays and backtest coverage.
 * Pure functions, shared by the server and the browser.
 *
 * Yahoo serves 1 minute bars for about the last 7 days only and rejects
 * interval=3m, so 3 minute bars are built here from the 1 minute ones.
 */
import type { Bar } from "./types.ts";

export const BACKTEST_DAYS = 730;
const MIN = 60_000;
const DAY = 86_400_000;
const nyDate = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" });
export const sessionOf = (t: number) => nyDate.format(t);

const valid = (b: Bar) => [b.t, b.o, b.h, b.l, b.c, b.v].every(Number.isFinite) && b.h >= b.l && b.l > 0 && b.v >= 0;

/** Newer bars win on the same minute, so a partial last minute is replaced by its final print. */
export function mergeBars(older: Bar[], newer: Bar[]): Bar[] {
  const m = new Map<number, Bar>();
  for (const b of [...older, ...newer]) if (valid(b)) m.set(b.t, b);
  return [...m.values()].sort((a, b) => a.t - b.t);
}

/** Keeps the newest `max` trading sessions. */
export function lastSessions(bars: Bar[], max: number): Bar[] {
  const days = [...new Set(bars.map((b) => sessionOf(b.t)))];
  const from = days[Math.max(0, days.length - max)];
  return from ? bars.filter((b) => sessionOf(b.t) >= from) : [];
}

/** Clock-aligned buckets (9:30, 9:33, ...). A minute with no trade is left out, never filled in. */
export function aggregateBars(bars: Bar[], minutes: number): Bar[] {
  const out: Bar[] = [];
  const size = minutes * MIN;
  for (const b of bars) {
    const t = Math.floor(b.t / size) * size;
    const cur = out[out.length - 1];
    if (cur && cur.t === t) {
      cur.h = Math.max(cur.h, b.h);
      cur.l = Math.min(cur.l, b.l);
      cur.c = b.c;
      cur.v += b.v;
    } else out.push({ ...b, t });
  }
  return out;
}

export type ProfileBin = { low: number; high: number; mid: number; volume: number };
export type VolumeProfile =
  | { status: "OK"; bins: ProfileBin[]; poc: number; vah: number; val: number; highVolumeNodes: number[]; totalVolume: number; from: number; to: number; bars: number }
  | { status: "MISSING"; reason: string };

/**
 * Volume at price. A bar does not say where inside its range the shares traded, so
 * its volume is spread evenly from low to high; with 1 minute bars that error is small.
 */
export function volumeProfile(bars: Bar[], binCount = 32, minBars = 30): VolumeProfile {
  const use = bars.filter((b) => valid(b) && b.v > 0);
  if (use.length < minBars) return { status: "MISSING", reason: `Needs ${minBars} one-minute bars with volume, have ${use.length}.` };
  const lo = Math.min(...use.map((b) => b.l));
  const hi = Math.max(...use.map((b) => b.h));
  if (!(hi > lo)) return { status: "MISSING", reason: "Price did not move, so there is no range to split." };
  const step = (hi - lo) / binCount;
  const bins: ProfileBin[] = Array.from({ length: binCount }, (_, i) => ({ low: lo + i * step, high: lo + (i + 1) * step, mid: lo + (i + 0.5) * step, volume: 0 }));
  const at = (p: number) => Math.min(binCount - 1, Math.max(0, Math.floor((p - lo) / step)));
  let total = 0;
  for (const b of use) {
    total += b.v;
    const a = at(b.l);
    const z = at(b.h);
    if (a === z) {
      bins[a]!.volume += b.v;
      continue;
    }
    for (let i = a; i <= z; i++) {
      const share = Math.max(0, Math.min(b.h, bins[i]!.high) - Math.max(b.l, bins[i]!.low)) / (b.h - b.l);
      bins[i]!.volume += b.v * share;
    }
  }
  const poc = bins.reduce((best, b, i) => (b.volume > bins[best]!.volume ? i : best), 0);
  // Value area: grow out from the busiest price until 70% of volume is inside.
  let a = poc;
  let z = poc;
  let inside = bins[poc]!.volume;
  while (inside < total * 0.7 && (a > 0 || z < binCount - 1)) {
    const down = a > 0 ? bins[a - 1]!.volume : -1;
    const up = z < binCount - 1 ? bins[z + 1]!.volume : -1;
    inside += up >= down ? bins[++z]!.volume : bins[--a]!.volume;
  }
  const mean = total / binCount;
  const highVolumeNodes = bins
    .filter((b, i) => b.volume > mean * 1.5 && b.volume >= (bins[i - 1]?.volume ?? 0) && b.volume >= (bins[i + 1]?.volume ?? 0))
    .sort((x, y) => y.volume - x.volume)
    .slice(0, 4)
    .map((b) => b.mid);
  return { status: "OK", bins, poc: bins[poc]!.mid, vah: bins[z]!.high, val: bins[a]!.low, highVolumeNodes, totalVolume: total, from: use[0]!.t, to: use[use.length - 1]!.t, bars: use.length };
}

export type Band = { mid: number; upper: number; lower: number } | null;

/** Bollinger Bands: 20-bar average, 2 population standard deviations. Null until 20 bars exist. */
export function bollinger(bars: Bar[], n = 20, k = 2): Band[] {
  return bars.map((_, i) => {
    if (i < n - 1) return null;
    const w = bars.slice(i - n + 1, i + 1).map((b) => b.c);
    const mid = w.reduce((s, x) => s + x, 0) / n;
    const sd = Math.sqrt(w.reduce((s, x) => s + (x - mid) ** 2, 0) / n);
    return { mid, upper: mid + k * sd, lower: mid - k * sd };
  });
}

/** Straight trend line through closes, with rails one standard deviation away. */
export function trendLine(bars: Bar[]) {
  const n = bars.length;
  if (n < 10) return null;
  const mx = (n - 1) / 2;
  const my = bars.reduce((s, b) => s + b.c, 0) / n;
  let xy = 0;
  let xx = 0;
  bars.forEach((b, i) => {
    xy += (i - mx) * (b.c - my);
    xx += (i - mx) ** 2;
  });
  const slope = xy / xx;
  const start = my - slope * mx;
  const sigma = Math.sqrt(bars.reduce((s, b, i) => s + (b.c - (start + slope * i)) ** 2, 0) / n);
  return { start, end: start + slope * (n - 1), slope, sigma };
}

export type Coverage = {
  timeframe: "1m" | "3m" | "1d";
  status: "OK" | "PARTIAL" | "MISSING";
  sessions: number;
  bars: number;
  from: string | null;
  to: string | null;
  missing: string;
};

/** What the two-year backtest can and cannot see on this timeframe. */
export function coverage(timeframe: Coverage["timeframe"], bars: Bar[], now = Date.now()): Coverage {
  const start = now - BACKTEST_DAYS * DAY;
  const use = bars.filter((b) => b.t >= start);
  const wantFrom = sessionOf(start);
  if (!use.length) return { timeframe, status: "MISSING", sessions: 0, bars: 0, from: null, to: null, missing: `${wantFrom} to ${sessionOf(now)}` };
  const from = sessionOf(use[0]!.t);
  // A week of slack covers weekends and holidays at the edge of the window.
  const full = use[0]!.t - start <= 7 * DAY;
  return {
    timeframe,
    status: full ? "OK" : "PARTIAL",
    sessions: new Set(use.map((b) => sessionOf(b.t))).size,
    bars: use.length,
    from,
    to: sessionOf(use[use.length - 1]!.t),
    missing: full ? "" : `${wantFrom} to ${from}`,
  };
}

/** Compact rows for storage: [minute, o, h, l, c, v]. */
export type PackedBar = [number, number, number, number, number, number];
export const packBars = (bars: Bar[]): PackedBar[] => bars.map((b) => [b.t / MIN, +b.o.toFixed(4), +b.h.toFixed(4), +b.l.toFixed(4), +b.c.toFixed(4), b.v]);
export function unpackBars(rows: unknown): Bar[] {
  if (!Array.isArray(rows)) return [];
  return rows.flatMap((r) => {
    if (!Array.isArray(r) || r.length !== 6) return [];
    const b: Bar = { t: r[0] * MIN, o: r[1], h: r[2], l: r[3], c: r[4], v: r[5] };
    return valid(b) ? [b] : [];
  });
}
