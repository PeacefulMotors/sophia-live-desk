/* eslint-disable @typescript-eslint/ban-ts-comment, @typescript-eslint/no-unused-expressions */
// @ts-nocheck -- TALOS v3 engine. Typed entry point: ./load.server.ts
// SOPHIA six-lens analytics: qualitative, quantitative, fundamental, technical, wick, candlestick.
// Everything is computed from fetched data. A field without data is the string "MISSING".

export const MISSING = "MISSING";
export const r2 = (v, d = 2) => (v == null || !Number.isFinite(v) ? null : +v.toFixed(d));
const orMissing = (v) => (v == null || (typeof v === "number" && !Number.isFinite(v)) ? MISSING : v);
const mean = (a) => a.reduce((s, x) => s + x, 0) / a.length;
const sdev = (a) => { const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };

export function emaSeries(vals, n) {
  if (vals.length < n) return [];
  const k = 2 / (n + 1), out = new Array(n - 1).fill(null);
  let e = mean(vals.slice(0, n));
  out.push(e);
  for (let i = n; i < vals.length; i++) { e = vals[i] * k + e * (1 - k); out.push(e); }
  return out;
}
export const sma = (vals, n, back = 0) => (vals.length >= n + back ? mean(vals.slice(vals.length - n - back, vals.length - back)) : null);

export function rsi14(c, n = 14) {
  if (c.length <= n) return null;
  let g = 0, l = 0;
  for (let i = 1; i <= n; i++) { const d = c[i] - c[i - 1]; d > 0 ? (g += d) : (l -= d); }
  g /= n; l /= n;
  for (let i = n + 1; i < c.length; i++) { const d = c[i] - c[i - 1]; g = (g * (n - 1) + Math.max(d, 0)) / n; l = (l * (n - 1) + Math.max(-d, 0)) / n; }
  return l === 0 ? 100 : 100 - 100 / (1 + g / l);
}
export function macd(c) {
  const a = emaSeries(c, 12), b = emaSeries(c, 26);
  const line = c.map((_, i) => (a[i] != null && b[i] != null ? a[i] - b[i] : null)).filter((x) => x != null);
  const sig = emaSeries(line, 9);
  if (sig.length < 2) return null;
  const h = line[line.length - 1] - sig[sig.length - 1], hp = line[line.length - 2] - sig[sig.length - 2];
  return { line: r2(line[line.length - 1], 4), signal: r2(sig[sig.length - 1], 4), histogram: r2(h, 4), histogramPrev: r2(hp, 4), slope: h > hp ? "RISING" : "FALLING" };
}
export function atr14(b, n = 14) {
  if (b.length <= n) return null;
  const tr = b.slice(1).map((x, i) => Math.max(x.h - x.l, Math.abs(x.h - b[i].c), Math.abs(x.l - b[i].c)));
  let a = mean(tr.slice(0, n));
  for (let i = n; i < tr.length; i++) a = (a * (n - 1) + tr[i]) / n;
  return a;
}
function adx14(b, n = 14) {
  if (b.length < 2 * n + 1) return null;
  let tr = 0, pd = 0, nd = 0, adx = 0;
  const dxs = [];
  for (let i = 1; i < b.length; i++) {
    const up = b[i].h - b[i - 1].h, dn = b[i - 1].l - b[i].l;
    const t = Math.max(b[i].h - b[i].l, Math.abs(b[i].h - b[i - 1].c), Math.abs(b[i].l - b[i - 1].c));
    const p = up > dn && up > 0 ? up : 0, q = dn > up && dn > 0 ? dn : 0;
    if (i <= n) { tr += t; pd += p; nd += q; if (i < n) continue; }
    else { tr += t - tr / n; pd += p - pd / n; nd += q - nd / n; }
    const pi = (100 * pd) / (tr || 1), ni = (100 * nd) / (tr || 1);
    const dx = (100 * Math.abs(pi - ni)) / (pi + ni || 1);
    dxs.push(dx);
    if (dxs.length === n) adx = mean(dxs); else if (dxs.length > n) adx = (adx * (n - 1) + dx) / n;
  }
  return adx;
}

// Swing pivots: a bar whose high/low is the extreme of 4 bars on each side.
export function pivots(bars, w = 4) {
  const highs = [], lows = [];
  for (let i = w; i < bars.length - w; i++) {
    const seg = bars.slice(i - w, i + w + 1);
    if (bars[i].h === Math.max(...seg.map((x) => x.h))) highs.push({ date: bars[i].date, price: r2(bars[i].h) });
    if (bars[i].l === Math.min(...seg.map((x) => x.l))) lows.push({ date: bars[i].date, price: r2(bars[i].l) });
  }
  return { highs, lows };
}

function trendClass(p) {
  const h = p.highs.slice(-3), l = p.lows.slice(-3);
  const up = l.length >= 2 && l.every((x, i) => !i || x.price > l[i - 1].price);
  const dn = h.length >= 2 && h.every((x, i) => !i || x.price < h[i - 1].price);
  const seq = (a) => a.map((x) => "$" + x.price.toFixed(2) + " (" + x.date + ")").join(" then ") || MISSING;
  const label = up && !dn ? "HIGHER LOWS: UPTREND BIAS" : dn && !up ? "LOWER HIGHS: DOWNTREND BIAS" : "MIXED: SIDEWAYS OR COILING";
  return { label, bias: up && !dn ? 1 : dn && !up ? -1 : 0, recentSwingHighs: h, recentSwingLows: l, sequence: "Lows: " + seq(l) + ". Highs: " + seq(h) + "." };
}

export function technicalLens(bars, base, spyBars) {
  const c = bars.map((b) => b.c), px = c[c.length - 1];
  const emas = {}, emaSeriesOut = {};
  for (const n of [9, 20, 50, 200]) {
    const s = emaSeries(c, n);
    emas["ema" + n] = orMissing(s.length ? r2(s[s.length - 1]) : null);
    emaSeriesOut["ema" + n] = s.map((v, i) => (v == null ? null : { t: bars[i].t, value: r2(v, 4) })).filter(Boolean).slice(-180);
  }
  const s50 = sma(c, 50), s200 = sma(c, 200);
  let cross = MISSING;
  if (s50 != null && s200 != null) {
    let when = null;
    for (let k = 1; k <= 60 && c.length >= 200 + k; k++) {
      const a = sma(c, 50, k) - sma(c, 200, k);
      if (Math.sign(a) !== Math.sign(s50 - s200)) { when = bars[bars.length - k].date; break; }
    }
    const gap = ((s50 - s200) / s200) * 100;
    cross = {
      state: s50 > s200 ? "GOLDEN (SMA50 above SMA200)" : "DEATH (SMA50 below SMA200)", gapPct: r2(gap),
      crossedOn: when || "no cross in the last 60 sessions", coil: Math.abs(gap) <= 2 ? "COILED: averages within 2%" : "NOT COILED",
      pricePosition: px > Math.max(s50, s200) ? "ABOVE BOTH" : px < Math.min(s50, s200) ? "BELOW BOTH" : "BETWEEN",
    };
  }
  const bb = c.length >= 20 ? (() => {
    const w = c.slice(-20), m = mean(w), sd = Math.sqrt(mean(w.map((x) => (x - m) ** 2)));
    const bws = [];
    for (let i = Math.max(20, c.length - 120); i <= c.length; i++) { const v = c.slice(i - 20, i), mm = mean(v); bws.push((4 * Math.sqrt(mean(v.map((x) => (x - mm) ** 2)))) / mm * 100); }
    const bw = bws[bws.length - 1], pctile = (bws.filter((x) => x <= bw).length / bws.length) * 100;
    return { upper: r2(m + 2 * sd), middle: r2(m), lower: r2(m - 2 * sd), bandwidthPct: r2(bw), percentB: r2((px - (m - 2 * sd)) / (4 * sd || 1)), bandwidthPercentile120d: r2(pctile, 0), squeeze: pctile <= 20 ? "ON" : "OFF" };
  })() : MISSING;
  const m = macd(c), rs = rsi14(c), atr = atr14(bars);
  const w14 = bars.slice(-14), hh = Math.max(...w14.map((b) => b.h)), ll = Math.min(...w14.map((b) => b.l));
  const tp20 = bars.slice(-20).map((b) => (b.h + b.l + b.c) / 3), tpm = mean(tp20);
  // Fibonacci: anchored on the extreme high and low of the last 120 sessions.
  const seg = bars.slice(-120);
  let hi = seg[0], lo = seg[0];
  for (const b of seg) { if (b.h > hi.h) hi = b; if (b.l < lo.l) lo = b; }
  const up = lo.t < hi.t, span = hi.h - lo.l;
  const lv = (p) => r2(up ? hi.h - span * p : lo.l + span * p), ex = (p) => r2(up ? lo.l + span * p : hi.h - span * p);
  const fib = {
    swing: up ? "UP" : "DOWN", anchorLow: { date: lo.date, price: r2(lo.l) }, anchorHigh: { date: hi.date, price: r2(hi.h) },
    retracements: { "23.6": lv(0.236), "38.2": lv(0.382), "50": lv(0.5), "61.8": lv(0.618), "78.6": lv(0.786) },
    extensions: { "127.2": ex(1.272), "161.8": ex(1.618), "261.8": ex(2.618) },
  };
  for (const k of Object.keys(fib.extensions)) if (fib.extensions[k] <= 0) fib.extensions[k] = "N/A (below zero)";
  const near = Object.entries(fib.retracements).sort((a, b) => Math.abs(a[1] - px) - Math.abs(b[1] - px))[0];
  fib.nearest = near[0] + "% at $" + near[1].toFixed(2);
  const pv = pivots(seg), dl = base.donchian?.latest;
  const cand = [
    ...pv.highs.map((x) => ({ price: x.price, source: "swing high " + x.date })), ...pv.lows.map((x) => ({ price: x.price, source: "swing low " + x.date })),
    ...Object.entries(fib.retracements).map(([k, v]) => ({ price: v, source: "Fib " + k + "%" })),
    ...(s50 ? [{ price: r2(s50), source: "SMA50" }] : []), ...(s200 ? [{ price: r2(s200), source: "SMA200" }] : []),
    ...(dl ? [{ price: r2(dl.upper), source: "Donchian upper" }, { price: r2(dl.lower), source: "Donchian lower" }] : []),
  ];
  const uniq = (a) => a.filter((x, i) => !i || Math.abs(x.price - a[i - 1].price) / px > 0.002);
  const ret = (b, n) => (b && b.length > n ? (b[b.length - 1].c / b[b.length - 1 - n].c - 1) * 100 : null);
  const rel = (n) => { const a = ret(bars, n), s = ret(spyBars, n); return a == null || s == null ? MISSING : { tickerPct: r2(a), spyPct: r2(s), spreadPct: r2(a - s) }; };
  const y = bars.slice(-252), yh = y.reduce((a, b) => (b.h > a.h ? b : a)), yl = y.reduce((a, b) => (b.l < a.l ? b : a));
  const mo = bars.slice(-21), mh = Math.max(...mo.map((b) => b.h)), mlow = Math.min(...mo.map((b) => b.l)), pos = (px - mlow) / (mh - mlow || 1);
  return {
    out: {
      trend: trendClass(pv), emas,
      sma: { sma50: orMissing(r2(s50)), sma200: orMissing(r2(s200)), cross },
      oscillators: {
        rsi14: orMissing(r2(rs, 1)), macd: m || MISSING, stochasticK: r2(((px - ll) / (hh - ll || 1)) * 100, 1), williamsR: r2(((hh - px) / (hh - ll || 1)) * -100, 1),
        adx14: orMissing(r2(adx14(bars), 1)), cci20: r2((tp20[tp20.length - 1] - tpm) / (0.015 * mean(tp20.map((x) => Math.abs(x - tpm))) || 1), 1),
      },
      atr14: orMissing(r2(atr)), bollinger: bb, fibonacci: fib,
      support: uniq(cand.filter((x) => x.price < px * 0.999).sort((a, b) => b.price - a.price)).slice(0, 4),
      resistance: uniq(cand.filter((x) => x.price > px * 1.001).sort((a, b) => a.price - b.price)).slice(0, 4),
      relativeStrengthVsSpy: { d5: rel(5), d20: rel(20), d63: rel(63) },
      tape: {
        high52w: { price: r2(yh.h), date: yh.date }, low52w: { price: r2(yl.l), date: yl.date },
        oneMonthRange: { low: r2(mlow), high: r2(mh), position: pos > 2 / 3 ? "TOP THIRD" : pos < 1 / 3 ? "BOTTOM THIRD" : "MIDDLE THIRD", pct: r2(pos * 100, 0) },
        last5Closes: bars.slice(-5).map((b) => ({ date: b.date, close: r2(b.c) })),
      },
      channels: {
        anchoredVwapDaily: base.anchoredVwapDaily?.latest ? { anchorDate: base.anchoredVwapDaily.anchorDate, mid: r2(base.anchoredVwapDaily.latest.mid), upper1: r2(base.anchoredVwapDaily.latest.upper1), lower1: r2(base.anchoredVwapDaily.latest.lower1) } : MISSING,
        anchoredVwap4h: base.anchoredVwap4h?.latest ? { anchorDate: base.anchoredVwap4h.anchorDate, mid: r2(base.anchoredVwap4h.latest.mid), upper1: r2(base.anchoredVwap4h.latest.upper1), lower1: r2(base.anchoredVwap4h.latest.lower1) } : MISSING,
        regression: base.regression ? (({ points, ...x }) => x)(base.regression) : MISSING, donchian20: dl || MISSING, squeeze: base.squeeze, activeRule: base.activeRule,
      },
    },
    emaSeriesOut, atr, rsi: rs, macd: m, s50, s200,
  };
}

export function quantLens(bars, regression, iv, em) {
  const c = bars.map((b) => b.c), px = c[c.length - 1];
  const rets = c.slice(1).map((x, i) => Math.log(x / c[i]));
  const hv = (n) => (rets.length >= n ? r2(sdev(rets.slice(-n)) * Math.sqrt(252) * 100, 1) : null);
  const z = (n) => { if (c.length < n) return null; const w = c.slice(-n), s = sdev(w); return s ? r2((px - mean(w)) / s) : null; };
  const hv20 = hv(20);
  return {
    zScore20: orMissing(z(20)), zScore50: orMissing(z(50)),
    regression: regression ? { length: regression.length, slopePerDay: r2(regression.slope, 4), slopePctPerDay: r2(regression.slopePctPerBar, 3), r2: regression.r2 } : MISSING,
    hv20Pct: orMissing(hv20), hv60Pct: orMissing(hv(60)), atmIvPct: orMissing(iv?.atmIvPct),
    ivVsHv20: iv?.atmIvPct != null && hv20 ? r2(iv.atmIvPct / hv20) : MISSING,
    ivRank: orMissing(iv?.ivRank), ivPercentile: orMissing(iv?.ivPercentile), ivRankStatus: iv?.ivRankStatus || MISSING, ivRankReason: "PARTIAL. No free source publishes a 52 week implied volatility history, so today's IV is ranked against realized volatility.",
    ivVsRealizedRangeProxy: orMissing(iv?.ivRankProxy), ivProxyNote: "Proxy only: where ATM IV sits inside the 52 week range of 20 day realized volatility. It is not IV rank.",
    expectedMove: em || MISSING,
    backtest: "BT:MISSING", backtestNote: "No 5 year backtest pass is on file for this setup, so the card carries a FLAG.",
  };
}

export function fundamentalLens(isFund, sa, fv, cn, na, earnings) {
  const S = sa?.map || {}, F = fv?.map || {};
  const clean = (v) => (v == null || /^(-|n\/a|- -|)$/i.test(v) ? null : v);
  const pick = (...opts) => { for (const [v, source] of opts) { const x = typeof v === "string" ? clean(v) : v; if (x != null) return { value: x, source }; } return { value: MISSING, source: isFund ? "not applicable to a fund, or not published" : "no free source returned it" }; };
  const SA = "StockAnalysis", FV = "Finviz", CN = "CNBC", NQ = "Nasdaq / Zacks";
  const f = {
    marketCap: pick([S["Market Cap"], SA], [F["Market Cap"], FV], [cn?.marketCap, CN]),
    peTrailing: pick([S["PE Ratio"], SA], [F["P/E"], FV], [cn?.peTtm, CN]), peForward: pick([S["Forward PE"], SA], [F["Forward P/E"], FV], [cn?.peFwd, CN]),
    pegRatio: pick([S["PEG Ratio"], SA], [F["PEG"], FV]), priceToBook: pick([S["PB Ratio"], SA], [F["P/B"], FV]),
    epsTtm: pick([F["EPS (ttm)"], FV], [S["Earnings Per Share (EPS)"], SA], [cn?.epsTtm, CN]),
    revenueTtm: pick([S["Revenue"], SA], [F["Sales"], FV], [cn?.revenueTtm, CN]),
    revenueGrowthYoY: pick([F["Sales Y/Y TTM"], FV + " (TTM)"]), revenueGrowthQoQ: pick([F["Sales Q/Q"], FV + " (latest quarter vs year ago)"]), epsGrowthYoY: pick([F["EPS Y/Y TTM"], FV + " (TTM)"]),
    grossMargin: pick([S["Gross Margin"], SA], [F["Gross Margin"], FV]), operatingMargin: pick([S["Operating Margin"], SA], [F["Oper. Margin"], FV]), profitMargin: pick([S["Profit Margin"], SA], [F["Profit Margin"], FV]),
    cash: pick([S["Cash & Cash Equivalents"], SA]), totalDebt: pick([S["Total Debt"], SA]), debtToEquity: pick([S["Debt / Equity"], SA], [F["Debt/Eq"], FV]),
    freeCashFlow: pick([S["Free Cash Flow"], SA]), shortInterestShares: pick([na?.shortInterest?.shares, NQ + " settled " + na?.shortInterest?.settlement], [S["Short Interest"], SA]),
    shortPctFloat: pick([S["Short % of Float"], SA], [F["Short Float"], FV]), daysToCover: pick([r2(na?.shortInterest?.daysToCover), NQ], [S["Short Ratio (days to cover)"], SA]),
    analystTarget: pick([na?.target ? { low: na.target.low, mean: na.target.mean, high: na.target.high, buy: na.target.buy, hold: na.target.hold, sell: na.target.sell } : null, NQ], [F["Target Price"] ? { low: MISSING, mean: Number(F["Target Price"]) || MISSING, high: MISSING } : null, FV]),
    beta: pick([F["Beta"], FV], [cn?.beta, CN]), nextEarnings: { value: earnings.date || MISSING, source: earnings.source },
  };
  if (isFund) f.fund = { category: orMissing(clean(F["Category"])), aum: orMissing(clean(F["AUM"])), expenseRatio: orMissing(clean(F["Expense"])), holdings: orMissing(clean(F["Total Holdings"])), flows1m: orMissing(clean(F["Flows% 1M"])), flowsYtd: orMissing(clean(F["Flows% YTD"])), source: FV };
  const n = (k) => (f[k].value === MISSING ? null : parseFloat(String(f[k].value).replace(/[$,%+]/g, "")));
  const pros = [], cons = [];
  if (n("revenueGrowthYoY") != null) (n("revenueGrowthYoY") >= 5 ? pros : cons).push("revenue growth " + f.revenueGrowthYoY.value + " YoY");
  if (n("epsGrowthYoY") != null) (n("epsGrowthYoY") >= 5 ? pros : cons).push("EPS growth " + f.epsGrowthYoY.value + " YoY");
  if (n("profitMargin") != null) (n("profitMargin") > 5 ? pros : cons).push("profit margin " + f.profitMargin.value);
  if (n("debtToEquity") != null) (n("debtToEquity") <= 1.5 ? pros : cons).push("debt to equity " + f.debtToEquity.value);
  if (n("freeCashFlow") != null) (n("freeCashFlow") > 0 ? pros : cons).push("free cash flow " + f.freeCashFlow.value);
  return { ...f, isFund, strengths: pros, weaknesses: cons, bias: pros.length + cons.length < 3 ? 0 : pros.length >= cons.length + 2 ? 1 : cons.length >= pros.length + 2 ? -1 : 0 };
}

export function wickLens(bars, base, rsi, provisionalDate) {
  const rows = bars.slice(-40).map((b, i, a) => {
    const rg = Math.max(b.h - b.l, 1e-9), idx = bars.length - a.length + i;
    const up = (b.h - Math.max(b.o, b.c)) / rg, lo = (Math.min(b.o, b.c) - b.l) / rg;
    const prior = bars.slice(Math.max(0, idx - 20), idx);
    const ph = Math.max(...prior.map((x) => x.h)), pl = Math.min(...prior.map((x) => x.l));
    return {
      date: b.date, upperWickPct: r2(up * 100, 1), lowerWickPct: r2(lo * 100, 1), clv: r2((b.c - b.l - (b.h - b.c)) / rg),
      rejection: up >= 0.4, absorption: lo >= 0.4,
      sweep: prior.length < 20 ? null : b.l < pl && b.c > pl ? "BULLISH SWEEP of 20 day low $" + pl.toFixed(2) : b.h > ph && b.c < ph ? "BEARISH SWEEP of 20 day high $" + ph.toFixed(2) : null,
    };
  });
  const cnt = (n, k) => rows.slice(-n).filter((x) => x[k]).length;
  const last = rows[rows.length - 1], v = bars.slice(-21, -1).map((b) => b.v), rvol = mean(v) ? bars[bars.length - 1].v / mean(v) : null;
  const flags = [];
  if (rsi >= 70 && last.rejection) flags.push("BUYING EXHAUSTION: RSI " + r2(rsi, 1) + " with an upper wick of " + last.upperWickPct + "% of range");
  if (rsi <= 30 && last.absorption) flags.push("SELLING EXHAUSTION: RSI " + r2(rsi, 1) + " with a lower wick of " + last.lowerWickPct + "% of range");
  if (cnt(5, "rejection") >= 3) flags.push("REPEATED SUPPLY: 3 or more upper-wick rejections in 5 sessions");
  if (cnt(5, "absorption") >= 3) flags.push("REPEATED DEMAND: 3 or more lower-wick absorptions in 5 sessions");
  const net = cnt(20, "absorption") - cnt(20, "rejection");
  const clv5 = r2(mean(rows.slice(-5).map((x) => x.clv)));
  return {
    rule: "Rejection = upper wick at least 40% of range. Absorption = lower wick at least 40% of range.",
    latest: { ...last, provisional: last.date === provisionalDate }, counts5d: { rejections: cnt(5, "rejection"), absorptions: cnt(5, "absorption") }, counts20d: { rejections: cnt(20, "rejection"), absorptions: cnt(20, "absorption") },
    averageClv5d: clv5, sweeps20d: rows.slice(-20).filter((x) => x.sweep).map((x) => ({ date: x.date, event: x.sweep })), exhaustionFlags: flags, relativeVolume: orMissing(r2(rvol)),
    bias: net >= 2 && clv5 > 0 ? 1 : net <= -2 && clv5 < 0 ? -1 : clv5 >= 0.4 ? 1 : clv5 <= -0.4 ? -1 : 0,
  };
}

// Candlestick detector. Names depend on the prior 5-bar drift so a hammer and a hanging man are not confused.
export function candleLens(bars, provisionalDate, lookback = 10) {
  const found = [];
  const start = Math.max(8, bars.length - lookback);
  for (let i = start; i < bars.length; i++) {
    const b = bars[i], p = bars[i - 1], q = bars[i - 2];
    const g = (x) => ({ rg: Math.max(x.h - x.l, 1e-9), body: Math.abs(x.c - x.o), up: x.h - Math.max(x.o, x.c), lo: Math.min(x.o, x.c) - x.l, bull: x.c > x.o, bear: x.c < x.o });
    const B = g(b), P = g(p), Q = g(q);
    const avgBody = mean(bars.slice(i - 8, i).map((x) => Math.abs(x.c - x.o))) || 1e-9, avgRg = mean(bars.slice(i - 8, i).map((x) => x.h - x.l)) || 1e-9;
    const drift = p.c - bars[i - 6].c, dnT = drift < -avgRg * 0.5, upT = drift > avgRg * 0.5;
    const add = (pattern, bias) => found.push({ date: b.date, pattern, bias, provisional: b.date === provisionalDate });
    if (P.bear && B.bull && b.o <= p.c && b.c >= p.o && B.body > P.body) add("Bullish Engulfing", "BULLISH");
    if (P.bull && B.bear && b.o >= p.c && b.c <= p.o && B.body > P.body) add("Bearish Engulfing", "BEARISH");
    const doji = B.body <= B.rg * 0.1;
    if (doji) {
      if (B.lo >= B.rg * 0.6 && B.up <= B.rg * 0.15) add("Dragonfly Doji", "BULLISH");
      else if (B.up >= B.rg * 0.6 && B.lo <= B.rg * 0.15) add("Gravestone Doji", "BEARISH");
      else add("Doji", "NEUTRAL");
    } else {
      if (B.lo >= B.body * 2 && B.up <= B.body * 0.6 && B.rg >= avgRg * 0.7) { if (dnT) add("Hammer", "BULLISH"); else if (upT) add("Hanging Man", "BEARISH"); }
      if (B.up >= B.body * 2 && B.lo <= B.body * 0.6 && B.rg >= avgRg * 0.7) { if (dnT) add("Inverted Hammer", "BULLISH"); else if (upT) add("Shooting Star", "BEARISH"); }
      if (B.body >= B.rg * 0.9 && B.body >= avgBody * 1.2) add(B.bull ? "Bullish Marubozu" : "Bearish Marubozu", B.bull ? "BULLISH" : "BEARISH");
    }
    if (b.h < p.h && b.l > p.l) add("Inside Bar", "NEUTRAL");
    if (b.h > p.h && b.l < p.l) add("Outside Bar", B.bull ? "BULLISH" : B.bear ? "BEARISH" : "NEUTRAL");
    const mid = (q.o + q.c) / 2;
    if (Q.bear && Q.body > avgBody && P.body < Q.body * 0.4 && Math.max(p.o, p.c) <= q.c + Q.body * 0.2 && B.bull && b.c > mid) add("Morning Star", "BULLISH");
    if (Q.bull && Q.body > avgBody && P.body < Q.body * 0.4 && Math.min(p.o, p.c) >= q.c - Q.body * 0.2 && B.bear && b.c < mid) add("Evening Star", "BEARISH");
    if (upT && Math.abs(b.h - p.h) <= avgRg * 0.05 && P.bull && B.bear) add("Tweezer Top", "BEARISH");
    if (dnT && Math.abs(b.l - p.l) <= avgRg * 0.05 && P.bear && B.bull) add("Tweezer Bottom", "BULLISH");
    if (Q.bull && P.bull && B.bull && b.c > p.c && p.c > q.c) add("3-Bar Bullish Momentum", "BULLISH");
    if (Q.bear && P.bear && B.bear && b.c < p.c && p.c < q.c) add("3-Bar Bearish Momentum", "BEARISH");
  }
  found.reverse();
  const recentDates = bars.slice(-3).map((b) => b.date), rec = found.filter((f) => recentDates.includes(f.date));
  const s = rec.reduce((a, f) => a + (f.bias === "BULLISH" ? 1 : f.bias === "BEARISH" ? -1 : 0), 0);
  return { lookbackBars: lookback, patterns: found, netBias3d: s > 0 ? "BULLISH" : s < 0 ? "BEARISH" : "NEUTRAL", bias: Math.sign(s), note: "Patterns come from daily OHLC bars. PROVISIONAL means today's bar has not closed yet." };
}
