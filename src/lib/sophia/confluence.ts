import { movingAverages } from "./ma";
import { readWave } from "./wave";
import type { Bar, ConfluenceLatest, IndicatorPack, MacdRead, Regime, Signal } from "./types";

export const PARAMS = {
  fastLen: 20,
  slowLen: 50,
  anchorLen: 200,
  rsiLen: 14,
  rsiBull: 55,
  rsiBear: 45,
  macdFast: 12,
  macdSlow: 26,
  macdSig: 9,
  swingLen: 20,
  atrLen: 14,
  volLookback: 252,
  hiVol: 70,
  loVol: 30,
  invertLocInHighVol: true,
  volLen: 20,
  rvolMin: 1.2,
  wTrend: 35,
  wMom: 25,
  wLoc: 20,
  wVol: 15,
  thrLong: 60,
  thrShort: -60,
  requireVolume: true,
} as const;

function ema(values: number[], n: number): number[] {
  const k = 2 / (n + 1);
  const out = new Array<number>(values.length);
  let prev = values[0] ?? 0;
  for (let i = 0; i < values.length; i++) {
    const v = values[i] ?? prev;
    prev = i === 0 ? v : v * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}

function wilder(values: number[], n: number): number[] {
  const alpha = 1 / n;
  const out = new Array<number>(values.length);
  let prev = values[0] ?? 0;
  for (let i = 0; i < values.length; i++) {
    const v = values[i] ?? 0;
    prev = i === 0 ? v : alpha * v + (1 - alpha) * prev;
    out[i] = prev;
  }
  return out;
}

function sma(values: number[], n: number): number[] {
  return values.map((_, i) => {
    const start = Math.max(0, i - n + 1);
    let s = 0;
    let c = 0;
    for (let j = start; j <= i; j++) {
      s += values[j] ?? 0;
      c++;
    }
    return c ? s / c : 0;
  });
}

function rsi(closes: number[], n: number): number[] {
  const up: number[] = [];
  const dn: number[] = [];
  for (let i = 0; i < closes.length; i++) {
    if (i === 0) {
      up.push(0);
      dn.push(0);
      continue;
    }
    const d = (closes[i] ?? 0) - (closes[i - 1] ?? 0);
    up.push(Math.max(d, 0));
    dn.push(Math.max(-d, 0));
  }
  const ru = wilder(up, n);
  const rd = wilder(dn, n);
  return ru.map((u, i) => {
    const d = rd[i] ?? 0;
    if (d === 0) return 100;
    const rs = u / d;
    return 100 - 100 / (1 + rs);
  });
}

function atr(bars: Bar[], n: number): number[] {
  const tr: number[] = [];
  for (let i = 0; i < bars.length; i++) {
    const b = bars[i]!;
    const prev = bars[i - 1]?.c ?? b.c;
    tr.push(Math.max(b.h - b.l, Math.abs(b.h - prev), Math.abs(b.l - prev)));
  }
  return wilder(tr, n);
}

function rollingMax(values: number[], n: number): number[] {
  return values.map((_, i) => {
    const start = Math.max(0, i - n + 1);
    let m = -Infinity;
    for (let j = start; j <= i; j++) m = Math.max(m, values[j] ?? -Infinity);
    return m;
  });
}

function rollingMin(values: number[], n: number): number[] {
  return values.map((_, i) => {
    const start = Math.max(0, i - n + 1);
    let m = Infinity;
    for (let j = start; j <= i; j++) m = Math.min(m, values[j] ?? Infinity);
    return m;
  });
}

function rollingMean(values: number[], n: number): number[] {
  return sma(values, n);
}

function rollingStd(values: number[], n: number): number[] {
  const mean = sma(values, n);
  return values.map((_, i) => {
    const start = Math.max(0, i - n + 1);
    const m = mean[i] ?? 0;
    let s = 0;
    let c = 0;
    for (let j = start; j <= i; j++) {
      const d = (values[j] ?? 0) - m;
      s += d * d;
      c++;
    }
    return c > 1 ? Math.sqrt(s / c) : 0;
  });
}

function percentRank(values: number[], n: number): number[] {
  const minP = Math.max(20, Math.floor(n / 5));
  return values.map((_, i) => {
    if (i + 1 < minP) return 50;
    const start = Math.max(0, i - n + 1);
    const window = values.slice(start, i);
    if (!window.length) return 50;
    const last = values[i] ?? 0;
    let below = 0;
    for (const v of window) if (v < last) below++;
    return (below / window.length) * 100;
  });
}

function stochastic(high: number[], low: number[], close: number[], n = 14, dLen = 3) {
  const k = close.map((c, i) => {
    const start = Math.max(0, i - n + 1);
    let hi = -Infinity;
    let lo = Infinity;
    for (let j = start; j <= i; j++) {
      hi = Math.max(hi, high[j] ?? -Infinity);
      lo = Math.min(lo, low[j] ?? Infinity);
    }
    const rng = hi - lo;
    return rng > 0 ? ((c - lo) / rng) * 100 : 50;
  });
  return { k, d: sma(k, dLen) };
}

function adx(bars: Bar[], n = 14): number[] {
  const plus: number[] = [];
  const minus: number[] = [];
  const tr: number[] = [];
  for (let i = 0; i < bars.length; i++) {
    const b = bars[i]!;
    const prev = bars[i - 1];
    if (!prev) {
      plus.push(0);
      minus.push(0);
      tr.push(b.h - b.l);
      continue;
    }
    const up = b.h - prev.h;
    const dn = prev.l - b.l;
    plus.push(up > dn && up > 0 ? up : 0);
    minus.push(dn > up && dn > 0 ? dn : 0);
    tr.push(Math.max(b.h - b.l, Math.abs(b.h - prev.c), Math.abs(b.l - prev.c)));
  }
  const trs = wilder(tr, n);
  const pDi = wilder(plus, n).map((v, i) => ((trs[i] ?? 0) > 0 ? (v / (trs[i] ?? 1)) * 100 : 0));
  const mDi = wilder(minus, n).map((v, i) => ((trs[i] ?? 0) > 0 ? (v / (trs[i] ?? 1)) * 100 : 0));
  const dx = pDi.map((p, i) => {
    const m = mDi[i] ?? 0;
    const s = p + m;
    return s > 0 ? (Math.abs(p - m) / s) * 100 : 0;
  });
  return wilder(dx, n);
}

function round4(n: number) {
  if (!Number.isFinite(n)) return 0;
  if (Math.abs(n) >= 100) return Math.round(n * 100) / 100;
  if (Math.abs(n) >= 1) return Math.round(n * 1000) / 1000;
  return Math.round(n * 10000) / 10000;
}

function williamsR(high: number[], low: number[], close: number[], n = 14): number {
  const i = close.length - 1;
  const start = Math.max(0, i - n + 1);
  let hh = -Infinity;
  let ll = Infinity;
  for (let j = start; j <= i; j++) {
    hh = Math.max(hh, high[j] ?? -Infinity);
    ll = Math.min(ll, low[j] ?? Infinity);
  }
  const rng = hh - ll;
  const last = close[i] ?? 0;
  return rng > 0 ? ((hh - last) / rng) * -100 : -50;
}

function cciAt(high: number[], low: number[], close: number[], n = 20): number {
  const tp = close.map((c, i) => ((high[i] ?? c) + (low[i] ?? c) + c) / 3);
  const i = tp.length - 1;
  const start = Math.max(0, i - n + 1);
  const slice = tp.slice(start, i + 1);
  const mean = slice.reduce((s, v) => s + v, 0) / slice.length;
  const md = slice.reduce((s, v) => s + Math.abs(v - mean), 0) / slice.length;
  const last = tp[i] ?? mean;
  return md > 0 ? (last - mean) / (0.015 * md) : 0;
}

function stochRsiAt(rsiArr: number[], n = 14): number {
  const i = rsiArr.length - 1;
  const start = Math.max(0, i - n + 1);
  let lo = Infinity;
  let hi = -Infinity;
  for (let j = start; j <= i; j++) {
    lo = Math.min(lo, rsiArr[j] ?? 50);
    hi = Math.max(hi, rsiArr[j] ?? 50);
  }
  const last = rsiArr[i] ?? 50;
  return hi > lo ? ((last - lo) / (hi - lo)) * 100 : 50;
}

function vwapOf(bars: Bar[]): number {
  let pv = 0;
  let v = 0;
  const slice = bars.slice(-78);
  for (const b of slice) {
    const tp = (b.h + b.l + b.c) / 3;
    const vol = b.v || 0;
    pv += tp * vol;
    v += vol;
  }
  return v > 0 ? pv / v : (slice.at(-1)?.c ?? 0);
}

function obvDir(close: number[], vol: number[]): "up" | "down" {
  let obv = 0;
  const series: number[] = [];
  for (let i = 0; i < close.length; i++) {
    if (i > 0) {
      const d = (close[i] ?? 0) - (close[i - 1] ?? 0);
      const vv = vol[i] ?? 0;
      obv += d > 0 ? vv : d < 0 ? -vv : 0;
    }
    series.push(obv);
  }
  const last = series[series.length - 1] ?? 0;
  const prev = series[series.length - 6] ?? last;
  return last >= prev ? "up" : "down";
}

function pivotsOf(bars: Bar[]) {
  const prev = bars[bars.length - 2] ?? bars[bars.length - 1]!;
  const pp = (prev.h + prev.l + prev.c) / 3;
  return {
    pp,
    r1: 2 * pp - prev.l,
    s1: 2 * pp - prev.h,
  };
}

export function bcConfluence(bars: Bar[], symbol: string, fiveMin: Bar[] = [], liveLast?: number): ConfluenceLatest | null {
  if (bars.length < 60) return null;
  const p = PARAMS;
  const close = bars.map((b) => b.c);
  const high = bars.map((b) => b.h);
  const low = bars.map((b) => b.l);
  const open = bars.map((b) => b.o);
  const vol = bars.map((b) => b.v);

  const emaF = ema(close, p.fastLen);
  const emaS = ema(close, p.slowLen);
  const emaA = ema(close, p.anchorLen);
  const rsiV = rsi(close, p.rsiLen);
  const emaFast = ema(close, p.macdFast);
  const emaSlow = ema(close, p.macdSlow);
  const macd = emaFast.map((v, i) => v - (emaSlow[i] ?? 0));
  const sig = ema(macd, p.macdSig);
  const hist = macd.map((v, i) => v - (sig[i] ?? 0));
  const atrV = atr(bars, p.atrLen);
  const atrPct = atrV.map((a, i) => ((close[i] ?? 0) > 0 ? (a / (close[i] ?? 1)) * 100 : 0));
  const volRank = percentRank(atrPct, p.volLookback);
  const swingHi = rollingMax(high, p.swingLen);
  const swingLo = rollingMin(low, p.swingLen);
  const avgVol = rollingMean(vol, p.volLen);
  const stoch = stochastic(high, low, close, 14, 3);
  const adxV = adx(bars, 14);
  const mid = sma(close, 20);
  const sd = rollingStd(close, 20);

  const scores = close.map((_, i) => {
    const t1 = (close[i] ?? 0) > (emaF[i] ?? 0) ? 1 : -1;
    const t2 = (emaF[i] ?? 0) > (emaS[i] ?? 0) ? 1 : -1;
    const t3 = (emaS[i] ?? 0) > (emaA[i] ?? 0) ? 1 : -1;
    const tScore = (t1 + t2 + t3) / 3;
    const r = rsiV[i] ?? 50;
    const m1 = r >= p.rsiBull ? 1 : r <= p.rsiBear ? -1 : 0;
    const m2 = (hist[i] ?? 0) > 0 ? 1 : -1;
    const m3 = (hist[i] ?? 0) > (hist[i - 1] ?? 0) ? 1 : -1;
    const mScore = (m1 + m2 + m3) / 3;
    const rangeSz = (swingHi[i] ?? 0) - (swingLo[i] ?? 0);
    const pos = rangeSz > 0 ? ((close[i] ?? 0) - (swingLo[i] ?? 0)) / rangeSz : 0.5;
    const locRaw = (pos - 0.5) * 2;
    const rank = volRank[i] ?? 50;
    const loc = p.invertLocInHighVol && rank >= p.hiVol ? -locRaw : locRaw;
    const rvol = (avgVol[i] ?? 0) > 0 ? (vol[i] ?? 0) / (avgVol[i] ?? 1) : 1;
    const barDir = (close[i] ?? 0) >= (open[i] ?? 0) ? 1 : -1;
    const vMag = rvol >= p.rvolMin ? 1 : rvol >= 1 ? 0.5 : 0;
    const vScore = vMag * barDir;
    const wSum = p.wTrend + p.wMom + p.wLoc + p.wVol;
    const score = ((tScore * p.wTrend + mScore * p.wMom + loc * p.wLoc + vScore * p.wVol) / wSum) * 100;
    return { tScore, mScore, loc, vScore, rvol, rank, score };
  });

  const last = bars.length - 1;
  const cur = scores[last]!;
  const prevScore = scores[last - 1]?.score ?? cur.score;
  const rvol = cur.rvol;
  const volOk = !p.requireVolume || rvol >= p.rvolMin;
  const longTrig = cur.score >= p.thrLong && prevScore < p.thrLong && volOk;
  const shortTrig = cur.score <= p.thrShort && prevScore > p.thrShort && volOk;
  const signal: Signal = longTrig ? "LONG_SETUP" : shortTrig ? "SHORT_SETUP" : "NO_SETUP";
  const isHi = cur.rank >= p.hiVol;
  const isLo = cur.rank <= p.loVol;
  const regime: Regime = isHi ? "HIGH VOL" : isLo ? "LOW VOL" : "NORMAL";

  const lastPx = liveLast || close[last] || 0;
  const prevPx = close[last - 1] ?? lastPx;
  const changePct = prevPx ? ((lastPx - prevPx) / prevPx) * 100 : 0;
  const mas = movingAverages(bars, fiveMin, lastPx);

  const macdRead: MacdRead = {
    line: round4(macd[last] ?? 0),
    signal: round4(sig[last] ?? 0),
    hist: round4(hist[last] ?? 0),
    slope: (hist[last] ?? 0) >= (hist[last - 1] ?? 0) ? "up" : "down",
  };
  const band = (sd[last] ?? 0) * 2;
  const bbPct = band > 0 ? ((lastPx - ((mid[last] ?? lastPx) - band)) / (2 * band)) * 100 : 50;
  const kNow = stoch.k[last] ?? 50;
  const dNow = stoch.d[last] ?? 50;
  const vwapBars = fiveMin.length >= 20 ? fiveMin : bars.slice(-20);
  const vwap = vwapOf(vwapBars);
  const piv = pivotsOf(bars);
  const wr = williamsR(high, low, close, 14);
  const cci = cciAt(high, low, close, 20);
  const srsi = stochRsiAt(rsiV, 14);
  const ind: IndicatorPack = {
    rsi: Math.round((rsiV[last] ?? 50) * 10) / 10,
    macd: macdRead,
    stochK: Math.round(kNow * 10) / 10,
    stochD: Math.round(dNow * 10) / 10,
    stochCross: kNow >= dNow ? "bull" : "bear",
    stochZone: kNow <= 20 ? "oversold" : kNow >= 80 ? "overbought" : "mid",
    stochRsi: Math.round(srsi * 10) / 10,
    willR: Math.round(wr * 10) / 10,
    cci: Math.round(cci * 10) / 10,
    vwap: mas.ema20 >= 100 ? Math.round(vwap * 100) / 100 : Math.round(vwap * 1000) / 1000,
    vwapVsPct: vwap ? Math.round(((lastPx - vwap) / vwap) * 1000) / 10 : 0,
    obv: obvDir(close, vol),
    pivotS1: Math.round(piv.s1 * 100) / 100,
    pivotPp: Math.round(piv.pp * 100) / 100,
    pivotR1: Math.round(piv.r1 * 100) / 100,
    adx: Math.round((adxV[last] ?? 0) * 10) / 10,
    bbPct: Math.round(bbPct * 10) / 10,
    atrPct: Math.round((atrPct[last] ?? 0) * 100) / 100,
  };

  return {
    symbol,
    asOf: new Date(bars[last]!.t).toISOString(),
    score: Math.round(cur.score * 10) / 10,
    regime,
    volRank: Math.round(cur.rank),
    atr: Math.round((atrV[last] ?? 0) * 100) / 100,
    last: lastPx,
    changePct,
    components: {
      trend: Math.round(cur.tScore * 100) / 100,
      momentum: Math.round(cur.mScore * 100) / 100,
      location: Math.round(cur.loc * 100) / 100,
      volume: Math.round(cur.vScore * 100) / 100,
      rvol: Math.round(rvol * 100) / 100,
    },
    signal,
    playbookHint:
      regime === "HIGH VOL"
        ? "Premium selling / fade extremes"
        : regime === "LOW VOL"
          ? "Trend / breakout / long premium"
          : "No regime edge — be selective",
    mas,
    ind,
    wave: readWave(bars, lastPx, mas.fastVsSlow === "bull" ? "up" : "down"),
  };
}
