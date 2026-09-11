import type { Bar, MaStack, MovingAverages } from "./types";

function emaLast(values: number[], n: number): number {
  if (!values.length) return 0;
  const k = 2 / (n + 1);
  let prev = values[0] ?? 0;
  for (let i = 1; i < values.length; i++) {
    const v = values[i] ?? prev;
    prev = v * k + prev * (1 - k);
  }
  return prev;
}

function smaLast(values: number[], n: number): number {
  if (!values.length) return 0;
  const slice = values.slice(-n);
  let s = 0;
  for (const v of slice) s += v;
  return s / slice.length;
}

export function stackOf(last: number, e20: number, e50: number, e200: number): MaStack {
  if (last >= e20 && e20 >= e50 && e50 >= e200) return "bull";
  if (last <= e20 && e20 <= e50 && e50 <= e200) return "bear";
  return "mixed";
}

export function toHourly(five: Bar[]): Bar[] {
  if (five.length < 8) return [];
  const ms = 60 * 60 * 1000;
  const map = new Map<number, Bar>();
  const order: number[] = [];
  for (const b of five) {
    const k = Math.floor(b.t / ms) * ms;
    const prev = map.get(k);
    if (!prev) {
      map.set(k, { t: k, o: b.o, h: b.h, l: b.l, c: b.c, v: b.v });
      order.push(k);
    } else {
      prev.h = Math.max(prev.h, b.h);
      prev.l = Math.min(prev.l, b.l);
      prev.c = b.c;
      prev.v += b.v;
    }
  }
  return order.map((k) => map.get(k)!);
}

export function movingAverages(daily: Bar[], fiveMin: Bar[], liveLast: number): MovingAverages {
  const dClose = daily.map((b) => b.c);
  const fClose = fiveMin.length ? fiveMin.map((b) => b.c) : dClose;
  const hourly = toHourly(fiveMin);
  const hClose = hourly.length ? hourly.map((b) => b.c) : fClose;
  const ema20 = emaLast(dClose, 20);
  const ema50 = emaLast(dClose, 50);
  const ema200 = emaLast(dClose, 200);
  const sma20 = smaLast(dClose, 20);
  const sma50 = smaLast(dClose, 50);
  const sma200 = smaLast(dClose, 200);
  const ema9_5m = emaLast(fClose, 9);
  const ema21_5m = emaLast(fClose, 21);
  const ema9_1h = emaLast(hClose, 9);
  const ema21_1h = emaLast(hClose, 21);
  const last = liveLast || dClose[dClose.length - 1] || 0;
  return {
    ema20: roundPx(ema20),
    ema50: roundPx(ema50),
    ema200: roundPx(ema200),
    sma20: roundPx(sma20),
    sma50: roundPx(sma50),
    sma200: roundPx(sma200),
    ema9_5m: roundPx(ema9_5m),
    ema21_5m: roundPx(ema21_5m),
    ema9_1h: roundPx(ema9_1h),
    ema21_1h: roundPx(ema21_1h),
    stack: stackOf(last, ema20, ema50, ema200),
    liveVsEma20Pct: ema20 ? ((last - ema20) / ema20) * 100 : 0,
    fastVsSlow: ema20 >= ema50 ? "bull" : "bear",
    intraFastVsSlow: ema9_5m >= ema21_5m ? "bull" : "bear",
    hourFastVsSlow: ema9_1h >= ema21_1h ? "bull" : "bear",
  };
}

function roundPx(n: number) {
  if (!Number.isFinite(n)) return 0;
  return n >= 100 ? Math.round(n * 100) / 100 : Math.round(n * 1000) / 1000;
}
