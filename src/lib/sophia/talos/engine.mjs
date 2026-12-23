/* eslint-disable @typescript-eslint/ban-ts-comment */
// @ts-nocheck -- TALOS v3 engine. Typed entry point: ./load.server.ts
// SOPHIA Live Desk: Server-Side Analytics & Channel Methodology Engine
// Architecture: TALOS remains the risk authority; SOPHIA is the data & visualization layer whose API feeds TALOS.
// Free-first, strictly read-only, zero fabricated numbers, all display timestamps in America/Chicago (CT).

export function formatCT(dateOrMs) {
  const d = typeof dateOrMs === "number" ? new Date(dateOrMs) : new Date(dateOrMs);
  if (Number.isNaN(d.getTime())) return "N/A";
  return d.toLocaleString("en-US", {
    timeZone: "America/Chicago",
    year: "numeric",
    month: "short",
    day: "2-digit",
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
    hour12: true,
  }) + " CT";
}

export const NYSE_HOLIDAYS = new Set(["2026-12-25", "2027-01-01", "2027-01-18", "2027-02-15", "2027-03-26", "2027-05-31", "2027-06-18", "2027-07-05", "2027-09-06", "2027-11-25", "2027-12-24"]);
export const NYSE_EARLY_CLOSES = new Set(["2026-12-24", "2027-11-26"]);

export function isUsMarketOpen(now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    weekday: "short",
    hour: "numeric",
    minute: "numeric",
    hour12: false,
  }).formatToParts(now);
  const map = Object.fromEntries(parts.map(p => [p.type, p.value]));
  if (map.weekday === "Sat" || map.weekday === "Sun") return false;
  const day = now.toLocaleDateString("en-CA", { timeZone: "America/New_York" });
  if (NYSE_HOLIDAYS.has(day)) return false;
  const mins = (Number(map.hour) % 24) * 60 + Number(map.minute);
  return mins >= 9 * 60 + 30 && mins < (NYSE_EARLY_CLOSES.has(day) ? 13 : 16) * 60;
}

export function parseYahooChart(json) {
  const result = json?.chart?.result?.[0];
  if (!result) throw new Error("Empty Yahoo Finance chart payload");
  const meta = result.meta || {};
  const ts = result.timestamp || [];
  const q = result.indicators?.quote?.[0] || {};
  const bars = [];
  for (let i = 0; i < ts.length; i++) {
    const o = q.open?.[i], h = q.high?.[i], l = q.low?.[i], c = q.close?.[i], v = q.volume?.[i];
    if (o == null || h == null || l == null || c == null) continue;
    bars.push({
      t: ts[i],
      date: new Date(ts[i] * 1000).toISOString().slice(0, 10),
      o: +Number(o).toFixed(4),
      h: +Number(h).toFixed(4),
      l: +Number(l).toFixed(4),
      c: +Number(c).toFixed(4),
      v: Number(v || 0),
    });
  }
  return { meta, bars };
}

export function aggregateTo4H(hourlyBars) {
  const buckets = new Map();
  for (const b of hourlyBars) {
    const bucketTs = Math.floor(b.t / (4 * 3600)) * (4 * 3600);
    const cur = buckets.get(bucketTs);
    if (!cur) {
      buckets.set(bucketTs, { t: bucketTs, date: b.date, o: b.o, h: b.h, l: b.l, c: b.c, v: b.v });
    } else {
      cur.h = Math.max(cur.h, b.h);
      cur.l = Math.min(cur.l, b.l);
      cur.c = b.c;
      cur.v += b.v;
    }
  }
  return Array.from(buckets.values()).sort((a, b) => a.t - b.t);
}

export function computeSMAs(bars, periods = [5, 10, 20, 30, 50, 200]) {
  const series = {};
  const latest = {};
  for (const p of periods) {
    const key = `sma${p}`;
    series[key] = [];
    let sum = 0;
    for (let i = 0; i < bars.length; i++) {
      sum += bars[i].c;
      if (i >= p) sum -= bars[i - p].c;
      if (i >= p - 1) {
        const val = +(sum / p).toFixed(4);
        series[key].push({ t: bars[i].t, value: val });
      }
    }
    latest[key] = series[key].length ? series[key][series[key].length - 1].value : null;
  }
  return { series, latest };
}

export function findMajorSwingLowIndex(bars, lookback = 45, manualAnchorDate = null) {
  if (!bars.length) return 0;
  if (manualAnchorDate) {
    const idx = bars.findIndex(b => b.date >= manualAnchorDate);
    if (idx !== -1) return idx;
  }
  const start = Math.max(0, bars.length - lookback);
  let minIdx = start;
  let minLow = Infinity;
  for (let i = start; i < bars.length; i++) {
    if (bars[i].l < minLow) {
      minLow = bars[i].l;
      minIdx = i;
    }
  }
  return minIdx;
}

export function computeAnchoredVwapChannel(bars, lookback = 45, manualAnchorDate = null) {
  if (!bars.length) return null;
  const anchorIdx = findMajorSwingLowIndex(bars, lookback, manualAnchorDate);
  const anchorBar = bars[anchorIdx];
  let cumPV = 0;
  let cumV = 0;
  let cumP2V = 0;
  const points = [];
  for (let i = anchorIdx; i < bars.length; i++) {
    const b = bars[i];
    const tp = (b.h + b.l + b.c) / 3;
    const vol = Math.max(b.v, 1);
    cumPV += tp * vol;
    cumV += vol;
    cumP2V += tp * tp * vol;
    const vwap = cumPV / cumV;
    const variance = Math.max(0, cumP2V / cumV - vwap * vwap);
    const sd = Math.sqrt(variance);
    points.push({
      t: b.t,
      date: b.date,
      mid: +vwap.toFixed(4),
      upper1: +(vwap + sd).toFixed(4),
      lower1: +(vwap - sd).toFixed(4),
      upper2: +(vwap + 2 * sd).toFixed(4),
      lower2: +(vwap - 2 * sd).toFixed(4),
      sigma: +sd.toFixed(4),
    });
  }
  const latest = points[points.length - 1] || null;
  return {
    anchorIndex: anchorIdx,
    anchorDate: anchorBar.date,
    anchorTimestamp: anchorBar.t,
    anchorLow: anchorBar.l,
    latest,
    points,
  };
}

export function computeRegressionChannel(bars, length = 30) {
  const n = Math.min(bars.length, Math.max(10, length));
  if (n < 5) return null;
  const slice = bars.slice(-n);
  let sumX = 0, sumY = 0, sumXY = 0, sumXX = 0;
  for (let i = 0; i < n; i++) {
    sumX += i;
    sumY += slice[i].c;
    sumXY += i * slice[i].c;
    sumXX += i * i;
  }
  const slope = (n * sumXY - sumX * sumY) / (n * sumXX - sumX * sumX || 1);
  const intercept = (sumY - slope * sumX) / n;
  const meanY = sumY / n;
  let ssRes = 0, ssTot = 0;
  const preds = [];
  for (let i = 0; i < n; i++) {
    const pred = intercept + slope * i;
    preds.push(pred);
    const diff = slice[i].c - pred;
    ssRes += diff * diff;
    ssTot += (slice[i].c - meanY) ** 2;
  }
  const sd = Math.sqrt(ssRes / n);
  const r2 = ssTot > 0 ? +(1 - ssRes / ssTot).toFixed(4) : 0;
  const points = slice.map((b, i) => ({
    t: b.t,
    mid: +preds[i].toFixed(4),
    upper1: +(preds[i] + sd).toFixed(4),
    lower1: +(preds[i] - sd).toFixed(4),
    upper2: +(preds[i] + 2 * sd).toFixed(4),
    lower2: +(preds[i] - 2 * sd).toFixed(4),
  }));
  return {
    length: n,
    slope: +slope.toFixed(4),
    slopePctPerBar: meanY > 0 ? +((slope / meanY) * 100).toFixed(4) : 0,
    sigma: +sd.toFixed(4),
    r2,
    latest: points[points.length - 1],
    points,
  };
}

export function computeDonchianChannel(bars, period = 20) {
  if (bars.length < period) return null;
  const points = [];
  for (let i = period - 1; i < bars.length; i++) {
    let hi = -Infinity, lo = Infinity;
    for (let j = i - period + 1; j <= i; j++) {
      if (bars[j].h > hi) hi = bars[j].h;
      if (bars[j].l < lo) lo = bars[j].l;
    }
    points.push({
      t: bars[i].t,
      upper: +hi.toFixed(4),
      lower: +lo.toFixed(4),
      mid: +((hi + lo) / 2).toFixed(4),
      width: +(hi - lo).toFixed(4),
    });
  }
  return {
    period,
    latest: points[points.length - 1],
    points,
  };
}

export function computeWickAnalysis(bars, donchian) {
  const resistance = donchian?.latest?.upper ?? null;
  const perBar = bars.map(b => {
    const range = Math.max(b.h - b.l, 0.0001);
    const bodyTop = Math.max(b.o, b.c);
    const bodyBot = Math.min(b.o, b.c);
    const upperWickDollar = +(b.h - bodyTop).toFixed(4);
    const lowerWickDollar = +(bodyBot - b.l).toFixed(4);
    const upperWickPct = +((upperWickDollar / range) * 100).toFixed(1);
    const lowerWickPct = +((lowerWickDollar / range) * 100).toFixed(1);
    const isGreen = b.c >= b.o;
    let classification = "NEUTRAL";
    if (upperWickPct >= 40) classification = "REJECTION";
    else if (lowerWickPct >= 40) classification = "ABSORPTION";
    return {
      t: b.t,
      date: b.date,
      upperWickDollar,
      lowerWickDollar,
      upperWickPct,
      lowerWickPct,
      range: +range.toFixed(4),
      isGreen,
      classification,
    };
  });

  let consecutiveRejectionCount = 0;
  for (let i = perBar.length - 1; i >= 0; i--) {
    const bar = bars[i];
    const w = perBar[i];
    const nearRes = resistance ? bar.h >= resistance * 0.985 : true;
    if (w.classification === "REJECTION" && nearRes) consecutiveRejectionCount++;
    else break;
  }

  return {
    latest: perBar[perBar.length - 1] || null,
    consecutiveRejectionCount,
    activeResistance: resistance,
    recentRejections10d: perBar.slice(-10).filter(w => w.classification === "REJECTION").length,
    recentAbsorptions10d: perBar.slice(-10).filter(w => w.classification === "ABSORPTION").length,
    series: perBar.slice(-90),
  };
}

export function computeVolumeProfile(bars, numBins = 24, lookback = 60) {
  const slice = bars.slice(-lookback);
  if (!slice.length) return null;
  let minP = Infinity, maxP = -Infinity;
  for (const b of slice) {
    if (b.l < minP) minP = b.l;
    if (b.h > maxP) maxP = b.h;
  }
  const step = (maxP - minP) / numBins || 1;
  const bins = Array.from({ length: numBins }, (_, i) => ({
    index: i,
    priceLow: +(minP + i * step).toFixed(2),
    priceHigh: +(minP + (i + 1) * step).toFixed(2),
    priceMid: +(minP + (i + 0.5) * step).toFixed(2),
    volume: 0,
    buyVol: 0,
    sellVol: 0,
  }));
  let totalVol = 0;
  for (const b of slice) {
    const tp = (b.h + b.l + b.c) / 3;
    const idx = Math.min(numBins - 1, Math.max(0, Math.floor((tp - minP) / step)));
    bins[idx].volume += b.v;
    if (b.c >= b.o) bins[idx].buyVol += b.v;
    else bins[idx].sellVol += b.v;
    totalVol += b.v;
  }
  let pocIdx = 0;
  for (let i = 1; i < bins.length; i++) {
    if (bins[i].volume > bins[pocIdx].volume) pocIdx = i;
  }
  // Value Area (70% of total volume expanding around POC)
  let vaVol = bins[pocIdx].volume;
  let lo = pocIdx, hi = pocIdx;
  while (vaVol < totalVol * 0.7 && (lo > 0 || hi < bins.length - 1)) {
    const nextLo = lo > 0 ? bins[lo - 1].volume : -1;
    const nextHi = hi < bins.length - 1 ? bins[hi + 1].volume : -1;
    if (nextHi >= nextLo) { hi++; vaVol += bins[hi].volume; }
    else { lo--; vaVol += bins[lo].volume; }
  }
  return {
    lookback: slice.length,
    poc: bins[pocIdx].priceMid,
    vah: bins[hi].priceHigh,
    val: bins[lo].priceLow,
    maxBinVolume: bins[pocIdx].volume,
    bins,
  };
}

export function computeSqueezeAndRule(bars, vwapCh, regCh, donchian) {
  const last = bars[bars.length - 1];
  const avgVol20 = bars.slice(-20).reduce((s, b) => s + b.v, 0) / Math.min(20, bars.length || 1);
  const volumeRatio = avgVol20 > 0 ? +(last.v / avgVol20).toFixed(2) : 0;
  const volumeConfirmed = last.v > avgVol20;

  // Squeeze detection: compare last 5-bar Donchian width vs prior 20-bar avg Donchian width + converging rails
  const dPts = donchian?.points || [];
  let isSqueeze = false;
  let widthCompressionRatio = 1;
  let convergingRails = false;
  if (dPts.length >= 15) {
    const recentWidth = dPts.slice(-5).reduce((s, p) => s + p.width, 0) / 5;
    const priorWidth = dPts.slice(-20, -5).reduce((s, p) => s + p.width, 0) / Math.max(1, dPts.slice(-20, -5).length);
    widthCompressionRatio = priorWidth > 0 ? +(recentWidth / priorWidth).toFixed(2) : 1;
    const prevUpper = dPts[dPts.length - 6].upper;
    const curUpper = dPts[dPts.length - 1].upper;
    const prevLower = dPts[dPts.length - 6].lower;
    const curLower = dPts[dPts.length - 1].lower;
    convergingRails = curUpper <= prevUpper && curLower >= prevLower && (curUpper - curLower) < (prevUpper - prevLower);
    isSqueeze = widthCompressionRatio <= 0.85 || convergingRails;
  }

  // Breakout check against prior bar's Donchian rail or VWAP +2σ/-2σ
  const prevDonchian = dPts.length >= 2 ? dPts[dPts.length - 2] : donchian?.latest;
  let breakoutDirection = "NONE";
  if (prevDonchian && last.c > prevDonchian.upper) breakoutDirection = "UP";
  else if (prevDonchian && last.c < prevDonchian.lower) breakoutDirection = "DOWN";
  else if (vwapCh?.latest && last.c > vwapCh.latest.upper2) breakoutDirection = "UP";
  else if (vwapCh?.latest && last.c < vwapCh.latest.lower2) breakoutDirection = "DOWN";

  const alertText = breakoutDirection !== "NONE"
    ? (volumeConfirmed
        ? `CONFIRMED ${breakoutDirection} RAIL BREAKOUT: Close ${last.c.toFixed(2)} with ${volumeRatio}x 20D avg vol`
        : `UNCONFIRMED ${breakoutDirection} RAIL BREAK: Vol ${volumeRatio}x (<1.0x 20D avg); wait for volume confirmation`)
    : (isSqueeze
        ? `CHANNEL SQUEEZE ACTIVE (width ${(widthCompressionRatio * 100).toFixed(0)}% of prior 15D): Watch rail break + vol > 20D avg`
        : `Normal channel width (${(widthCompressionRatio * 100).toFixed(0)}% of prior 15D): No rail break`);

  // Trade-the-Channel Rule
  let phase = "RANGE";
  let ruleText = "RANGE PHASE: Fade extremes (sell upper rail resistance, buy lower rail support).";
  if (breakoutDirection !== "NONE") {
    phase = "BREAKOUT";
    ruleText = volumeConfirmed
      ? `BREAKOUT PHASE (${breakoutDirection}): Confirmed rail close + vol ${volumeRatio}x > 20D avg; do not chase it. Wait for a retest of the broken rail.`
      : `BREAKOUT WATCH (${breakoutDirection}): not confirmed. Volume is ${volumeRatio}x the 20 day average. Do not chase it.`;
  } else if (regCh && Math.abs(regCh.slopePctPerBar) >= 0.12 && regCh.r2 >= 0.35) {
    phase = "MOMENTUM";
    const dir = regCh.slope > 0 ? "BULLISH" : "BEARISH";
    ruleText = `MOMENTUM PHASE (${dir}): Trade with the channel; ${regCh.slope > 0 ? "calls wait for a pullback" : "puts wait for a bounce"} toward the anchored VWAP midline ($${vwapCh?.latest?.mid?.toFixed(2) ?? "N/A"}).`;
  }

  return {
    avgVol20: Math.round(avgVol20),
    volumeRatio,
    volumeConfirmed,
    squeeze: {
      isSqueeze,
      convergingRails,
      widthCompressionRatio,
      breakoutDirection,
      volumeConfirmed,
      alertText,
    },
    activeRule: {
      phase,
      ruleText,
    },
  };
}

export function computeOptionsAnalytics(symbol, spot, bars, optionsSnapshot, earningsInfo) {
  const tickerChain = optionsSnapshot?.tickers?.[symbol] || null;
  // Compute 30-day & 52W rolling Historical Volatility (annualized) from daily OHLC closes
  const returns = [];
  for (let i = 1; i < bars.length; i++) {
    if (bars[i - 1].c > 0 && bars[i].c > 0) returns.push(Math.log(bars[i].c / bars[i - 1].c));
  }
  const rollingHv = [];
  for (let i = 20; i <= returns.length; i++) {
    const win = returns.slice(i - 20, i);
    const mean = win.reduce((s, x) => s + x, 0) / win.length;
    const v = win.reduce((s, x) => s + (x - mean) ** 2, 0) / (win.length - 1);
    rollingHv.push(Math.sqrt(v * 252));
  }
  const hv30 = rollingHv.length ? +(rollingHv[rollingHv.length - 1] * 100).toFixed(1) : null;
  const hvMin = rollingHv.length ? +(Math.min(...rollingHv) * 100).toFixed(1) : null;
  const hvMax = rollingHv.length ? +(Math.max(...rollingHv) * 100).toFixed(1) : null;

  if (!tickerChain || !tickerChain.contracts?.length) {
    return {
      available: false,
      source: "MISSING: no live option chain returned by the free sources for this symbol",
      pulledAtCT: optionsSnapshot?.pulledAtCT || null,
      expirations: [],
      contracts: [],
      maxPain: null,
      gex: null,
      ivMetrics: {
        atmIvPct: null,
        hv20Pct: hv30,
        hv52wLowPct: hvMin,
        hv52wHighPct: hvMax,
        ivRank: null,
        ivPercentile: null,
        ivCrushRisk: false,
        ivCrushReason: "Chain IV unavailable for this ticker",
        sourceNote: "20D and 52W realized vol from daily OHLC; option chain MISSING",
      },
    };
  }

  const nearestExp = tickerChain.expirations[0];
  const nearContracts = tickerChain.contracts.filter(c => c.expiration === nearestExp);
  const dte = Math.max(0, Math.round((new Date(nearestExp + "T16:00:00Z").getTime() - Date.now()) / 86400000));

  // ATM IV (average of nearest-strike call & put IV)
  const strikes = Array.from(new Set(nearContracts.map(c => c.strike))).sort((a, b) => a - b);
  let atmStrike = strikes[0];
  for (const s of strikes) {
    if (Math.abs(s - spot) < Math.abs(atmStrike - spot)) atmStrike = s;
  }
  const atmRows = nearContracts.filter(c => c.strike === atmStrike && c.iv != null);
  const atmIv = atmRows.length ? atmRows.reduce((s, r) => s + r.iv, 0) / atmRows.length : null;
  const atmIvPct = atmIv != null ? +(atmIv * 100).toFixed(1) : null;

  // Honest IV Rank / Percentile proxy using ATM Chain IV vs 52W realized vol range (since free 52W historical IV isn't available)
  let ivRank = null;
  let ivPercentile = null;
  if (atmIvPct != null && hvMin != null && hvMax != null && hvMax > hvMin) {
    ivRank = Math.max(0, Math.min(100, +(((atmIvPct - hvMin) / (hvMax - hvMin)) * 100).toFixed(1)));
    const below = rollingHv.filter(h => h * 100 <= atmIvPct).length;
    ivPercentile = +((below / rollingHv.length) * 100).toFixed(1);
  }

  // Days to earnings
  const daysToEarnings = earningsInfo?.date
    ? Math.ceil((new Date(earningsInfo.date + "T21:00:00Z").getTime() - Date.now()) / 86400000)
    : null;
  const ivCrushRisk = (dte <= 14 && (atmIvPct ?? 0) >= 28) || (daysToEarnings != null && daysToEarnings >= 0 && daysToEarnings <= 14);
  const ivCrushReason = ivCrushRisk
    ? (daysToEarnings != null && daysToEarnings <= 14
        ? `ELEVATED IV CRUSH RISK: Earnings in ${daysToEarnings}d (${earningsInfo.date}) + ATM IV ${atmIvPct}%`
        : `ELEVATED IV CRUSH RISK: Short-dated nearest exp (${dte} DTE) with ATM IV ${atmIvPct}% vs HV20 ${hv30}%`)
    : `Moderate IV (${atmIvPct ?? "N/A"}% ATM IV, ${dte} DTE)`;

  // Max Pain calculation on nearest expiration
  let maxPainStrike = atmStrike;
  let minTotalPain = Infinity;
  for (const testPrice of strikes) {
    let pain = 0;
    for (const c of nearContracts) {
      const oi = c.openInterest || 0;
      if (c.type === "call" && testPrice > c.strike) pain += (testPrice - c.strike) * oi * 100;
      if (c.type === "put" && testPrice < c.strike) pain += (c.strike - testPrice) * oi * 100;
    }
    if (pain < minTotalPain) {
      minTotalPain = pain;
      maxPainStrike = testPrice;
    }
  }

  // Gamma Exposure (GEX) by strike on nearest expiration
  const gexByStrike = new Map();
  let netGex = 0;
  let callWall = { strike: null, gex: -Infinity };
  let putWall = { strike: null, gex: Infinity };
  for (const c of nearContracts) {
    const g = c.gamma || 0;
    const oi = c.openInterest || 0;
    const signedGex = (c.type === "call" ? 1 : -1) * g * oi * 100 * spot * spot * 0.01;
    netGex += signedGex;
    gexByStrike.set(c.strike, (gexByStrike.get(c.strike) || 0) + signedGex);
    if (c.type === "call" && signedGex > callWall.gex) callWall = { strike: c.strike, gex: signedGex };
    if (c.type === "put" && signedGex < putWall.gex) putWall = { strike: c.strike, gex: signedGex };
  }
  // Find zero-gamma flip strike
  let zeroGammaStrike = null;
  let prevS = null, prevG = null;
  for (const s of strikes) {
    const g = gexByStrike.get(s) || 0;
    if (prevG != null && ((prevG < 0 && g >= 0) || (prevG > 0 && g <= 0))) {
      zeroGammaStrike = s;
      break;
    }
    prevS = s; prevG = g;
  }

  return {
    available: true,
    source: optionsSnapshot.source,
    pulledAtCT: optionsSnapshot.pulledAtCT,
    nearestExpiration: nearestExp,
    nearestDte: dte,
    expirations: tickerChain.expirations,
    contracts: tickerChain.contracts,
    maxPain: {
      expiration: nearestExp,
      strike: maxPainStrike,
      distancePct: +(((maxPainStrike - spot) / spot) * 100).toFixed(2),
    },
    gex: {
      expiration: nearestExp,
      netGexDollars: Math.round(netGex),
      regime: netGex >= 0 ? "POSITIVE GAMMA (Pinning / Mean-Reverting)" : "NEGATIVE GAMMA (Volatility Expanding)",
      callWallStrike: callWall.strike,
      putWallStrike: putWall.strike,
      zeroGammaStrike,
    },
    ivMetrics: {
      atmIvPct,
      hv20Pct: hv30,
      hv52wLowPct: hvMin,
      hv52wHighPct: hvMax,
      ivRank,
      ivPercentile,
      ivCrushRisk,
      ivCrushReason,
      sourceNote: "ATM IV solved from quote midpoints. IV rank is PARTIAL: it compares ATM IV with the 52 week range of realized volatility.",
    },
  };
}

export function computeStrikeRecommendations(spot, smas, optionsData) {
  let bullScore = 0;
  if (smas.sma5 && spot > smas.sma5) bullScore++;
  if (smas.sma20 && spot > smas.sma20) bullScore++;
  if (smas.sma50 && spot > smas.sma50) bullScore++;
  if (smas.sma200 && spot > smas.sma200) bullScore++;
  const trendDirection = bullScore >= 3 ? "BULLISH" : (bullScore <= 1 ? "BEARISH" : "NEUTRAL");
  const optionSide = trendDirection === "BEARISH" ? "put" : "call";

  const step = spot >= 200 ? 5 : (spot >= 50 ? 2.5 : 1);
  const atmComputed = Math.round(spot / step) * step;

  let picks;
  if (optionsData?.available && optionsData.contracts?.length) {
    const exp = optionsData.nearestExpiration;
    const rows = optionsData.contracts
      .filter(c => c.expiration === exp && c.type === optionSide)
      .sort((a, b) => a.strike - b.strike);
    const findClosest = (target) => rows.reduce((best, r) => !best || Math.abs(r.strike - target) < Math.abs(best.strike - target) ? r : best, null);
    const dir = optionSide === "call" ? 1 : -1;
    const targets = [
      { tier: "ITM", target: spot - dir * step * 2 },
      { tier: "ATM", target: spot },
      { tier: "OTM", target: spot + dir * step * 2 },
      { tier: "Deep OTM", target: spot + dir * step * 4 },
    ];
    picks = targets.map(t => {
      const c = findClosest(t.target);
      return {
        tier: t.tier,
        side: optionSide.toUpperCase(),
        expiration: exp,
        strike: c ? c.strike : +(Math.round(t.target / step) * step).toFixed(2),
        entryPriceAxis: c ? c.strike : +(Math.round(t.target / step) * step).toFixed(2),
        mark: c?.mark ?? null,
        bid: c?.bid ?? null,
        ask: c?.ask ?? null,
        delta: c?.delta ?? null,
        ivPct: c?.iv != null ? +(c.iv * 100).toFixed(1) : null,
        source: "live option chain (see options.source)",
      };
    });
  } else {
    const dir = optionSide === "call" ? 1 : -1;
    picks = [
      { tier: "ITM", strike: +(atmComputed - dir * step * 2).toFixed(2) },
      { tier: "ATM", strike: +atmComputed.toFixed(2) },
      { tier: "OTM", strike: +(atmComputed + dir * step * 2).toFixed(2) },
      { tier: "Deep OTM", strike: +(atmComputed + dir * step * 4).toFixed(2) },
    ].map(p => ({
      ...p,
      side: optionSide.toUpperCase(),
      expiration: "Standard increment",
      entryPriceAxis: p.strike,
      mark: null, bid: null, ask: null, delta: null, ivPct: null,
      source: "Computed strike increment (no live chain available for this ticker)",
    }));
  }

  return { trendDirection, bullScore, optionSide: optionSide.toUpperCase(), picks };
}

export function buildSophiaDeskPayload({
  symbol,
  dailyParsed,
  hourlyParsed,
  optionsSnapshot,
  earningsSnapshot,
  regLen = 30,
  anchorDate = null,
}) {
  const { meta, bars } = dailyParsed;
  const bars4h = hourlyParsed ? aggregateTo4H(hourlyParsed.bars) : [];
  const last = bars[bars.length - 1];
  const prevClose = meta.chartPreviousClose ?? meta.previousClose ?? (bars.length >= 2 ? bars[bars.length - 2].c : last.c);
  const price = meta.regularMarketPrice ?? last.c;
  const change = +(price - prevClose).toFixed(4);
  const changePct = prevClose ? +((change / prevClose) * 100).toFixed(2) : 0;
  const asOfEpoch = meta.regularMarketTime || last.t;
  const nowMs = Date.now();
  const quoteAgeSec = Math.max(0, Math.round(nowMs / 1000 - asOfEpoch));

  const { series: smaSeries, latest: smas } = computeSMAs(bars, [5, 10, 20, 30, 50, 200]);
  const anchoredVwapDaily = computeAnchoredVwapChannel(bars, 45, anchorDate);
  const anchoredVwap4h = bars4h.length ? computeAnchoredVwapChannel(bars4h, 45, null) : null;
  const regression = computeRegressionChannel(bars, regLen);
  const donchian = computeDonchianChannel(bars, 20);
  const wickAnalysis = computeWickAnalysis(bars, donchian);
  const volumeProfile = computeVolumeProfile(bars, 24, 60);
  const { avgVol20, volumeRatio, volumeConfirmed, squeeze, activeRule } = computeSqueezeAndRule(bars, anchoredVwapDaily, regression, donchian);

  const earningsInfo = earningsSnapshot?.tickers?.[symbol] || { date: null, note: "No earnings date", source: "N/A" };
  const daysToEarnings = earningsInfo?.date
    ? Math.ceil((new Date(earningsInfo.date + "T21:00:00Z").getTime() - nowMs) / 86400000)
    : null;

  const options = computeOptionsAnalytics(symbol, price, bars, optionsSnapshot, earningsInfo);
  const strikeRecommendations = computeStrikeRecommendations(price, smas, options);

  return {
    schemaVersion: "sophia-desk-v3.0",
    architecture: {
      riskAuthority: "TALOS",
      dataVisualizationLayer: "SOPHIA Live Desk",
      mode: "PAPER_ONLY_READ_ONLY",
    },
    meta: {
      symbol,
      name: meta.longName || meta.shortName || symbol,
      exchange: meta.fullExchangeName || meta.exchangeName || "US",
      marketState: isUsMarketOpen() ? "REGULAR" : "CLOSED_OR_EXTENDED",
      marketOpen: isUsMarketOpen(),
      asOfEpoch,
      asOfCT: formatCT(asOfEpoch * 1000),
      fetchedAtEpoch: Math.floor(nowMs / 1000),
      fetchedAtCT: formatCT(nowMs),
      quoteAgeSec,
      pollIntervalSec: isUsMarketOpen() ? 20 : 60,
      source: "Free public sources",
    },
    quote: {
      price: +price.toFixed(4),
      previousClose: +prevClose.toFixed(4),
      change,
      changePct,
      dayHigh: +(meta.regularMarketDayHigh ?? last.h).toFixed(4),
      dayLow: +(meta.regularMarketDayLow ?? last.l).toFixed(4),
      volume: Number(meta.regularMarketVolume ?? last.v),
      avgVolume20: avgVol20,
      volumeRatio,
      volumeConfirmed,
    },
    ohlc: bars.slice(-180),
    ohlc4h: bars4h.slice(-120),
    smas: {
      latest: smas,
      series: Object.fromEntries(Object.entries(smaSeries).map(([k, v]) => [k, v.slice(-180)])),
    },
    channels: {
      anchoredVwapDaily,
      anchoredVwap4h,
      regression,
      donchian: donchian ? { ...donchian, points: donchian.points.slice(-180) } : null,
      squeeze,
      activeRule,
    },
    wickAnalysis,
    volumeProfile,
    options,
    strikeRecommendations,
    earnings: {
      ...earningsInfo,
      daysToEvent: daysToEarnings,
    },
  };
}
