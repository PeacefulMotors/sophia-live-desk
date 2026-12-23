/* eslint-disable @typescript-eslint/ban-ts-comment */
// @ts-nocheck -- TALOS v3 engine. Typed entry point: ./load.server.ts
// SOPHIA desk builder: gathers free data, runs the six lenses, then writes one plain recommendation.
// Location rule (Dec 23 2026): calls and long stock enter at DEPTH and exit at HEIGHT. Puts enter at HEIGHT and exit at DEPTH.

import * as src from "./sources.mjs";
import { buildSophiaDeskPayload, isUsMarketOpen, formatCT } from "./engine.mjs";
import { maxPain, gammaExposure, optionMetricStatus, IV_RANK_GAP } from "./options-metrics.ts";
import { MISSING, r2, technicalLens, quantLens, fundamentalLens, wickLens, candleLens } from "./lenses.mjs";
import { shapeChain, expectedMove, strategyMatrix, macroEvents, sevenGates } from "./strategy.mjs";

const money = (v) => "$" + Number(v).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const nyDay = (ms) => new Date(ms).toLocaleDateString("en-CA", { timeZone: "America/New_York" });
const SECTOR_ETF = { "Communication Services": "XLC", "Consumer Cyclical": "XLY", "Consumer Defensive": "XLP", Energy: "XLE", Financial: "XLF", "Financial Services": "XLF", Healthcare: "XLV", Industrials: "XLI", "Basic Materials": "XLB", "Real Estate": "XLRE", Technology: "XLK", Utilities: "XLU" };
const pctChange = (bars, n) => (bars?.length > n ? (bars[bars.length - 1].c / bars[bars.length - 1 - n].c - 1) * 100 : null);

const DEPTH_MAX = 35, HEIGHT_MIN = 65, EXIT_EDGE = 20;

export function locationPlan(bars, base, tech, atr, price) {
  const w = bars.slice(-20), lo = Math.min(...w.map((b) => b.l), price), hi = Math.max(...w.map((b) => b.h), price), span = hi - lo;
  if (!(span > 0) || !(atr > 0)) return null;
  const at = (p) => r2(lo + (span * p) / 100), pos = r2(((price - lo) / span) * 100, 0);
  const zone = pos <= DEPTH_MAX ? "DEPTH" : pos >= HEIGHT_MIN ? "HEIGHT" : "MIDDLE";
  const reg = base.regression?.latest || base.regression?.points?.[base.regression.points.length - 1];
  const levels = [...tech.out.support, ...tech.out.resistance];
  if (reg?.lower1 != null) levels.push({ price: r2(reg.lower1), source: "lower regression rail" }, { price: r2(reg.upper1), source: "upper regression rail" });
  if (tech.out.bollinger !== MISSING) levels.push({ price: tech.out.bollinger.lower, source: "lower Bollinger band" }, { price: tech.out.bollinger.upper, source: "upper Bollinger band" });
  const inside = (a, b) => levels.filter((x) => x.price >= a && x.price <= b).sort((x, y) => x.price - y.price).filter((x, i, arr) => arr.findIndex((k) => k.source === x.source) === i).slice(0, 5);
  const depth = { low: r2(lo), high: at(DEPTH_MAX) }, height = { low: at(HEIGHT_MIN), high: r2(hi) };
  return {
    rangePositionPct: pos, zone, rangeLow: r2(lo), rangeHigh: r2(hi), basis: "20 session low to high. 0% is depth (support), 100% is height (resistance).",
    bollingerPositionPct: tech.out.bollinger === MISSING ? MISSING : r2(tech.out.bollinger.percentB * 100, 0),
    regressionPositionPct: reg?.lower1 != null && reg.upper1 > reg.lower1 ? r2(((price - reg.lower1) / (reg.upper1 - reg.lower1)) * 100, 0) : MISSING,
    bull: {
      side: "CALLS AND LONG STOCK", entryZone: { ...depth, label: "DEPTH" }, exitZone: { low: at(100 - EXIT_EDGE), high: r2(hi), label: "HEIGHT" },
      entryLimit: depth.high, target: at(100 - EXIT_EDGE), stop: r2(Math.max(0.01, lo - atr * 0.25)), inZone: zone === "DEPTH",
      flag: zone === "HEIGHT" ? "CHASING HEIGHT - WAIT FOR PULLBACK" : zone === "MIDDLE" ? "MIDDLE OF RANGE - WAIT FOR DEPTH" : "AT DEPTH - ENTRY ZONE",
      trigger: "Stock trades at or below " + money(depth.high) + " and holds above " + money(lo), levels: inside(depth.low, depth.high), exitLevels: inside(at(100 - EXIT_EDGE), hi),
    },
    bear: {
      side: "PUTS AND BEAR PUT SPREADS", entryZone: { ...height, label: "HEIGHT" }, exitZone: { low: r2(lo), high: at(EXIT_EDGE), label: "DEPTH" },
      entryLimit: height.low, target: at(EXIT_EDGE), stop: r2(hi + atr * 0.25), inZone: zone === "HEIGHT",
      flag: zone === "DEPTH" ? "CHASING DEPTH - WAIT FOR BOUNCE" : zone === "MIDDLE" ? "MIDDLE OF RANGE - WAIT FOR HEIGHT" : "AT HEIGHT - ENTRY ZONE",
      trigger: "Stock bounces to or above " + money(height.low) + " and fails under " + money(hi), levels: inside(height.low, height.high), exitLevels: inside(lo, at(EXIT_EDGE)),
    },
  };
}

function windLayers({ news, price, prevClose, atr, tech, sector, sectorEtf, sectorBars, spyBars, rspBars, bars, now }) {
  const L = [];
  const fresh = news.filter((n) => n.date && (Date.parse(nyDay(now)) - Date.parse(n.date)) / 86400000 <= 1), mv = atr ? Math.abs(price - prevClose) / atr : null;
  L.push({ layer: "Headline catalyst", status: !news.length ? MISSING : fresh.length ? "FRESH" : "STALE", score: 0, detail: !news.length ? "No headline source answered" : fresh.length + " headline(s) since yesterday. Today's move is " + r2(mv) + "x the average daily range (ATR). Direction is not scored: sentiment lane NOT YET LIVE" });
  const r5 = pctChange(bars, 5), r20 = pctChange(bars, 20), rate5 = r5 / 5, rate20 = r20 / 20, m = tech.macd;
  const acc = m && r5 != null && r20 != null ? (rate5 > 0 && rate5 > rate20 && m.slope === "RISING" ? 1 : rate5 < 0 && rate5 < rate20 && m.slope === "FALLING" ? -1 : 0) : null;
  L.push({ layer: "Momentum trajectory", status: acc == null ? MISSING : acc > 0 ? "TAILWIND" : acc < 0 ? "HEADWIND" : "NEUTRAL", score: acc || 0, detail: acc == null ? "Not enough bars" : "5 day " + r2(r5) + "%, 20 day " + r2(r20) + "%, MACD histogram " + m.slope.toLowerCase() });
  const spread = (a, b, n) => { const x = pctChange(a, n), y = pctChange(b, n); return x == null || y == null ? null : x - y; };
  const s = spread(sectorBars, spyBars, 20);
  L.push({ layer: "Sector wind", status: s == null ? MISSING : s > 0.5 ? "TAILWIND" : s < -0.5 ? "HEADWIND" : "NEUTRAL", score: s == null ? 0 : s > 0.5 ? 1 : s < -0.5 ? -1 : 0, detail: s == null ? (sector ? "Sector fund data did not load" : "No single sector applies to this symbol") : sector + " (" + sectorEtf + ") vs SPY over 20 days: " + (s >= 0 ? "+" : "") + r2(s) + " points" });
  const b = spread(rspBars, spyBars, 20);
  L.push({ layer: "Breadth confirmation", status: b == null ? MISSING : b > 0.5 ? "TAILWIND" : b < -0.5 ? "HEADWIND" : "NEUTRAL", score: b == null ? 0 : b > 0.5 ? 1 : b < -0.5 ? -1 : 0, detail: b == null ? "RSP or SPY data did not load" : "Proxy: equal weight RSP vs SPY over 20 days: " + (b >= 0 ? "+" : "") + r2(b) + " points" });
  const total = L.reduce((a, x) => a + x.score, 0);
  return { layers: L, net: total, verdict: total >= 2 ? "TAILWIND" : total <= -2 ? "HEADWIND" : "MIXED" };
}

function chooseBias({ tech, price, wick, candle, fund, wind, regression }) {
  const votes = [];
  const v = (name, x, w = 1) => votes.push({ name, vote: Math.sign(x) * w });
  v("Swing structure", tech.out.trend.bias);
  v("Price vs SMA50 and SMA200", tech.s50 && tech.s200 ? (price > Math.max(tech.s50, tech.s200) ? 1 : price < Math.min(tech.s50, tech.s200) ? -1 : 0) : 0);
  v("RSI and MACD", tech.macd && tech.rsi != null ? (tech.macd.histogram > 0 && tech.rsi > 50 ? 1 : tech.macd.histogram < 0 && tech.rsi < 50 ? -1 : 0) : 0);
  v("Regression slope", regression?.r2 >= 0.35 ? regression.slope : 0);
  const rs = tech.out.relativeStrengthVsSpy.d20;
  v("Relative strength vs SPY", rs !== MISSING && Math.abs(rs.spreadPct) > 1 ? rs.spreadPct : 0);
  v("Wicks", wick.bias); v("Candlesticks", candle.bias); v("Fundamentals", fund.bias, 0.5); v("Wind layers", Math.abs(wind.net) >= 2 ? wind.net : 0);
  const score = votes.reduce((a, x) => a + x.vote, 0);
  return { score, maxScore: 8.5, direction: score >= 2.5 ? "BULLISH" : score <= -2.5 ? "BEARISH" : "NEUTRAL", votes };
}

/** @param {{ symbol: string, regLen?: number, anchorDate?: string | null, backupBars?: ((symbol: string) => Promise<{ bars: any[], source: string }>) | null }} input */
export async function buildDesk({ symbol, regLen = 30, anchorDate = null, backupBars = null }) {
  const now = Date.now(), T = src.makeTracker();
  const isSpy = symbol === "SPY";
  const [daily, hourly, monthly, spyD, rspD, cn, fv, yn, cal, intermarket] = await Promise.all([
    src.yahooChart(T, symbol, "1d", "2y", "daily candles", 5000), src.yahooChart(T, symbol, "60m", "3mo", "4 hour candles", 60000),
    src.yahooChart(T, symbol, "1mo", "5y", "5 year monthly tape", 3600000),
    isSpy ? null : src.fundBars(T, "SPY", "2y", "SPY regime and relative strength", 30000), src.fundBars(T, "RSP", "3mo", "breadth proxy", 300000),
    src.cnbcQuote(T, symbol), src.finviz(T, symbol), src.yahooNews(T, symbol), src.macroCalendar(T),
    src.intermarket(T),
  ]);
  const isEtf = daily?.meta?.instrumentType === "ETF" || /Fund/i.test(cn?.subType || "") || !!fv?.isFund;
  const sector = isEtf ? null : fv?.sector || yn?.sector || null, sectorEtf = SECTOR_ETF[sector] || null;
  const [info, hist, na, sa, chain, sectorD, intraday, monthlyAlt] = await Promise.all([
    src.nasdaqInfo(T, symbol, isEtf), src.nasdaqHistory(T, symbol, isEtf), isEtf ? null : src.nasdaqAnalyst(T, symbol), isEtf ? null : src.stockAnalysis(T, symbol),
    src.optionChain(T, symbol, isEtf), sectorEtf ? src.fundBars(T, sectorEtf, "3mo", "sector wind", 300000) : null,
    hourly ? null : src.cnbcIntraday(T, symbol), monthly ? null : src.monthlyBackup(T, symbol, isEtf),
  ]);

  // Daily bars: Yahoo first, Nasdaq fills missing sessions or takes over when Yahoo is blocked.
  const map = new Map((daily?.bars || []).map((b) => [b.date, b]));
  const filled = [];
  for (const h of hist || []) if (!map.has(h.date) && h.date < nyDay(now)) { map.set(h.date, src.withTime([h])[0]); filled.push(h.date); }
  // Last resort: the keyed fallback chain, which runs only when both free sources came up short.
  let backupFrom = null;
  if (map.size < 30 && backupBars) {
    const got = await backupBars(symbol).catch((err) => { T.log("Fallback chain", "daily candles", false, String(err?.message || err).slice(0, 200)); return null; });
    for (const b of got?.bars || []) { const date = nyDay(b.t); if (!map.has(date)) map.set(date, { ...b, t: b.t / 1000, date }); }
    if (got) { backupFrom = got.source; T.log(got.source, "daily candles fallback", true, ""); }
  }
  if (!daily && cn && cn.open != null && cn.high != null && isUsMarketOpen()) map.set(nyDay(now), { t: Date.parse(nyDay(now) + "T14:30:00Z") / 1000, date: nyDay(now), o: cn.open, h: cn.high, l: cn.low, c: cn.price, v: cn.volume || 0 });
  const bars = [...map.values()].sort((a, b) => a.t - b.t);
  if (bars.length < 30) return { notFound: true, symbol, error: bars.length ? "Only " + bars.length + " daily bars found for " + symbol + ". SOPHIA needs at least 30." : "No price history found for " + symbol + ". Check the ticker.", sources: T.status };

  const price = daily?.meta?.regularMarketPrice ?? cn?.price ?? bars[bars.length - 1].c;
  const quoteDay = nyDay((daily?.meta?.regularMarketTime || bars[bars.length - 1].t) * 1000);
  const before = bars.filter((b) => b.date < quoteDay), prevClose = before[before.length - 1]?.c ?? cn?.previousClose ?? price;
  const provisional = isUsMarketOpen() ? nyDay(now) : null;

  // Earnings: list every source, flag conflicts, use the earliest upcoming date.
  const today = nyDay(now);
  const eds = [["Nasdaq / Zacks", na?.earningsDate], ["StockAnalysis", sa?.nextEarnings], ["CNBC", cn?.nextEarnings]].filter(([, d]) => d && d >= today).map(([source, date]) => ({ source, date }));
  const eDate = eds.map((x) => x.date).sort()[0] || null, conflict = new Set(eds.map((x) => x.date)).size > 1;
  const eSource = eds.length ? eds.map((x) => x.source + " " + x.date).join(", ") : isEtf ? "fund, no earnings" : "no free source returned an upcoming date";

  const shaped = shapeChain(chain, price, now);
  const chainNote = !chain ? "No free source returned an option chain for this symbol" : "The chain has no expiry 14 or more days out with enough two-sided quotes";
  const base = buildSophiaDeskPayload({
    symbol, dailyParsed: { meta: { ...(daily?.meta || {}), longName: daily?.meta?.longName || cn?.name || symbol, regularMarketPrice: price, chartPreviousClose: prevClose }, bars: bars.slice(-300) },
    hourlyParsed: hourly || intraday, regLen, anchorDate,
    optionsSnapshot: shaped ? { source: chain.source, pulledAtCT: formatCT(chain.pulledAt), tickers: { [symbol]: shaped } } : null,
    earningsSnapshot: { tickers: { [symbol]: { date: eDate, source: eSource, note: conflict ? "Sources disagree, earliest date used" : "" } } },
  });
  const ch = base.channels, iv = base.options.ivMetrics;
  iv.ivRankProxy = iv.ivRank; iv.ivPercentileProxy = iv.ivPercentile;
  // Same number, labelled PARTIAL everywhere it is shown: it is measured against realized volatility, not past IV.
  iv.ivRankStatus = iv.ivRank == null ? MISSING : "PARTIAL"; iv.ivRankGap = IV_RANK_GAP;
  iv.ivRank ??= MISSING; iv.ivPercentile ??= MISSING;
  // Max pain needs every listed strike, so it reads the raw chain. Gamma needs the computed Greeks.
  const expRows = shaped ? chain.contracts.filter((c) => c.expiration === shaped.target) : [];
  base.options.maxPain = shaped ? maxPain(expRows, price) : null;
  base.options.gex = shaped ? gammaExposure(shaped.contracts.filter((c) => c.expiration === shaped.target), price) : null;
  base.options.metricStatus = optionMetricStatus({ chain: !!shaped, iv: iv.atmIvPct != null, ivRank: iv.ivRankStatus === "PARTIAL", maxPain: !!base.options.maxPain, gex: !!base.options.gex });
  if (chain?.quotedAsOf) base.options.quotedAsOf = chain.quotedAsOf;
  const em = expectedMove(shaped, price, iv.atmIvPct, now);
  const spyBars = isSpy ? bars : spyD;
  const tech = technicalLens(bars, ch, spyBars);
  const wick = wickLens(bars, ch, tech.rsi, provisional), candle = candleLens(bars, provisional);
  const quant = quantLens(bars, ch.regression, iv, em);
  const fund = fundamentalLens(isEtf, sa, fv, cn, na, { date: eDate, source: eSource });
  const seen = new Set(), news = [...(fv?.news || []), ...(yn?.news || [])].filter((n) => { const k = n.title.toLowerCase().slice(0, 60); if (seen.has(k) || !/^https?:/.test(n.url)) return false; seen.add(k); return true; })
    .sort((a, b) => (b.date || "").localeCompare(a.date || "")).slice(0, 12);
  const macro = macroEvents(cal, now);
  const wind = windLayers({ news, price, prevClose, atr: tech.atr, tech, sector, sectorEtf, sectorBars: sectorD, spyBars, rspBars: rspD, bars, now });
  const loc = locationPlan(bars, ch, tech, tech.atr, price);
  const bias = chooseBias({ tech, price, wick, candle, fund, wind, regression: ch.regression });

  // Strategy matrix, each row tagged with its own location verdict.
  const matrix = loc ? strategyMatrix({ shaped, spot: price, em, earnings: eDate, now, chainNote, plan: { bull: loc.bull, supportStop: loc.bull.stop }, stockQuote: { ask: info?.ask > 0 ? info.ask : null } }) : [];
  for (const s of matrix) {
    const p = s.bias === "BEARISH" ? loc.bear : loc.bull;
    Object.assign(s, { locationFlag: p.flag, locationReady: p.inZone, entryZone: p.entryZone, exitZone: p.exitZone, entryTrigger: p.trigger, stockTarget: p.target, invalidation: { price: p.stop, rule: "Daily close " + (p === loc.bear ? "at or above " : "at or below ") + money(p.stop) } });
    if (s.status === "AVAILABLE" && s.expiration !== "NONE") {
      s.earningsRisk = eDate && eDate <= s.expiration ? "EARNINGS RISK: " + eDate + " is inside this expiry" : "none found inside this expiry";
      if (!p.inZone) s.requote = "Contract prices are today's. Quote them again when the stock reaches the entry zone.";
    }
  }

  // Recommended ticket
  const get = (id) => matrix.find((x) => x.id === id && x.status === "AVAILABLE");
  let rec = null;
  if (bias.direction === "BULLISH") { const d = get("bull_call_debit"); rec = d?.liveFit === "YES" ? d : get("fractional_shares"); }
  if (bias.direction === "BEARISH") rec = get("bear_put_debit") || null;
  const dir = bias.direction === "BEARISH" ? -1 : 1, plan = loc && (dir < 0 ? loc.bear : loc.bull);
  const lastFull = spyBars ? spyBars.filter((b) => !(isUsMarketOpen() && b.date === today)).slice(-21) : null;
  const vAvg = lastFull?.length === 21 ? lastFull.slice(0, 20).reduce((a, b) => a + b.v, 0) / 20 : null;
  const spy = spyBars && vAvg ? { price: isSpy ? price : spyBars[spyBars.length - 1].c, asOf: isUsMarketOpen() && spyBars[spyBars.length - 1].date !== today ? "prior close" : "latest", volRatio: r2(lastFull[20].v / vAvg), volOk: lastFull[20].v >= vAvg } : null;
  const prices = [{ source: "Yahoo", price: daily ? price : null }, { source: "CNBC", price: cn?.price }, { source: "Nasdaq", price: info?.price }];
  const gates = sevenGates({ symbol, spy, macro, earnings: eDate, rec, prices, barCount: bars.length, now, isFund: isEtf });
  const confirmed = dir > 0 ? candle.bias > 0 || wick.latest.absorption || !!wick.latest.sweep?.startsWith("BULLISH") : candle.bias < 0 || wick.latest.rejection || !!wick.latest.sweep?.startsWith("BEARISH");
  const windAgainst = wind.net * dir <= -2;
  let verdict, reason;
  if (gates.failedCount) [verdict, reason] = ["NO TRADE", gates.bannerText.replace("NO TRADE: ", "")];
  else if (bias.direction === "NEUTRAL") [verdict, reason] = ["NO TRADE", "The evidence is split, so there is no edge to pay for"];
  else if (!rec) [verdict, reason] = ["NO TRADE", "No bear put spread has usable quotes, and SOPHIA does not short stock"];
  else if (windAgainst) [verdict, reason] = ["NO TRADE", "The wind layers point the other way"];
  else if (!plan.inZone) [verdict, reason] = ["WAIT", plan.flag];
  else if (!confirmed) [verdict, reason] = ["WATCH", "Price is in the entry zone but no " + (dir > 0 ? "bullish" : "bearish") + " wick or candle confirms it yet"];
  else [verdict, reason] = ["PAPER CANDIDATE", "In the entry zone with confirmation and no failed gate"];

  const o = tech.out, F = (v, s = "") => (v === MISSING || v == null ? MISSING : v + s), rs = o.relativeStrengthVsSpy.d20;
  const patterns = candle.patterns.slice(0, 3).map((p) => p.pattern + " " + p.date + (p.provisional ? " (PROVISIONAL)" : "")).join(", ") || "no pattern in the last 10 bars";
  const cl = (topic, text) => ({ topic, text });
  const supporting = [
    cl("Location", loc ? "Range position " + loc.rangePositionPct + "% (0% depth, 100% height). " + (rec || bias.direction !== "NEUTRAL" ? plan.flag + ". Entry zone " + money(plan.entryZone.low) + " to " + money(plan.entryZone.high) + ", exit zone " + money(plan.exitZone.low) + " to " + money(plan.exitZone.high) + "." : "Calls: " + loc.bull.flag + ". Puts: " + loc.bear.flag + ".") : MISSING),
    cl("Trend and averages", o.trend.label + ". Price is " + (o.sma.cross === MISSING ? "MISSING a 200 day average" : o.sma.cross.pricePosition.toLowerCase() + " SMA50 " + money(o.sma.sma50) + " and SMA200 " + money(o.sma.sma200)) + "."),
    cl("Momentum", "RSI(14) " + F(o.oscillators.rsi14) + ". MACD histogram " + (tech.macd ? tech.macd.histogram + " and " + tech.macd.slope.toLowerCase() : MISSING) + "."),
    cl("Relative strength", isSpy ? "SPY is the benchmark." : rs === MISSING ? MISSING : (rs.spreadPct >= 0 ? "Ahead of" : "Behind") + " SPY by " + Math.abs(rs.spreadPct) + " points over 20 days."),
    cl("Wicks", "Last 20 days: " + wick.counts20d.rejections + " upper-wick rejections, " + wick.counts20d.absorptions + " lower-wick absorptions. 5 day close location " + wick.averageClv5d + "."),
    cl("Candlesticks", patterns + ". 3 day bias " + candle.netBias3d + "."),
    cl("Fundamentals", isEtf ? "Fund, so company fundamentals do not apply." : fund.strengths.length + fund.weaknesses.length ? "Strengths: " + (fund.strengths.join(", ") || "none") + ". Weaknesses: " + (fund.weaknesses.join(", ") || "none") + "." : MISSING),
    cl("Quant and volatility", "20 day Z-score " + quant.zScore20 + ". ATM IV " + F(quant.atmIvPct, "%") + " vs realized " + F(quant.hv20Pct, "%") + ". Expected move " + (em ? "$" + em.oneSigmaDollars + " (" + em.oneSigmaPct + "%) by " + em.expiration : MISSING) + "."),
    cl("Events", "Earnings " + (eDate || (isEtf ? "not applicable" : MISSING)) + (conflict ? " (sources disagree)" : "") + ". Next hard macro event: " + (macro.events.find((m) => m.hard) ? macro.events.find((m) => m.hard).title + " " + macro.events.find((m) => m.hard).atCT : MISSING) + "."),
    cl("Four winds", wind.verdict + ". " + wind.layers.map((l) => l.layer + " " + l.status).join(", ") + "."),
    cl("Gates", gates.passCount + " pass, " + gates.cautionCount + " flag, " + gates.failedCount + " fail."),
  ];
  const against = bias.votes.filter((v) => v.vote * dir < 0).map((v) => v.name);
  const counterRisks = [
    ...(bias.direction !== "NEUTRAL" && plan ? [cl("Invalidation", "The idea is wrong on a daily close " + (dir > 0 ? "at or below " : "at or above ") + money(plan.stop) + ".")] : []),
    ...(against.length && bias.direction !== "NEUTRAL" ? [cl("Evidence against", against.join(", ") + " point the other way.")] : []),
    ...(plan && bias.direction !== "NEUTRAL" && !plan.inZone ? [cl("Location", plan.flag + ". Buying here gives up the edge.")] : []),
    ...(rec?.earningsRisk?.startsWith("EARNINGS RISK") ? [cl("Earnings", rec.earningsRisk + ". Exit is planned for " + rec.exitBy.label + ".")] : []),
    ...(rec?.breakevenCheck?.startsWith("MARKET DISAGREES") ? [cl("Expected move", rec.breakevenCheck)] : []),
    ...(rec?.quoteQuality?.startsWith("WIDE") ? [cl("Fill quality", rec.quoteQuality)] : []),
    ...(rec && rec.riskReward !== MISSING && rec.riskReward < 1 ? [cl("Reward to risk", "Target profit is smaller than the stop loss (" + rec.riskReward + " to 1).")] : []),
    ...(wick.exhaustionFlags.map((x) => cl("Exhaustion", x))), cl("Backtest", "BT:MISSING. No 5 year backtest supports this setup."),
  ];
  const quoteLive = isUsMarketOpen() && (rec?.id === "fractional_shares" ? info?.ask > 0 : !!shaped);
  const sub = gates.gates.filter((g) => g.id !== 6 && g.status !== "FAIL" && !(g.id === 1 && !spy) && !(g.id === 4 && !rec)).length;
  const score = rec ? { points: sub + (rec.capitalRequired <= 30 ? 1 : 0) + (quoteLive && plan.inZone ? 1 : 0) + 1, outOf: 9, realQuote: quoteLive ? "YES" : "NO", note: "G6 is scored privately by TALOS, so the full mark is 9 here and 10 there." } : { points: MISSING, outOf: 9, realQuote: "NO", note: "No ticket to score." };
  const missingFields = [["IV rank (PARTIAL)", iv.ivRankStatus === "PARTIAL"], ["IV rank", iv.ivRankStatus !== "PARTIAL"], ["earnings date", !eDate && !isEtf], ["option chain", !shaped], ["max pain", !base.options.maxPain], ["backtest", true], ["G6 open lines (private)", true]].filter((x) => x[1]).map((x) => x[0]);

  const pc = shaped ? (() => { const rows = chain.contracts.filter((c) => c.expiration === shaped.target), sum = (t, k) => rows.filter((c) => c.type === t).reduce((a, c) => a + (c[k] || 0), 0); const q = (k) => (sum("call", k) > 0 ? r2(sum("put", k) / sum("call", k)) : MISSING); return { expiration: shaped.target, putCallOpenInterest: q("openInterest"), putCallVolume: q("volume") }; })() : MISSING;
  T.log("Barchart", "free charts and opinion", false, "bot challenge on server reads, one-click links work in a browser");
  const mb = monthly?.bars || monthlyAlt, mPos = mb?.length > 12 ? r2(((price - Math.min(...mb.map((b) => b.l))) / (Math.max(...mb.map((b) => b.h)) - Math.min(...mb.map((b) => b.l)))) * 100, 0) : MISSING;

  return {
    ...base, schemaVersion: "sophia-desk-v3.0",
    meta: { ...base.meta, ...quoteStamp(cn, base.meta), pollIntervalSec: isUsMarketOpen() ? 30 : 120, source: daily ? "Yahoo Finance daily candles" : backupFrom ? backupFrom + " daily candles, free sources unavailable" : "Nasdaq daily candles, Yahoo unavailable", filledSessions: filled.slice(-10), isFund: isEtf, paperOnly: true, liveTrading: "LOCKED. Manual tap only." },
    quote: { ...base.quote, bid: info?.bid ?? MISSING, ask: info?.ask ?? MISSING, crossCheck: prices.map((p) => ({ source: p.source, price: p.price ?? MISSING })) },
    emas: { latest: tech.out.emas, series: tech.emaSeriesOut },
    lenses: {
      qualitative: {
        headlines: news.length ? news : MISSING, sector: sector || (isEtf ? fund.fund.category : MISSING), industry: fv?.industry || yn?.industry || MISSING, wind,
        macro, sentimentLane: "NOT YET LIVE",
        summary: symbol + (sector ? " (" + sector + ")" : isEtf ? " (fund)" : "") + " is " + (base.quote.changePct >= 0 ? "up " : "down ") + Math.abs(base.quote.changePct) + "% today. " + (news.length ? "Latest headline: " + news[0].title + " (" + news[0].publisher + ", " + news[0].date + ")." : "Headlines MISSING.") + " Winds are " + wind.verdict.toLowerCase() + ".",
      },
      quantitative: quant, fundamental: fund, technical: { ...tech.out, tape5y: { positionPct: mPos, basis: "monthly bars, 5 year low to high" } }, wick, candlestick: candle,
    },
    intermarket, flow: { putCall: pc, insiderTransactions: fv?.map?.["Insider Trans"] || MISSING, darkPool: MISSING },
    earnings: { ...base.earnings, date: eDate || MISSING, daysToEvent: eDate ? Math.round((Date.parse(eDate) - Date.parse(today)) / 86400000) : MISSING, sources: eds, conflict, epsForecast: na?.epsForecast ?? na?.epsRange?.consensus ?? MISSING, epsRange: na?.epsRange || MISSING, epsYearAgo: na?.epsYearAgo ?? MISSING, revenueForecastQuarter: MISSING, lastSurprises: na?.surprises?.length ? na.surprises : MISSING },
    location: loc || MISSING, strategyMatrix: matrix, sevenGates: gates,
    recommendation: { verdict, reason, bias, ticket: rec, supportingClauses: supporting, counterRisks, executionScore: score, cardMissingFields: missingFields, cardStatus: "PAPER ANALYSIS ONLY. TALOS must fill or flag: " + missingFields.join(", ") + "." },
    freeCharts: src.freeCharts(symbol, isEtf), sources: T.status,
  };
}

// The daily bar carries the session open time, so the quote time comes from the quote itself.
function quoteStamp(cn, meta) {
  const ms = Date.parse(String(cn?.asOf || "").replace(/([+-]\d{2})(\d{2})$/, "$1:$2"));
  if (!Number.isFinite(ms) || ms / 1000 <= meta.asOfEpoch) return {};
  return { asOfEpoch: Math.round(ms / 1000), asOfCT: formatCT(ms), quoteAgeSec: Math.max(0, Math.round((Date.now() - ms) / 1000)) };
}
