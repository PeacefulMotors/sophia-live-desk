/* eslint-disable @typescript-eslint/ban-ts-comment, @typescript-eslint/no-unused-expressions */
// @ts-nocheck -- TALOS v3 engine. Typed entry point: ./load.server.ts
// SOPHIA options strategy matrix, gates, wind layers, recommendation and plain-dollar exits.
// Dollar figures are totals for the stated position. Per-share quotes stay in fields named perShare.

import { MISSING, r2 } from "./lenses.mjs";
import { NYSE_HOLIDAYS, NYSE_EARLY_CLOSES } from "./engine.mjs";

const RATE = 0.04; // stated assumption used only for implied volatility and greeks
const DAY = 86400000;
const usd = (v) => (v < 0 ? "-$" : "$") + Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const mid = (c) => (c?.bid > 0 && c?.ask > 0 && c.ask >= c.bid ? (c.bid + c.ask) / 2 : null);

function cdf(x) {
  const t = 1 / (1 + 0.2316419 * Math.abs(x)), d = 0.3989422804014327 * Math.exp((-x * x) / 2);
  const p = d * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return x > 0 ? 1 - p : p;
}
// Theta is per share per calendar day, vega per share per volatility point.
export function bs(type, S, K, T, v) {
  const sq = v * Math.sqrt(T), d1 = (Math.log(S / K) + (RATE + (v * v) / 2) * T) / sq, d2 = d1 - sq, df = Math.exp(-RATE * T);
  const call = S * cdf(d1) - K * df * cdf(d2);
  const pdf = 0.3989422804014327 * Math.exp((-d1 * d1) / 2), decay = (-S * pdf * v) / (2 * Math.sqrt(T)), carry = RATE * K * df;
  return {
    price: type === "call" ? call : call - S + K * df,
    delta: type === "call" ? cdf(d1) : cdf(d1) - 1,
    gamma: pdf / (S * sq),
    theta: (type === "call" ? decay - carry * cdf(d2) : decay + carry * cdf(-d2)) / 365,
    vega: (S * pdf * Math.sqrt(T)) / 100,
  };
}
export function impliedVol(type, S, K, T, price) {
  if (!(price > 0) || !(T > 0)) return null;
  let lo = 0.01, hi = 5;
  if (price <= bs(type, S, K, T, lo).price + 1e-6 || price >= bs(type, S, K, T, hi).price) return null;
  for (let i = 0; i < 50; i++) { const m = (lo + hi) / 2; bs(type, S, K, T, m).price > price ? (hi = m) : (lo = m); }
  return (lo + hi) / 2;
}
// Expiration settles at 4 PM New York. 21:00 UTC is exact in winter and an hour late in summer, which is immaterial here.
const expMs = (d) => Date.parse(d + "T21:00:00Z");
export const dteOf = (d, now) => Math.max(0, Math.round((Date.parse(d + "T00:00:00Z") - Date.parse(nyDay(now) + "T00:00:00Z")) / DAY));
const nyDay = (ms) => new Date(ms).toLocaleDateString("en-CA", { timeZone: "America/New_York" });

// Shapes the raw chain for the engine: computes IV and greeks from quote mids, picks the working expiry, trims far strikes.
export function shapeChain(chain, spot, now) {
  if (!chain?.contracts?.length) return null;
  const today = nyDay(now);
  const exps = [...new Set(chain.contracts.map((c) => c.expiration))].filter((x) => x >= today).sort();
  const usable = (e) => chain.contracts.filter((c) => c.expiration === e && Math.abs(c.strike / spot - 1) < 0.15 && mid(c)).length;
  const liquid = exps.map((e) => ({ e, d: dteOf(e, now), n: usable(e) })).filter((x) => x.d >= 14 && x.n >= 4);
  if (!liquid.length) return null;
  const most = Math.max(...liquid.map((x) => x.n));
  // Aim for about 30 days, and avoid thin weeklies when a deeper expiry is close by.
  const target = liquid.map((x) => ({ ...x, s: Math.abs(x.d - 30) + (x.n < most * 0.5 ? 12 : 0) })).sort((a, b) => a.s - b.s)[0].e;
  const keep = [target, ...exps.filter((e) => e !== target).sort((a, b) => Math.abs(dteOf(a, now) - 25) - Math.abs(dteOf(b, now) - 25)).slice(0, 4).sort()];
  const contracts = [];
  for (const c of chain.contracts) {
    if (!keep.includes(c.expiration) || Math.abs(c.strike / spot - 1) > 0.25 || (!(c.bid > 0) && !(c.ask > 0))) continue;
    const T = Math.max(0, (expMs(c.expiration) - now) / (365 * DAY)), m = mid(c), iv = m ? impliedVol(c.type, spot, c.strike, T, m) : null;
    const g = iv ? bs(c.type, spot, c.strike, T, iv) : null;
    contracts.push({ ...c, mark: m == null ? null : r2(m, 3), iv: r2(iv, 4), delta: g ? r2(g.delta, 3) : null, gamma: g ? r2(g.gamma, 5) : null, theta: g ? r2(g.theta, 4) : null, vega: g ? r2(g.vega, 4) : null });
  }
  return { expirations: keep, contracts, target };
}

export function expectedMove(shaped, spot, atmIvPct, now) {
  if (!shaped || atmIvPct == null) return null;
  const rows = shaped.contracts.filter((c) => c.expiration === shaped.target && c.mark);
  const ks = [...new Set(rows.map((c) => c.strike))].filter((k) => rows.filter((c) => c.strike === k).length === 2).sort((a, b) => Math.abs(a - spot) - Math.abs(b - spot));
  const d = dteOf(shaped.target, now), one = spot * (atmIvPct / 100) * Math.sqrt(d / 365);
  const strad = ks.length ? rows.filter((c) => c.strike === ks[0]).reduce((s, c) => s + c.mark, 0) : null;
  return { expiration: shaped.target, dte: d, oneSigmaDollars: r2(one), oneSigmaPct: r2((one / spot) * 100), low: r2(spot - one), high: r2(spot + one), atmStraddlePerShare: r2(strad) ?? MISSING, method: "spot x ATM IV x square root of days / 365" };
}

const isSession = (d) => { const w = new Date(d + "T12:00:00Z").getUTCDay(); return w > 0 && w < 6 && !NYSE_HOLIDAYS.has(d); };
const shift = (d, n) => new Date(Date.parse(d + "T12:00:00Z") + n * DAY).toISOString().slice(0, 10);
function sessionBack(d) { while (!isSession(d)) d = shift(d, -1); return d; }
export function addSessions(d, n) { while (n > 0) { d = shift(d, 1); if (isSession(d)) n--; } return d; }
function stamp(d) {
  const t = NYSE_EARLY_CLOSES.has(d) ? "11:45 AM CT (early close)" : "2:45 PM CT";
  return { date: d, timeCT: t, label: new Date(d + "T12:00:00Z").toLocaleDateString("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric", year: "numeric" }) + " " + t };
}
function exitBy(exp, earnings, now) {
  const today = nyDay(now);
  let d = sessionBack(shift(exp, -7)), why = "7 days before expiration, to avoid the fastest time decay";
  if (earnings && earnings > today && earnings <= d) { d = sessionBack(shift(earnings, -1)); why = "the session before earnings"; }
  if (d <= today) { d = addSessions(today, 1); why = "next session, because the planned exit date is already here"; }
  return { ...stamp(d), why };
}

const FIT_LO = 10, FIT_HI = 30;
const EXPLAIN = {
  long_call: "You buy the right to buy 100 shares at the strike; nothing is sold, so no shares are needed and the most you can lose is what you paid.",
  long_put: "You buy the right to sell 100 shares at the strike; nothing is sold short, so no shares are needed and the most you can lose is what you paid.",
  bull_call_debit: "The lower-strike call you bought lets you buy shares cheaper than the higher-strike call you sold can force you to deliver them, so the bought leg covers the sold leg and no shares are needed.",
  bear_put_debit: "The higher-strike put you bought lets you sell shares for more than the lower-strike put you sold can force you to pay, so the bought leg covers the sold leg and no shares are needed.",
  bull_put_credit: "You collect cash for the higher-strike put you sold, and the lower-strike put you bought caps the damage, so max loss is the strike gap minus the credit and no shares are needed.",
  bear_call_credit: "You collect cash for the lower-strike call you sold, and the higher-strike call you bought caps the damage, so max loss is the strike gap minus the credit and no shares are needed.",
  covered_call: "Your own 100 shares cover the call you sold; without 100 shares this would be a naked call, so it is off limits until you own the full block.",
  cash_secured_put: "Cash equal to 100 shares at the strike covers the put you sold; without that full collateral it is not allowed.",
  fractional_shares: "You buy a small slice of the stock itself, so there is no expiration, no contract and no sold leg to cover.",
};
const META = {
  long_call: ["Long Call", "BULLISH", "Direction only"], long_put: ["Long Put", "BEARISH", "Direction only"],
  bull_call_debit: ["Bull Call Debit Spread", "BULLISH", "D"], bear_put_debit: ["Bear Put Debit Spread", "BEARISH", "D"],
  bull_put_credit: ["Bull Put Credit Spread", "BULLISH", "C"], bear_call_credit: ["Bear Call Credit Spread", "BEARISH", "C"],
  covered_call: ["Covered Call", "NEUTRAL TO BULLISH", "A"], cash_secured_put: ["Cash-Secured Put", "NEUTRAL TO BULLISH", "B"],
  fractional_shares: ["Fractional Shares", "BULLISH", "E or F"],
};
const head = (id) => ({ id, name: META[id][0], bias: META[id][1], playbook: META[id][2], explain: EXPLAIN[id] });
const leg = (action, c) => ({ action, type: c.type.toUpperCase(), strike: c.strike, expiration: c.expiration, bid: c.bid, ask: c.ask, mid: r2(mid(c), 3), delta: c.delta, ivPct: c.iv == null ? null : r2(c.iv * 100, 1), volume: c.volume, openInterest: c.openInterest });

function finish(id, p) {
  const risk = p.riskForFit, fit = risk >= FIT_LO && risk <= FIT_HI;
  return {
    ...head(id), status: "AVAILABLE", ...p, riskForFit: undefined,
    riskReward: p.stopLoss > 0 ? r2(p.targetProfit / p.stopLoss) : MISSING,
    liveFit: fit ? "YES" : "NO", liveFitReason: fit ? usd(risk) + " at risk fits the $10 to $30 band" + (p.entryKind === "COST" && p.fillNowDollars > FIT_HI ? " at the midpoint only. Filling now costs " + usd(p.fillNowDollars) : "") : usd(risk) + " at risk is " + (risk > FIT_HI ? "above $30" : "below the $10 floor"),
  };
}

export function strategyMatrix({ shaped, spot, em, earnings, now, plan, stockQuote, chainNote }) {
  const out = [];
  const miss = (id, reason) => out.push({ ...head(id), status: MISSING, reason, liveFit: MISSING });
  const optionIds = Object.keys(META).filter((k) => k !== "fractional_shares");
  if (!shaped) optionIds.forEach((id) => miss(id, chainNote));
  else {
    const exp = shaped.target, ex = exitBy(exp, earnings, now), dte = dteOf(exp, now);
    const side = (t) => shaped.contracts.filter((c) => c.expiration === exp && c.type === t && mid(c) && c.delta != null).sort((a, b) => a.strike - b.strike);
    const calls = side("call"), puts = side("put");
    const common = { expiration: exp, dte, exitBy: ex, contracts: 1 };
    const quality = (legs, net) => { const w = legs.reduce((s, c) => s + (c.ask - c.bid), 0); return w > Math.max(0.1, net * 0.35) ? "WIDE: fills may be " + usd(w * 100) + " worse than the midpoint" : "OK"; };
    const nearDelta = (rows, d) => rows.reduce((b, c) => (!b || Math.abs(Math.abs(c.delta) - d) < Math.abs(Math.abs(b.delta) - d) ? c : b), null);
    const beyond = (px, dir) => (em ? (dir > 0 ? px > em.high : px < em.low) : false);
    const disagree = (px, dir) => (beyond(px, dir) ? "MARKET DISAGREES: $" + px.toFixed(2) + " sits outside the expected move" : "inside the expected move");

    for (const [id, rows, dir] of [["long_call", calls, 1], ["long_put", puts, -1]]) {
      const c = nearDelta(rows.filter((x) => (dir > 0 ? x.strike >= spot : x.strike <= spot)), 0.4);
      if (!c || Math.abs(c.delta) < 0.2) { miss(id, "No contract with a two-sided quote near a 0.40 delta"); continue; }
      const d = r2(Math.ceil(mid(c) * 100 - 1e-6) / 100), cost = r2(d * 100), be = c.strike + dir * d;
      out.push(finish(id, { ...common, legs: [leg("BUY", c)], entryKind: "COST", entryPerShare: d, entryDollars: cost, fillNowDollars: r2(c.ask * 100), capitalRequired: cost,
        maxLoss: cost, maxGain: dir > 0 ? "UNLIMITED" : r2((c.strike - d) * 100), breakeven: r2(be), breakevenCheck: disagree(be, dir),
        targetProfit: cost, targetValue: r2(cost * 2), targetPerShare: r2(d * 2), stopLoss: r2(cost / 2), stopValue: r2(cost / 2), stopPerShare: r2(d / 2),
        exitRule: "Take profit when the position doubles, cut it when half the cost is gone.", quoteQuality: quality([c], d), riskForFit: cost }));
    }

    for (const [id, rows, dir] of [["bull_call_debit", calls, 1], ["bear_put_debit", puts, -1]]) {
      const cand = [];
      for (const L of rows) {
        const dl = Math.abs(L.delta);
        if (dl < 0.3 || dl > 0.6) continue;
        for (const S of rows) {
          const w = dir * (S.strike - L.strike);
          if (w <= 0 || w > Math.max(1, spot * 0.08)) continue;
          const d = Math.ceil((mid(L) - mid(S)) * 100 - 1e-6) / 100;
          if (d < 0.05 || d > w * 0.6) continue;
          const slip = (L.ask - L.bid + S.ask - S.bid) / d;
          const natural = (L.ask - S.bid) * 100, fit = d * 100 >= FIT_LO && d * 100 <= FIT_HI ? (natural <= FIT_HI ? 2 : 1) : 0;
          cand.push({ L, S, w, d, fit, s: dl - Math.min(slip, 2) * 0.25 - (beyond(S.strike, dir) ? 0.2 : 0) });
        }
      }
      if (!cand.length) { miss(id, "No pair of strikes with two-sided quotes and a sensible debit"); continue; }
      const fits = cand.filter((x) => x.fit);
      const x = fits.length ? fits.sort((a, b) => b.fit - a.fit || b.s - a.s)[0] : cand.filter((k) => Math.abs(k.L.delta) >= 0.35).concat(cand).sort((a, b) => a.d - b.d || b.s - a.s)[0];
      const cost = r2(x.d * 100), gain = r2((x.w - x.d) * 100), tp = r2(gain * 0.5), be = x.L.strike + dir * x.d;
      out.push(finish(id, { ...common, legs: [leg("BUY", x.L), leg("SELL", x.S)], entryKind: "COST", entryPerShare: x.d, entryDollars: cost, fillNowDollars: r2((x.L.ask - x.S.bid) * 100), capitalRequired: cost,
        maxLoss: cost, maxGain: gain, breakeven: r2(be), breakevenCheck: disagree(be, dir), targetCheck: disagree(x.S.strike, dir),
        targetProfit: tp, targetValue: r2(cost + tp), targetPerShare: r2(x.d + tp / 100), stopLoss: r2(cost / 2), stopValue: r2(cost / 2), stopPerShare: r2(x.d / 2, 3),
        exitRule: "Take profit at half of the maximum gain, cut it when half the cost is gone.", quoteQuality: quality([x.L, x.S], x.d), riskForFit: cost }));
    }

    for (const [id, rows, dir] of [["bull_put_credit", puts, -1], ["bear_call_credit", calls, 1]]) {
      const cand = [];
      for (const S of rows) {
        const ds = Math.abs(S.delta);
        if (ds < 0.18 || ds > 0.38) continue;
        for (const L of rows) {
          const w = dir * (L.strike - S.strike);
          if (w <= 0 || w > Math.max(1, spot * 0.05)) continue;
          const cr = Math.floor((mid(S) - mid(L)) * 100 + 1e-6) / 100;
          if (cr < 0.05 || cr < w * 0.12 || cr >= w) continue;
          cand.push({ S, L, w, cr, loss: w - cr, wide: S.bid - L.ask < cr * 0.65 ? 1 : 0 });
        }
      }
      if (!cand.length) { miss(id, "No pair of strikes pays at least 12% of the strike gap on two-sided quotes"); continue; }
      const x = cand.sort((a, b) => a.wide - b.wide || a.loss - b.loss || Math.abs(Math.abs(a.S.delta) - 0.28) - Math.abs(Math.abs(b.S.delta) - 0.28))[0];
      const credit = r2(x.cr * 100), ml = r2(x.loss * 100), sl = r2(Math.min(credit, ml)), be = x.S.strike + dir * x.cr;
      out.push(finish(id, { ...common, legs: [leg("SELL", x.S), leg("BUY", x.L)], entryKind: "CREDIT", entryPerShare: x.cr, entryDollars: credit, fillNowDollars: r2((x.S.bid - x.L.ask) * 100), capitalRequired: ml,
        maxLoss: ml, maxGain: credit, breakeven: r2(be), breakevenCheck: beyond(be, dir) ? "outside the expected move, which favors the seller" : "inside the expected move, so the market can reach it",
        targetProfit: r2(credit / 2), targetValue: r2(credit / 2), targetPerShare: r2(x.cr / 2, 3), stopLoss: sl, stopValue: r2(credit + sl), stopPerShare: r2(x.cr + sl / 100),
        exitRule: "Buy it back when half the credit is earned, or when the loss equals the credit collected.", quoteQuality: quality([x.S, x.L], x.cr), riskForFit: ml }));
    }

    const cc = nearDelta(calls.filter((c) => c.strike > spot), 0.3);
    if (!cc) miss("covered_call", "No out-of-the-money call with a two-sided quote");
    else {
      const pr = r2(Math.floor(mid(cc) * 100 + 1e-6) / 100), prem = r2(pr * 100), basis = r2(spot * 100 - prem), inv = plan.supportStop;
      const sl = r2(Math.max(0.01, (spot - inv) * 100 - prem));
      out.push(finish("covered_call", { ...common, legs: [{ action: "OWN", type: "SHARES", quantity: 100, price: r2(spot) }, leg("SELL", cc)], entryKind: "CREDIT", entryPerShare: pr, entryDollars: prem, fillNowDollars: r2(cc.bid * 100), capitalRequired: r2(spot * 100),
        requirement: "REQUIRES 100 SHARES: about " + usd(spot * 100) + " of stock at the current price", maxLoss: basis, maxGain: r2((cc.strike - spot) * 100 + prem), breakeven: r2(spot - pr),
        targetProfit: r2(prem / 2), targetValue: r2(prem / 2), targetPerShare: r2(pr / 2, 3), stopLoss: sl, stopValue: MISSING,
        exitRule: "Buy the call back when half the premium is earned. Exit shares and call if the stock closes at or below $" + inv.toFixed(2) + ". That stop loss is estimated with the call worth zero.", quoteQuality: quality([cc], pr), riskForFit: basis }));
    }
    const cp = nearDelta(puts.filter((c) => c.strike < spot), 0.3);
    if (!cp) miss("cash_secured_put", "No out-of-the-money put with a two-sided quote");
    else {
      const pr = r2(Math.floor(mid(cp) * 100 + 1e-6) / 100), prem = r2(pr * 100), ml = r2(cp.strike * 100 - prem);
      out.push(finish("cash_secured_put", { ...common, legs: [leg("SELL", cp)], entryKind: "CREDIT", entryPerShare: pr, entryDollars: prem, fillNowDollars: r2(cp.bid * 100), capitalRequired: r2(cp.strike * 100),
        requirement: "REQUIRES FULL COLLATERAL: " + usd(cp.strike * 100) + " in cash set aside", maxLoss: ml, maxGain: prem, breakeven: r2(cp.strike - pr),
        targetProfit: r2(prem / 2), targetValue: r2(prem / 2), targetPerShare: r2(pr / 2, 3), stopLoss: prem, stopValue: r2(prem * 2), stopPerShare: r2(pr * 2),
        exitRule: "Buy it back when half the premium is earned, or when the loss equals the premium collected.", quoteQuality: quality([cp], pr), riskForFit: ml }));
    }
  }

  // Fractional share fallback, always a fixed $15 position with a bullish plan.
  const b = plan.bull, px = Math.min(stockQuote.ask || spot, b.entryLimit), pos = 15;
  const tp = r2(pos * (b.target / px - 1)), sl = r2(pos * (1 - b.stop / px));
  let xd = addSessions(nyDay(now), 5), why = "5 trading sessions";
  if (earnings && earnings > nyDay(now) && earnings <= xd) { xd = sessionBack(shift(earnings, -1)); why = "the session before earnings"; }
  if (xd <= nyDay(now)) xd = addSessions(nyDay(now), 1);
  out.push({ ...finish("fractional_shares", { expiration: "NONE", dte: null, exitBy: { ...stamp(xd), why }, legs: [{ action: "BUY", type: "SHARES", quantity: r2(pos / px, 6), price: r2(px) }], entryKind: "COST", entryPerShare: r2(px), entryDollars: pos, fillNowDollars: pos, capitalRequired: pos,
    maxLoss: pos, maxGain: "UNLIMITED", breakeven: r2(px), targetProfit: tp, targetValue: r2(pos + tp), targetPerShare: b.target, stopLoss: sl, stopValue: r2(pos - sl), stopPerShare: b.stop,
    exitRule: "Sell at the target price, or if the stock closes at or below the stop price.", quoteQuality: stockQuote.ask ? "OK" : "Ask MISSING, last price used", riskForFit: pos }), liveFitReason: "$15.00 position fits the $10 to $30 band" });
  return out;
}

// Verified dates carried over from the TALOS execution score file. Extend this list as agencies publish dates.
const MACRO = [
  { title: "Nonfarm payrolls", at: "2027-01-08T13:30:00Z" }, { title: "CPI", at: "2027-01-13T13:30:00Z" }, { title: "FOMC decision", at: "2027-01-27T19:00:00Z" },
];
const MACRO_THROUGH = "2027-01-27";

export function macroEvents(cal, now) {
  const hard = /\bCPI\b|Non-?Farm|FOMC|Federal Funds Rate/i;
  const list = [...MACRO.map((m) => ({ ...m, impact: "High", hard: true, source: "TALOS verified calendar" })), ...(cal || []).filter((m) => m.impact !== "Holiday").map((m) => ({ ...m, hard: hard.test(m.title) && !/Minutes|Member|Speaks/i.test(m.title), source: "ForexFactory" }))]
    .map((m) => ({ ...m, hoursAway: r2((Date.parse(m.at) - now) / 3600000, 1), atCT: new Date(m.at).toLocaleString("en-US", { timeZone: "America/Chicago", weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) + " CT" }))
    .filter((m) => m.hoursAway > 0).sort((a, b) => a.hoursAway - b.hoursAway);
  return { events: list.slice(0, 12), calendarStatus: nyDay(now) > MACRO_THROUGH ? "MISSING: verified CPI, payroll and FOMC dates end " + MACRO_THROUGH : "OK through " + MACRO_THROUGH, weekStatus: cal ? "OK" : MISSING };
}

const EXEMPT = new Set(["SPY", "QQQ", "IWM", "DIA", "VIX"]);
export function sevenGates({ symbol, spy, macro, earnings, rec, prices, barCount, now, isFund }) {
  const g = [];
  const add = (id, name, status, actualValue, threshold, detail) => g.push({ id, name, status, actualValue, threshold, detail });
  if (!spy) add(1, "Market Regime", "FLAG", "SPY MISSING", "SPY at or above $750 on volume", "Paper mode treats this as a regime flag.");
  else add(1, "Market Regime", spy.price >= 750 && spy.volOk ? "PASS" : "FLAG", "SPY " + usd(spy.price) + " (" + spy.asOf + "), last full session volume " + spy.volRatio + "x its 20 day average", "SPY at or above $750 on volume. Paper mode: FLAG, not a block", spy.price >= 750 ? "Bull regime level is met." : "Under $750: favor bear put spreads, relative strength breakouts and tight-stop bounces.");
  const exp = rec?.expiration && rec.expiration !== "NONE" ? expMs(rec.expiration) : null;
  const hardHit = macro.events.filter((m) => m.hard && (m.hoursAway <= 24 || (exp && m.hoursAway <= 72 && Date.parse(m.at) <= exp)));
  const eh = earnings ? (Date.parse(earnings + "T21:00:00Z") - now) / 3600000 : null, eHit = eh != null && eh > -8 && (eh <= 24 || (exp && eh <= 72));
  const claims = macro.events.find((m) => /Unemployment Claims|Jobless/i.test(m.title) && m.hoursAway <= 24);
  const soft = macro.events.find((m) => !m.hard && m.impact === "High" && m.hoursAway <= 24);
  const inExp = exp ? macro.events.filter((m) => m.hard && Date.parse(m.at) <= exp).map((m) => m.title + " " + m.atCT) : [];
  const dates = "FOMC, CPI, payrolls or own earnings within 24 hours, or 72 hours when an option expiry spans it. Weekly claims only FLAG";
  if (hardHit.length || eHit) add(2, "Event Circuit", "FAIL", hardHit.map((m) => m.title + " in " + m.hoursAway + "h").concat(eHit ? ["earnings " + earnings] : []).join(", "), dates, "Hard event inside the block window.");
  else if (macro.calendarStatus.startsWith(MISSING)) add(2, "Event Circuit", "FLAG", macro.calendarStatus, dates, "Check the calendar by hand.");
  else add(2, "Event Circuit", claims || soft || (!earnings && !isFund) || macro.weekStatus === MISSING ? "FLAG" : "PASS", claims ? claims.title + " " + claims.atCT : soft ? soft.title + " " + soft.atCT : macro.weekStatus === MISSING ? "Weekly calendar MISSING" : !earnings ? isFund ? "Fund, no earnings date" : "Earnings date MISSING" : "Earnings " + earnings, dates, inExp.length ? "Inside the option expiry: " + inExp.join("; ") : "No hard event inside the trade window.");
  const sum = [...symbol].reduce((s, ch) => s + ch.charCodeAt(0), 0);
  add(3, "Ticker ASCII Mod 4", EXEMPT.has(symbol) || sum % 4 === 0 ? "PASS" : "FLAG", EXEMPT.has(symbol) ? "Exempt symbol" : sum + " mod 4 = " + (sum % 4), "Remainder 0. Paper mode: FLAG only", "House rule, not market evidence.");
  add(4, "Defined Risk (HARD)", rec ? "PASS" : "FLAG", rec ? rec.name + ", max loss " + usd(rec.maxLoss) : "No ticket selected", "Maximum loss known before entry", "Naked short options are never offered.");
  const debit = rec?.capitalRequired;
  add(5, "Position Cost", !rec ? "FLAG" : debit <= 30 ? "PASS" : debit <= 100 ? "FLAG" : "FAIL", rec ? usd(debit) : "No ticket selected", "Live-fit $10 to $30. Paper only up to $100", rec && debit > 30 ? "PAPER ONLY size." : "");
  add(6, "Open Option Lines (cap 30)", "FLAG", "PRIVATE: not shown here", "Hard fail only above 30 open lines", "TALOS checks the live count privately before any card.");
  const ps = prices.filter((p) => p.price > 0), lo = Math.min(...ps.map((p) => p.price)), hi = Math.max(...ps.map((p) => p.price));
  const gap = ps.length ? ((hi - lo) / lo) * 100 : null, ok = ps.length >= 2 && gap <= 0.5 && barCount >= 200;
  add(7, "Data Sufficiency (HARD)", ok ? "PASS" : "FAIL", ps.map((p) => p.source + " " + usd(p.price)).join(", ") + (gap != null ? ", spread " + r2(gap) + "%" : "") + ", " + barCount + " daily bars", "2 or more sources within 0.5% and 200 or more daily bars", ok ? "" : "Not enough agreeing data to build a card.");
  const n = (s) => g.filter((x) => x.status === s), f = n("FAIL");
  return { authorityNote: "SOPHIA computes the gates. TALOS remains the risk authority.", ruleVersion: "Dec 23 2026 paper rules", overallStatus: f.length ? "FAIL" : n("FLAG").length ? "FLAG" : "PASS", failedCount: f.length, cautionCount: n("FLAG").length, passCount: n("PASS").length, gates: g,
    bannerText: f.length ? "NO TRADE: " + f.map((x) => "G" + x.id + " " + x.name + " FAILED").join(", ") : "No gate failed. " + n("FLAG").length + " flagged. Paper only." };
}
