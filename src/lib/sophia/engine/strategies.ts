// Trade builder: every defined-risk strategy, priced at realistic fills with fees,
// sized to the account's risk budget, scored by model edge. Pure functions.
//
// Edge source: probability of profit uses the stock's REALIZED volatility plus a modest
// trend drift, while prices come from the market (implied). Buying when options are cheap
// vs realized vol, or selling when rich, is where positive edge comes from.

import type { Leg } from "./execution.ts";
import type { Rails, Structure, TradeCard } from "./gates.ts";

export type OptionQuote = { strike: number; bid: number; ask: number; oi?: number; iv?: number };
export type Chain = { expiry: string; dte: number; calls: OptionQuote[]; puts: OptionQuote[]; modeled?: boolean };

export type Signal = {
  symbol: string;
  price: number;
  direction: "bullish" | "bearish";
  /** annualized realized vol, e.g. 0.25 */
  rv: number;
  /** annualized drift used for POP, small, signed */
  drift: number;
  atr: number;
  /** 20-day move in sigma units (signed) */
  strength?: number;
  sources?: { source: string; price: number }[];
};

export type Candidate = {
  strategy: "long_call" | "long_put" | "bull_call_debit" | "bear_put_debit" | "bull_put_credit" | "bear_call_credit" | "shares";
  structure: Structure;
  legs: Leg[];
  qty: number;
  /** per-unit net: debit >0, credit <0 */
  net: number;
  limit: number;
  maxLossPerUnit: number;
  maxGainPerUnit: number;
  breakeven: number;
  pop: number;
  edge: number;
  evDollars: number;
  target: number;
  stop: number;
  expiry?: string;
  legSpreadPct?: number;
  minOpenInterest?: number;
  modeled: boolean;
  why: string;
};

export const FEE_PER_CONTRACT = 0.65;
const SLIP = 0.25;

export function normCdf(x: number) {
  // Abramowitz-Stegun 7.1.26
  const t = 1 / (1 + 0.3275911 * Math.abs(x) / Math.SQRT2);
  const y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-(x * x) / 2);
  return x >= 0 ? (1 + y) / 2 : (1 - y) / 2;
}

/** P(S_T > k) under lognormal with drift mu and vol sigma over t years. */
export function probAbove(s: number, k: number, mu: number, sigma: number, t: number) {
  if (k <= 0) return 1;
  if (t <= 0 || sigma <= 0) return s > k ? 1 : 0;
  const d = (Math.log(s / k) + (mu - 0.5 * sigma * sigma) * t) / (sigma * Math.sqrt(t));
  return normCdf(d);
}

/** Black-Scholes price, used only to model a chain when no live chain is available. */
export function bs(type: "call" | "put", s: number, k: number, sigma: number, t: number, r = 0.04) {
  const st = sigma * Math.sqrt(t);
  const d1 = (Math.log(s / k) + (r + 0.5 * sigma * sigma) * t) / st;
  const d2 = d1 - st;
  return type === "call" ? s * normCdf(d1) - k * Math.exp(-r * t) * normCdf(d2) : k * Math.exp(-r * t) * normCdf(-d2) - s * normCdf(-d1);
}

export function modeledChain(price: number, iv: number, dte: number, expiry: string): Chain {
  const t = dte / 365;
  const step = price < 25 ? 0.5 : price < 100 ? 1 : price < 250 ? 2.5 : 5;
  const base = Math.round(price / step) * step;
  const strikes = Array.from({ length: 21 }, (_, i) => +(base + (i - 10) * step).toFixed(2)).filter((k) => k > 0);
  const q = (type: "call" | "put") =>
    strikes.map((k) => {
      const mid = Math.max(0.01, bs(type, price, k, iv, t));
      const half = Math.max(0.01, mid * 0.04);
      return { strike: k, bid: +(mid - half).toFixed(2), ask: +(mid + half).toFixed(2), iv };
    });
  return { expiry, dte, calls: q("call"), puts: q("put"), modeled: true };
}

const fill = (bid: number, ask: number, side: "BUY" | "SELL") => {
  const mid = (bid + ask) / 2;
  const px = side === "BUY" ? mid + (ask - mid) * SLIP : mid - (mid - bid) * SLIP;
  return side === "BUY" ? Math.ceil(px * 100 - 1e-9) / 100 : Math.floor(px * 100 + 1e-9) / 100;
};
const spr = (o: OptionQuote) => (o.ask - o.bid) / Math.max(0.01, (o.ask + o.bid) / 2);
const nearest = (arr: OptionQuote[], k: number) => arr.reduce((a, b) => (Math.abs(b.strike - k) < Math.abs(a.strike - k) ? b : a));

function leg(o: OptionQuote, type: "C" | "P", side: "BUY" | "SELL", sym: string, exp: string): Leg {
  return { instrument: `${sym} ${exp} ${o.strike}${type}`, side, ratio: 1, bid: o.bid, ask: o.ask, multiplier: 100 };
}

type Model = { s: number; mu: number; sigma: number; t: number };

/** E[payoff] and P(payoff>0) at expiry under lognormal(mu, sigma), 401-point quadrature. */
export function integrate(payoff: (st: number) => number, m: Model) {
  const n = 401;
  let ev = 0;
  let win = 0;
  let wsum = 0;
  const vt = m.sigma * Math.sqrt(m.t);
  for (let i = 0; i < n; i++) {
    const z = -6 + (12 * i) / (n - 1);
    const w = Math.exp(-0.5 * z * z);
    const st = m.s * Math.exp((m.mu - 0.5 * m.sigma * m.sigma) * m.t + vt * z);
    const p = payoff(st);
    ev += w * p;
    if (p > 0) win += w;
    wsum += w;
  }
  return { ev: ev / wsum, pop: win / wsum };
}

function finish(
  c: Omit<Candidate, "qty" | "edge" | "evDollars" | "limit"> & { payoff?: (st: number) => number },
  rails: Rails,
  model?: Model,
): Candidate | { rejected: string } {
  if (!(c.maxLossPerUnit > 0)) return { rejected: `${c.strategy}: bad pricing` };
  const { payoff, ...rest } = c;
  if (payoff && model) {
    const r = integrate(payoff, model);
    rest.pop = r.pop;
    (rest as Candidate & { _ev?: number })._ev = r.ev;
  }
  c = rest;
  const byRisk = Math.floor(rails.maxRisk / c.maxLossPerUnit);
  const capitalPerUnit = c.structure === "credit_spread" ? c.maxLossPerUnit : Math.abs(c.net) * (c.structure === "shares" ? 1 : 100);
  const byCap = Math.floor(rails.maxNotional / Math.max(0.01, capitalPerUnit));
  const qty = Math.min(byRisk, byCap, c.structure === "shares" ? 10_000 : 50);
  if (qty < 1)
    return {
      rejected:
        byRisk < 1
          ? `${c.strategy}: one unit risks $${c.maxLossPerUnit.toFixed(2)}, risk budget is $${rails.maxRisk.toFixed(2)}`
          : `${c.strategy}: one unit needs $${capitalPerUnit.toFixed(2)} capital, per-trade cap is $${rails.maxNotional.toFixed(2)}`,
    };
  const ev = (c as Candidate & { _ev?: number })._ev;
  delete (c as Candidate & { _ev?: number })._ev;
  const gain = Number.isFinite(c.maxGainPerUnit) ? c.maxGainPerUnit : c.maxLossPerUnit * 3;
  const edge = ev != null ? ev / c.maxLossPerUnit : (c.pop * gain - (1 - c.pop) * c.maxLossPerUnit) / c.maxLossPerUnit;
  return { ...c, qty, limit: Math.abs(c.net), edge: Math.round(edge * 1000) / 1000, evDollars: Math.round(edge * c.maxLossPerUnit * qty * 100) / 100 };
}

/** Build every strategy that fits the signal; returns ranked candidates and why others were rejected. */
export function buildCandidates(sig: Signal, chain: Chain, rails: Rails) {
  const { price: s, symbol: sym, rv, drift } = sig;
  const t = Math.max(chain.dte, 1) / 365;
  const exp = chain.expiry;
  const bull = sig.direction === "bullish";
  const pA = (k: number) => probAbove(s, k, drift, rv, t);
  const em = s * rv * Math.sqrt(t); // 1-sigma expected move
  const width = Math.max(chain.calls[1]?.strike - chain.calls[0]?.strike || 1, em * 0.5);
  const out: Candidate[] = [];
  const rejected: string[] = [];
  const push = (r: Candidate | { rejected: string }) => ("rejected" in r ? rejected.push(r.rejected) : out.push(r));
  const two = 2 * FEE_PER_CONTRACT;
  const model: Model = { s, mu: drift, sigma: rv, t };
  const C = (k: number) => (x: number) => Math.max(0, x - k);
  const P = (k: number) => (x: number) => Math.max(0, k - x);

  if (bull) {
    const atm = nearest(chain.calls, s);
    const buy = fill(atm.bid, atm.ask, "BUY");
    push(finish({
      strategy: "long_call", structure: "long_call", legs: [leg(atm, "C", "BUY", sym, exp)], net: buy,
      maxLossPerUnit: buy * 100 + FEE_PER_CONTRACT, maxGainPerUnit: Infinity, breakeven: atm.strike + buy,
      pop: pA(atm.strike + buy), target: +(buy * 2).toFixed(2), stop: +(buy * 0.5).toFixed(2), expiry: exp,
      legSpreadPct: spr(atm), minOpenInterest: atm.oi, modeled: !!chain.modeled, why: "Unlimited upside, risk = premium",
      payoff: (x) => (C(atm.strike)(x) - buy) * 100 - FEE_PER_CONTRACT,
    }, rails, model));

    const hi = nearest(chain.calls, atm.strike + width);
    if (hi.strike > atm.strike) {
      const d = Math.round((fill(atm.bid, atm.ask, "BUY") - fill(hi.bid, hi.ask, "SELL")) * 100) / 100;
      const w = hi.strike - atm.strike;
      push(finish({
        strategy: "bull_call_debit", structure: "debit_spread", legs: [leg(atm, "C", "BUY", sym, exp), leg(hi, "C", "SELL", sym, exp)], net: d,
        maxLossPerUnit: d * 100 + two, maxGainPerUnit: (w - d) * 100 - two, breakeven: atm.strike + d,
        pop: pA(atm.strike + d), target: +(d + (w - d) * 0.6).toFixed(2), stop: +(d * 0.5).toFixed(2), expiry: exp,
        legSpreadPct: Math.max(spr(atm), spr(hi)), minOpenInterest: Math.min(atm.oi ?? Infinity, hi.oi ?? Infinity) === Infinity ? undefined : Math.min(atm.oi ?? Infinity, hi.oi ?? Infinity),
        modeled: !!chain.modeled, why: "Cheaper than a long call, capped upside",
        payoff: (x) => (C(atm.strike)(x) - C(hi.strike)(x) - d) * 100 - two,
      }, rails, model));
    }

    const sp = nearest(chain.puts, s - em * 0.5);
    const lp = nearest(chain.puts, sp.strike - width);
    if (lp.strike < sp.strike) {
      const cr = Math.round((fill(sp.bid, sp.ask, "SELL") - fill(lp.bid, lp.ask, "BUY")) * 100) / 100;
      const w = sp.strike - lp.strike;
      if (cr > 0) push(finish({
        strategy: "bull_put_credit", structure: "credit_spread", legs: [leg(sp, "P", "SELL", sym, exp), leg(lp, "P", "BUY", sym, exp)], net: -cr,
        maxLossPerUnit: (w - cr) * 100 + two, maxGainPerUnit: cr * 100 - two, breakeven: sp.strike - cr,
        pop: pA(sp.strike - cr), target: +(cr * 0.5).toFixed(2), stop: +(cr * 2).toFixed(2), expiry: exp,
        legSpreadPct: Math.max(spr(sp), spr(lp)), minOpenInterest: Math.min(sp.oi ?? Infinity, lp.oi ?? Infinity) === Infinity ? undefined : Math.min(sp.oi ?? Infinity, lp.oi ?? Infinity),
        modeled: !!chain.modeled, why: "Collect premium; wins if stock stays above the short strike",
        payoff: (x) => (cr - P(sp.strike)(x) + P(lp.strike)(x)) * 100 - two,
      }, rails, model));
    }
  } else {
    const atm = nearest(chain.puts, s);
    const buy = fill(atm.bid, atm.ask, "BUY");
    push(finish({
      strategy: "long_put", structure: "long_put", legs: [leg(atm, "P", "BUY", sym, exp)], net: buy,
      maxLossPerUnit: buy * 100 + FEE_PER_CONTRACT, maxGainPerUnit: Math.max(0, (atm.strike - buy) * 100 - FEE_PER_CONTRACT), breakeven: atm.strike - buy,
      pop: 1 - pA(atm.strike - buy), target: +(buy * 2).toFixed(2), stop: +(buy * 0.5).toFixed(2), expiry: exp,
      legSpreadPct: spr(atm), minOpenInterest: atm.oi, modeled: !!chain.modeled, why: "Downside exposure, risk = premium",
      payoff: (x) => (P(atm.strike)(x) - buy) * 100 - FEE_PER_CONTRACT,
    }, rails, model));

    const lo = nearest(chain.puts, atm.strike - width);
    if (lo.strike < atm.strike) {
      const d = Math.round((fill(atm.bid, atm.ask, "BUY") - fill(lo.bid, lo.ask, "SELL")) * 100) / 100;
      const w = atm.strike - lo.strike;
      push(finish({
        strategy: "bear_put_debit", structure: "debit_spread", legs: [leg(atm, "P", "BUY", sym, exp), leg(lo, "P", "SELL", sym, exp)], net: d,
        maxLossPerUnit: d * 100 + two, maxGainPerUnit: (w - d) * 100 - two, breakeven: atm.strike - d,
        pop: 1 - pA(atm.strike - d), target: +(d + (w - d) * 0.6).toFixed(2), stop: +(d * 0.5).toFixed(2), expiry: exp,
        legSpreadPct: Math.max(spr(atm), spr(lo)), minOpenInterest: Math.min(atm.oi ?? Infinity, lo.oi ?? Infinity) === Infinity ? undefined : Math.min(atm.oi ?? Infinity, lo.oi ?? Infinity),
        modeled: !!chain.modeled, why: "Cheaper than a long put, capped downside target",
        payoff: (x) => (P(atm.strike)(x) - P(lo.strike)(x) - d) * 100 - two,
      }, rails, model));
    }

    const sc = nearest(chain.calls, s + em * 0.5);
    const lc = nearest(chain.calls, sc.strike + width);
    if (lc.strike > sc.strike) {
      const cr = Math.round((fill(sc.bid, sc.ask, "SELL") - fill(lc.bid, lc.ask, "BUY")) * 100) / 100;
      const w = lc.strike - sc.strike;
      if (cr > 0) push(finish({
        strategy: "bear_call_credit", structure: "credit_spread", legs: [leg(sc, "C", "SELL", sym, exp), leg(lc, "C", "BUY", sym, exp)], net: -cr,
        maxLossPerUnit: (w - cr) * 100 + two, maxGainPerUnit: cr * 100 - two, breakeven: sc.strike + cr,
        pop: 1 - pA(sc.strike + cr), target: +(cr * 0.5).toFixed(2), stop: +(cr * 2).toFixed(2), expiry: exp,
        legSpreadPct: Math.max(spr(sc), spr(lc)), minOpenInterest: Math.min(sc.oi ?? Infinity, lc.oi ?? Infinity) === Infinity ? undefined : Math.min(sc.oi ?? Infinity, lc.oi ?? Infinity),
        modeled: !!chain.modeled, why: "Collect premium; wins if stock stays below the short strike",
        payoff: (x) => (cr - C(sc.strike)(x) + C(lc.strike)(x)) * 100 - two,
      }, rails, model));
    }
  }

  // Shares (long only for bullish; bearish shares would be a short sale = not defined risk)
  if (bull) {
    const stopDist = 1.5 * sig.atr;
    const tgtDist = 3 * sig.atr;
    const k = Math.log(1 + tgtDist / s);
    const j = Math.log(1 - stopDist / s);
    // probability of hitting target before stop (driftless barrier approximation)
    const pop = Math.min(0.9, Math.max(0.1, -j / (k - j)));
    push(finish({
      strategy: "shares", structure: "shares",
      legs: [{ instrument: sym, side: "BUY", ratio: 1, bid: s, ask: s, multiplier: 1 }], net: s,
      maxLossPerUnit: stopDist, maxGainPerUnit: tgtDist, breakeven: s, pop,
      target: +(s + tgtDist).toFixed(2), stop: +(s - stopDist).toFixed(2), modeled: false,
      why: "Stock with 1.5 ATR stop and 3 ATR target (2:1)",
    }, rails));
  }

  out.sort((a, b) => b.edge - a.edge || b.evDollars - a.evDollars);
  return { candidates: out, rejected };
}

export function toCard(c: Candidate, sig: Signal, entryTime: string): TradeCard {
  return {
    symbol: sig.symbol,
    entryTime,
    structure: c.structure,
    direction: sig.direction,
    debit: Math.abs(c.net),
    qty: c.qty,
    maxLossPerUnit: c.maxLossPerUnit,
    maxGainPerUnit: c.maxGainPerUnit,
    pop: c.pop,
    edge: c.edge,
    notional: (c.structure === "credit_spread" ? c.maxLossPerUnit : Math.abs(c.net) * (c.structure === "shares" ? 1 : 100)) * c.qty,
    legSpreadPct: c.modeled ? undefined : c.legSpreadPct,
    minOpenInterest: c.modeled ? undefined : c.minOpenInterest,
    limitPrice: c.limit,
    fillPrice: c.limit,
    liveQuote: !c.modeled,
    target: c.target,
    stop: c.stop,
    sources: sig.sources,
  };
}
