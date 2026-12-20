// SOPHIA execution layer.
// One order path for PAPER and LIVE so paper behaves like the real thing:
// same intent shape, same rails, same fill math (bid/ask, slippage, fees, 100x multiplier).
//
// LIVE is a slot, not an on-switch. A live order is refused unless ALL are true:
//   1. env SOPHIA_LIVE_ENABLED === "true"
//   2. unlock criteria met (10 consecutive paper fills at score 7+, positions < max,
//      human_must_approve confirmed ON)
//   3. a per-order owner approval token signed with SOPHIA_OWNER_SECRET that names
//      the exact contract, side, qty and limit, and has not expired (5 min)
//   4. a real broker adapter is registered (none ship in this file)
// This module never retries, never splits, never market-orders.

import { RAILS, sophiaReview, type MarketContext, type Rails, type SophiaPacket, type TradeCard } from "./gates.ts";

export type Mode = "PAPER" | "LIVE";

export type Leg = {
  /** OCC-style or plain symbol, e.g. "SPY 2026-12-31 600C" or "SPY" */
  instrument: string;
  side: "BUY" | "SELL";
  ratio: number;
  /** quote at intent time */
  bid: number;
  ask: number;
  /** options use 100, shares use 1 */
  multiplier: 100 | 1;
};

export type OrderIntent = {
  id: string;
  mode: Mode;
  symbol: string;
  legs: Leg[];
  qty: number;
  /** net limit per unit (positive = debit) */
  limit: number;
  quoteTime: string;
  card: TradeCard;
  approval?: string;
};

export type Fill = {
  intentId: string;
  mode: Mode;
  symbol: string;
  qty: number;
  netPrice: number;
  fees: number;
  cashOut: number;
  maxLoss: number;
  time: string;
  broker: string;
};

export type Position = { symbol: string; qty: number; costBasis: number; maxLoss: number; openedAt: string; intentId: string };

export type Ledger = {
  cash: number;
  positions: Position[];
  realizedToday: number;
  day: string;
  fills: Fill[];
  /** execution scores of recent paper fills, newest last */
  scoreHistory: number[];
  humanMustApprove: boolean;
};

export type Rejection = { ok: false; stage: "gates" | "rails" | "live-lock" | "approval" | "quote" | "accuracy" | "broker"; reasons: string[] };
export type Accepted = { ok: true; fill: Fill; ledger: Ledger; packet: SophiaPacket };

export interface BrokerAdapter {
  name: string;
  mode: Mode;
  /** must return a fill or throw; never retry internally */
  submit(intent: OrderIntent): Promise<Fill>;
}

export const FEES = { perContract: 0.65, perShare: 0 } as const;
export const SLIPPAGE_FRACTION_OF_SPREAD = 0.25;
export const MAX_QUOTE_AGE_MS = 60_000;
export const APPROVAL_TTL_MS = 5 * 60_000;
export const UNLOCK = { consecutive: 10, minScore: 7 } as const;

export function newLedger(day: string, cash: number = RAILS.account): Ledger {
  return { cash, positions: [], realizedToday: 0, day, fills: [], scoreHistory: [], humanMustApprove: false };
}

/** Net debit per unit if we cross the spread partway — what a real fill looks like. */
export function realisticNet(legs: Leg[]): { mid: number; worst: number; expected: number } {
  let mid = 0;
  let worst = 0;
  for (const l of legs) {
    if (!(l.bid >= 0 && l.ask >= l.bid)) throw new Error(`bad quote on ${l.instrument}`);
    const m = (l.bid + l.ask) / 2;
    const w = l.side === "BUY" ? l.ask : l.bid;
    const sign = l.side === "BUY" ? 1 : -1;
    mid += sign * m * l.ratio;
    worst += sign * w * l.ratio;
  }
  const expected = mid + (worst - mid) * SLIPPAGE_FRACTION_OF_SPREAD;
  // round to the cent AGAINST us, like a real fill (never in our favor)
  return { mid, worst, expected: Math.ceil(expected * 100 - 1e-9) / 100 };
}

function feesFor(legs: Leg[], qty: number) {
  return legs.reduce((s, l) => s + (l.multiplier === 100 ? FEES.perContract * l.ratio * qty : FEES.perShare * l.ratio * qty), 0);
}

export function unlockStatus(ledger: Ledger, rails: Rails = RAILS) {
  const recent = ledger.scoreHistory.slice(-UNLOCK.consecutive);
  const streak = recent.length === UNLOCK.consecutive && recent.every((s) => s >= UNLOCK.minScore);
  const reasons: string[] = [];
  if (!streak) reasons.push(`need ${UNLOCK.consecutive} consecutive paper fills at ${UNLOCK.minScore}+ (have ${trailingStreak(ledger.scoreHistory)})`);
  if (ledger.positions.length >= rails.maxPositions) reasons.push(`positions ${ledger.positions.length} >= ${rails.maxPositions}`);
  if (!ledger.humanMustApprove) reasons.push("human_must_approve not confirmed ON");
  return { unlocked: reasons.length === 0, reasons };
}

function trailingStreak(h: number[]) {
  let n = 0;
  for (let i = h.length - 1; i >= 0 && h[i] >= UNLOCK.minScore; i--) n++;
  return n;
}

/** Canonical string the owner signs. Any change to contract/side/qty/limit breaks the signature. */
export function approvalPayload(intent: Pick<OrderIntent, "id" | "symbol" | "legs" | "qty" | "limit">, expiresAt: number) {
  const legs = intent.legs.map((l) => `${l.side}:${l.ratio}:${l.instrument}`).join("|");
  return `${intent.id};${intent.symbol};${legs};${intent.qty};${intent.limit.toFixed(2)};${expiresAt}`;
}

export class PaperBroker implements BrokerAdapter {
  name = "sophia-paper";
  mode: Mode = "PAPER";
  private clock: () => Date;
  constructor(clock: () => Date = () => new Date()) {
    this.clock = clock;
  }
  async submit(intent: OrderIntent): Promise<Fill> {
    const { expected } = realisticNet(intent.legs);
    // A real limit order only fills if the market reaches it.
    const credit = expected < 0;
    if (credit ? -expected < intent.limit : expected > intent.limit)
      throw new Error(`no fill: realistic ${credit ? "credit" : "price"} ${Math.abs(expected).toFixed(2)} ${credit ? "below" : "above"} limit ${intent.limit.toFixed(2)}`);
    const mult = intent.legs[0].multiplier;
    const fees = feesFor(intent.legs, intent.qty);
    const cashOut = expected * mult * intent.qty + fees;
    return {
      intentId: intent.id,
      mode: "PAPER",
      symbol: intent.symbol,
      qty: intent.qty,
      netPrice: expected,
      fees: Math.round(fees * 100) / 100,
      cashOut: Math.round(cashOut * 100) / 100,
      maxLoss: Math.round((intent.card.maxLossPerUnit != null ? intent.card.maxLossPerUnit * intent.qty : cashOut) * 100) / 100,
      time: this.clock().toISOString(),
      broker: this.name,
    };
  }
}

export type ExecuteDeps = {
  ledger: Ledger;
  ctx: MarketContext;
  paper: BrokerAdapter;
  live?: BrokerAdapter;
  env?: { SOPHIA_LIVE_ENABLED?: string; SOPHIA_OWNER_SECRET?: string };
  /** server-only HMAC check (approval.server.ts). Without it LIVE is always refused. */
  rails?: Rails;
  verifyApproval?: (intent: OrderIntent, secret: string | undefined, now: number) => string | null;
  now?: () => number;
  /** result of verifyAccuracy() (accuracy.ts). Required for LIVE; refused if not ok in any mode. */
  accuracy?: { ok: boolean; errors: string[] };
};

/** The whole path: gates -> rails -> (live lock + approval) -> broker -> ledger. */
export async function execute(intent: OrderIntent, deps: ExecuteDeps): Promise<Accepted | Rejection> {
  const now = deps.now ?? Date.now;
  const t = now();

  // 0. sanity
  if (!Number.isInteger(intent.qty) || intent.qty <= 0) return { ok: false, stage: "rails", reasons: ["qty must be a positive integer"] };
  if (!(intent.limit > 0)) return { ok: false, stage: "rails", reasons: ["limit must be > 0 (no market orders)"] };
  if (!intent.legs.length) return { ok: false, stage: "rails", reasons: ["no legs"] };
  if (new Set(intent.legs.map((l) => l.multiplier)).size > 1) return { ok: false, stage: "rails", reasons: ["mixed multipliers"] };
  if (deps.ledger.fills.some((f) => f.intentId === intent.id)) return { ok: false, stage: "rails", reasons: [`duplicate intent ${intent.id}`] };
  const qAge = t - Date.parse(intent.quoteTime);
  if (!(qAge >= 0 && qAge <= MAX_QUOTE_AGE_MS)) return { ok: false, stage: "quote", reasons: [`quote is ${Math.round(qAge / 1000)}s old (max ${MAX_QUOTE_AGE_MS / 1000}s)`] };

  // 0b. accuracy layer
  if (deps.accuracy && !deps.accuracy.ok) return { ok: false, stage: "accuracy", reasons: deps.accuracy.errors };
  if (intent.mode === "LIVE" && !deps.accuracy) return { ok: false, stage: "accuracy", reasons: ["LIVE requires a cross-checked accuracy report"] };

  // 1. gates — card is scored with the realistic price, not mid
  let net;
  try {
    net = realisticNet(intent.legs);
  } catch (e) {
    return { ok: false, stage: "quote", reasons: [(e as Error).message] };
  }
  const m0 = intent.legs[0].multiplier;
  const feePerUnit = feesFor(intent.legs, intent.qty) / intent.qty;
  const rails = deps.rails ?? RAILS;
  const card: TradeCard = {
    ...intent.card,
    symbol: intent.symbol,
    qty: intent.qty,
    debit: Math.abs(net.expected),
    // builder supplies true max loss (credit spreads differ); otherwise debit + fees
    maxLossPerUnit: intent.card.maxLossPerUnit ?? net.expected * m0 + feePerUnit,
    notional: intent.card.notional ?? net.expected * m0 * intent.qty + feePerUnit * intent.qty,
    limitPrice: intent.limit,
    liveQuote: true,
  };
  const packet = sophiaReview(card, { ...deps.ctx, openPositions: deps.ledger.positions.length }, rails);
  if (packet.verdict !== "READY FOR TALOS REVIEW") {
    return { ok: false, stage: "gates", reasons: [...packet.failed.map((g) => `${g} FAIL`), ...packet.flagged.map((g) => `${g} FLAG`)] };
  }

  // 2. rails
  const mult = intent.legs[0].multiplier;
  const isCredit = net.expected < 0;
  const worstCash = isCredit
    ? (card.maxLossPerUnit ?? 0) * intent.qty // collateral held
    : net.worst * mult * intent.qty + feesFor(intent.legs, intent.qty);
  const worstLoss = (card.maxLossPerUnit ?? worstCash / intent.qty) * intent.qty;
  const blocked: string[] = [];
  if (worstLoss > rails.maxRisk) blocked.push(`max loss $${worstLoss.toFixed(2)} > risk budget $${rails.maxRisk.toFixed(2)}`);
  if (worstCash > rails.maxNotional) blocked.push(`capital $${worstCash.toFixed(2)} > per-trade cap $${rails.maxNotional.toFixed(2)}`);
  if (worstCash > deps.ledger.cash) blocked.push(`insufficient cash $${deps.ledger.cash.toFixed(2)}`);
  if (deps.ledger.realizedToday <= -rails.dailyLossLimit) blocked.push(`daily loss limit $${rails.dailyLossLimit} hit`);
  if (deps.ledger.positions.length >= rails.maxPositions) blocked.push(`max ${rails.maxPositions} positions`);
  if (blocked.length) return { ok: false, stage: "rails", reasons: blocked };

  // 3. live lock
  let broker = deps.paper;
  if (intent.mode === "LIVE") {
    const lock: string[] = [];
    if (deps.env?.SOPHIA_LIVE_ENABLED !== "true") lock.push("SOPHIA_LIVE_ENABLED is not true");
    lock.push(...unlockStatus(deps.ledger, rails).reasons);
    if (!deps.live) lock.push("no live broker adapter registered");
    if (lock.length) return { ok: false, stage: "live-lock", reasons: lock };
    const bad = deps.verifyApproval ? deps.verifyApproval(intent, deps.env?.SOPHIA_OWNER_SECRET, t) : "approval verifier not available (server only)";
    if (bad) return { ok: false, stage: "approval", reasons: [bad] };
    broker = deps.live!;
  }

  // 4. submit
  let fill: Fill;
  try {
    fill = await broker.submit(intent);
  } catch (e) {
    return { ok: false, stage: "broker", reasons: [(e as Error).message] };
  }

  // 5. ledger (pure: returns a new ledger)
  const ledger: Ledger = {
    ...deps.ledger,
    cash: Math.round((deps.ledger.cash - fill.cashOut) * 100) / 100,
    positions: [
      ...deps.ledger.positions,
      { symbol: intent.symbol, qty: intent.qty, costBasis: fill.cashOut, maxLoss: fill.maxLoss, openedAt: fill.time, intentId: intent.id },
    ],
    fills: [...deps.ledger.fills, fill],
    scoreHistory: intent.mode === "PAPER" ? [...deps.ledger.scoreHistory, packet.execution.score] : deps.ledger.scoreHistory,
  };
  return { ok: true, fill, ledger, packet };
}

/** Close a position at a realistic exit price and book realized P&L against the daily limit. */
export function closePosition(ledger: Ledger, intentId: string, exitLegs: Leg[], qty?: number): Ledger {
  const pos = ledger.positions.find((p) => p.intentId === intentId);
  if (!pos) throw new Error(`no open position ${intentId}`);
  const q = qty ?? pos.qty;
  if (q <= 0 || q > pos.qty) throw new Error("bad close qty");
  const { expected } = realisticNet(exitLegs); // exit legs are the selling side, so expected is negative credit
  const mult = exitLegs[0].multiplier;
  const proceeds = -expected * mult * q - feesFor(exitLegs, q);
  const basis = (pos.costBasis / pos.qty) * q;
  const pnl = Math.round((proceeds - basis) * 100) / 100;
  const remaining = pos.qty - q;
  return {
    ...ledger,
    cash: Math.round((ledger.cash + proceeds) * 100) / 100,
    realizedToday: Math.round((ledger.realizedToday + pnl) * 100) / 100,
    positions: remaining
      ? ledger.positions.map((p) => (p.intentId === intentId ? { ...p, qty: remaining, costBasis: p.costBasis - basis, maxLoss: p.maxLoss - basis } : p))
      : ledger.positions.filter((p) => p.intentId !== intentId),
  };
}

/** Compare SOPHIA's ledger to broker truth. Read-only; returns drift, never fixes it. */
export function reconcile(ledger: Ledger, broker: { symbol: string; qty: number }[]) {
  const mine = new Map<string, number>();
  for (const p of ledger.positions) mine.set(p.symbol, (mine.get(p.symbol) ?? 0) + p.qty);
  const theirs = new Map<string, number>();
  for (const p of broker) theirs.set(p.symbol.toUpperCase(), (theirs.get(p.symbol.toUpperCase()) ?? 0) + p.qty);
  const drift: { symbol: string; sophia: number; broker: number }[] = [];
  for (const s of new Set([...mine.keys(), ...theirs.keys()])) {
    const a = mine.get(s) ?? 0;
    const b = theirs.get(s) ?? 0;
    if (a !== b) drift.push({ symbol: s, sophia: a, broker: b });
  }
  return { inSync: drift.length === 0, drift };
}
