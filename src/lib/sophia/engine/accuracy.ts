// SOPHIA accuracy layer: every number that reaches an order is checked before the gates see it.
// Pure functions, no I/O. A failed check is a refusal, never a warning that gets ignored.
//
// Checks:
//  - contract identity: OCC symbol parses, call/put and strike match what the card says
//    (Dec 2 audit: CRM call/put identity was wrong in records)
//  - units: option premium is per-share (x100 multiplier), never already-multiplied dollars
//  - quote sanity per leg: bid <= ask, ask > 0, not crossed/locked, spread within limit, fresh
//  - cross-source agreement: two independent quote sources agree within tolerance
//  - Greeks/IV consistency: the feed's delta matches Black-Scholes from its own IV
//  - put-call parity on matched pairs (catches swapped or stale legs)
//  - max-loss recompute from legs, compared with what the builder claimed

export type Right = "C" | "P";
export type OptionId = { underlying: string; expiry: string; strike: number; right: Right };

export type LegQuote = {
  instrument: string;
  bid: number;
  ask: number;
  multiplier: 100 | 1;
  /** epoch ms the quote was taken */
  ts: number;
  source: string;
  iv?: number;
  delta?: number;
};

export type AccuracyResult = { ok: boolean; errors: string[]; warnings: string[] };

export const ACCURACY = {
  maxQuoteAgeMs: 15_000, // stricter than the 60s order-path limit
  maxSpreadPct: 0.12, // matches G3
  crossSourceTolerancePct: 0.03, // mids from two sources within 3% (or 2 ticks)
  tick: 0.01,
  deltaTolerance: 0.08,
  parityTolerancePct: 0.04,
  maxPlausibleOptionPremium: 0.6, // premium per share above 60% of underlying = unit error
  maxLossTolerance: 0.01,
} as const;

const OCC_RE = /^([A-Z.]{1,6})\s+(\d{4}-\d{2}-\d{2})\s+(\d+(?:\.\d+)?)([CP])$/;
const OCC21_RE = /^([A-Z.]{1,6})\s*(\d{2})(\d{2})(\d{2})([CP])(\d{8})$/;

/** Parses "SPY 2026-12-31 600C" or OCC-21 "SPY   261231C00600000". Returns null for shares. */
export function parseOption(instrument: string): OptionId | null {
  const s = instrument.trim().toUpperCase();
  let m = OCC_RE.exec(s);
  if (m) return { underlying: m[1], expiry: m[2], strike: Number(m[3]), right: m[4] as Right };
  m = OCC21_RE.exec(s);
  if (m) return { underlying: m[1], expiry: `20${m[2]}-${m[3]}-${m[4]}`, strike: Number(m[6]) / 1000, right: m[5] as Right };
  return null;
}

export function isValidDate(d: string): boolean {
  const t = Date.parse(d + "T00:00:00Z");
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === d;
}

// ---- Black-Scholes ----
function ncdf(x: number): number {
  // Abramowitz-Stegun 7.1.26, |err| < 7.5e-8
  const a1 = 0.254829592, a2 = -0.284496736, a3 = 1.421413741, a4 = -1.453152027, a5 = 1.061405429, p = 0.3275911;
  const sign = x < 0 ? -1 : 1;
  const z = Math.abs(x) / Math.SQRT2;
  const t = 1 / (1 + p * z);
  const y = 1 - ((((a5 * t + a4) * t + a3) * t + a2) * t + a1) * t * Math.exp(-z * z);
  return 0.5 * (1 + sign * y);
}

export function bsDelta(S: number, K: number, T: number, iv: number, right: Right, r = 0.04): number {
  if (T <= 0 || iv <= 0) return right === "C" ? (S > K ? 1 : 0) : S < K ? -1 : 0;
  const d1 = (Math.log(S / K) + (r + (iv * iv) / 2) * T) / (iv * Math.sqrt(T));
  return right === "C" ? ncdf(d1) : ncdf(d1) - 1;
}

export function bsPrice(S: number, K: number, T: number, iv: number, right: Right, r = 0.04): number {
  if (T <= 0 || iv <= 0) return Math.max(0, right === "C" ? S - K : K - S);
  const sq = iv * Math.sqrt(T);
  const d1 = (Math.log(S / K) + (r + (iv * iv) / 2) * T) / sq;
  const d2 = d1 - sq;
  const df = Math.exp(-r * T);
  return right === "C" ? S * ncdf(d1) - K * df * ncdf(d2) : K * df * ncdf(-d2) - S * ncdf(-d1);
}

export function yearsTo(expiry: string, now: number): number {
  // options expire 4:00 PM ET ~= 21:00 UTC
  return Math.max(0, (Date.parse(expiry + "T21:00:00Z") - now) / (365 * 86_400_000));
}

const mid = (q: { bid: number; ask: number }) => (q.bid + q.ask) / 2;

/** Per-leg quote checks. */
export function checkQuote(q: LegQuote, now: number, spot?: number): string[] {
  const e: string[] = [];
  const name = q.instrument;
  if (![q.bid, q.ask].every(Number.isFinite)) return [`${name}: non-numeric quote`];
  if (q.bid < 0 || q.ask <= 0) e.push(`${name}: no ask / negative bid`);
  if (q.bid > q.ask) e.push(`${name}: crossed market (bid ${q.bid} > ask ${q.ask})`);
  if (q.bid > 0 && q.bid === q.ask) e.push(`${name}: locked market`);
  const age = now - q.ts;
  if (!(age >= -2000 && age <= ACCURACY.maxQuoteAgeMs)) e.push(`${name}: quote ${Math.round(age / 1000)}s old (max ${ACCURACY.maxQuoteAgeMs / 1000}s)`);
  const m = mid(q);
  if (m > 0 && (q.ask - q.bid) / m > ACCURACY.maxSpreadPct && q.ask - q.bid > 2 * ACCURACY.tick)
    e.push(`${name}: spread ${(((q.ask - q.bid) / m) * 100).toFixed(1)}% > ${ACCURACY.maxSpreadPct * 100}%`);
  const opt = parseOption(name);
  if (opt) {
    if (q.multiplier !== 100) e.push(`${name}: option multiplier must be 100`);
    if (!isValidDate(opt.expiry)) e.push(`${name}: bad expiry ${opt.expiry}`);
    if (spot && m > spot * ACCURACY.maxPlausibleOptionPremium) e.push(`${name}: premium ${m} looks already multiplied by 100 (spot ${spot})`);
    if (spot && m > 0) {
      const intrinsic = Math.max(0, opt.right === "C" ? spot - opt.strike : opt.strike - spot);
      if (q.ask + 0.05 < intrinsic) e.push(`${name}: ask ${q.ask} below intrinsic ${intrinsic.toFixed(2)} — wrong right or stale spot`);
    }
  } else if (q.multiplier !== 1) e.push(`${name}: share multiplier must be 1`);
  return e;
}

/** Two independent sources must agree. */
export function crossCheck(a: LegQuote, b: LegQuote): string | null {
  const ma = mid(a), mb = mid(b);
  const diff = Math.abs(ma - mb);
  const tol = Math.max(ACCURACY.crossSourceTolerancePct * Math.max(ma, mb), 2 * ACCURACY.tick);
  return diff > tol ? `${a.instrument}: ${a.source} mid ${ma.toFixed(2)} vs ${b.source} mid ${mb.toFixed(2)} disagree` : null;
}

export function checkGreeks(q: LegQuote, spot: number, now: number): string | null {
  const opt = parseOption(q.instrument);
  if (!opt || q.iv == null || q.delta == null) return null;
  const T = yearsTo(opt.expiry, now);
  if (T <= 0) return `${q.instrument}: expired`;
  const model = bsDelta(spot, opt.strike, T, q.iv, opt.right);
  if (Math.sign(q.delta) !== Math.sign(model) && Math.abs(model) > 0.02) return `${q.instrument}: delta sign ${q.delta} contradicts ${opt.right === "C" ? "call" : "put"}`;
  return Math.abs(model - q.delta) > ACCURACY.deltaTolerance ? `${q.instrument}: feed delta ${q.delta.toFixed(2)} vs model ${model.toFixed(2)}` : null;
}

/** Put-call parity: C - P ~= S - K e^{-rT}. Checks every call/put pair sharing strike+expiry. */
export function checkParity(quotes: LegQuote[], spot: number, now: number, r = 0.04): string[] {
  const e: string[] = [];
  const opts = quotes.map((q) => ({ q, o: parseOption(q.instrument) })).filter((x) => x.o);
  for (const c of opts.filter((x) => x.o!.right === "C")) {
    const p = opts.find((x) => x.o!.right === "P" && x.o!.strike === c.o!.strike && x.o!.expiry === c.o!.expiry);
    if (!p) continue;
    const T = yearsTo(c.o!.expiry, now);
    const lhs = mid(c.q) - mid(p.q);
    const rhs = spot - c.o!.strike * Math.exp(-r * T);
    // American early exercise + dividends bend parity; tolerance scales with spot
    if (Math.abs(lhs - rhs) > Math.max(ACCURACY.parityTolerancePct * spot * 0.25, 0.25))
      e.push(`${c.o!.underlying} ${c.o!.strike} ${c.o!.expiry}: put-call parity off by ${(lhs - rhs).toFixed(2)}`);
  }
  return e;
}

export type ClaimedLeg = { instrument: string; side: "BUY" | "SELL"; ratio: number };

/** Recompute max loss per unit (dollars) for a defined-risk structure from strikes and the net price. */
export function computeMaxLoss(legs: ClaimedLeg[], netPerShare: number): number | null {
  const parsed = legs.map((l) => ({ ...l, o: parseOption(l.instrument) }));
  if (parsed.some((l) => !l.o)) return parsed.length === 1 && legs[0].side === "BUY" ? netPerShare : null; // shares: full debit
  if (parsed.length === 1) return parsed[0].side === "BUY" ? netPerShare * 100 : null; // naked short: undefined
  if (parsed.length === 2 && parsed[0].o!.right === parsed[1].o!.right && parsed[0].o!.expiry === parsed[1].o!.expiry && parsed.every((l) => l.ratio === 1)) {
    const width = Math.abs(parsed[0].o!.strike - parsed[1].o!.strike) * 100;
    return netPerShare >= 0 ? netPerShare * 100 : width + netPerShare * 100; // debit: paid; credit: width - credit
  }
  return null;
}

/** Refuse any leg set with an uncovered short. */
export function checkNoNakedShort(legs: ClaimedLeg[]): string | null {
  const shorts = legs.filter((l) => l.side === "SELL");
  for (const s of shorts) {
    const so = parseOption(s.instrument);
    if (!so) return `${s.instrument}: short stock not allowed`;
    const cover = legs.find((l) => {
      const o = parseOption(l.instrument);
      return l.side === "BUY" && o && o.right === so.right && o.underlying === so.underlying && o.expiry >= so.expiry && l.ratio >= s.ratio;
    });
    if (!cover) return `${s.instrument}: naked short leg`;
  }
  return null;
}

export type AccuracyInput = {
  legs: (ClaimedLeg & { quote: LegQuote; confirm?: LegQuote })[];
  spot: number;
  /** second-source underlying price */
  spotConfirm?: number;
  claimedMaxLossPerUnit?: number;
  netPerShare: number;
  now: number;
  /** require a second source for every leg (LIVE) */
  requireConfirm: boolean;
};

export function verifyAccuracy(i: AccuracyInput): AccuracyResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (!(i.spot > 0)) errors.push("no underlying price");
  if (i.spotConfirm != null && i.spot > 0 && Math.abs(i.spot - i.spotConfirm) / i.spot > 0.005)
    errors.push(`underlying sources disagree: ${i.spot} vs ${i.spotConfirm}`);
  else if (i.requireConfirm && i.spotConfirm == null) errors.push("underlying not confirmed by a second source");

  for (const l of i.legs) {
    if (l.quote.instrument !== l.instrument) errors.push(`${l.instrument}: quote is for ${l.quote.instrument}`);
    errors.push(...checkQuote(l.quote, i.now, i.spot));
    if (l.confirm) {
      const x = crossCheck(l.quote, l.confirm);
      if (x) errors.push(x);
    } else if (i.requireConfirm) errors.push(`${l.instrument}: no second-source quote`);
    const g = checkGreeks(l.quote, i.spot, i.now);
    if (g) (g.includes("sign") || g.includes("expired") ? errors : warnings).push(g);
  }
  errors.push(...checkParity(i.legs.map((l) => l.quote), i.spot, i.now).map((s) => s));
  const naked = checkNoNakedShort(i.legs);
  if (naked) errors.push(naked);
  const ml = computeMaxLoss(i.legs, i.netPerShare);
  if (ml == null) warnings.push("max loss could not be recomputed independently");
  else if (i.claimedMaxLossPerUnit != null && Math.abs(ml - i.claimedMaxLossPerUnit) > Math.max(1, ml * ACCURACY.maxLossTolerance))
    errors.push(`builder max loss $${i.claimedMaxLossPerUnit.toFixed(2)} != recomputed $${ml.toFixed(2)}`);
  return { ok: errors.length === 0, errors, warnings };
}
