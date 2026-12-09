// SOPHIA 7-gate checker + execution score.
// Rules v2 (owner-approved Dec 8 2026): risk is a % of ANY account size, G2 drops weekly
// claims, G3 is liquidity (was ticker letter-sum), G5 is edge (was $30 debit ceiling).
// PAPER by default. Nothing here places an order. Missing data never scores upward.

export type GateVerdict = "PASS" | "FAIL" | "FLAG";
export type GateId = "G1" | "G2" | "G3" | "G4" | "G5" | "G6" | "G7";
export type GateResult = { gate: GateId; verdict: GateVerdict; reason: string };

export type Structure =
  | "long_call"
  | "long_put"
  | "debit_spread"
  | "credit_spread"
  | "shares"
  | "short_naked"
  | "other";

export const DEFINED_RISK: ReadonlySet<Structure> = new Set(["long_call", "long_put", "debit_spread", "credit_spread", "shares"]);

export type TradeCard = {
  symbol: string;
  /** ISO timestamp with offset */
  entryTime: string;
  structure: Structure;
  direction?: "bullish" | "bearish";
  /** net per unit: debit (>0) or credit received (<0 is not used; credits use debit=-credit) */
  debit: number;
  qty: number;
  /** max loss per unit in dollars incl. multiplier and fees */
  maxLossPerUnit?: number;
  /** max gain per unit in dollars (Infinity allowed for long options/shares) */
  maxGainPerUnit?: number;
  /** probability of profit at expiry, 0..1 */
  pop?: number;
  /** model expected value per $1 risked, from the builder (survives JSON, unlike Infinity) */
  edge?: number;
  notional?: number;
  /** widest leg bid/ask spread as fraction of mid */
  legSpreadPct?: number;
  /** smallest open interest across legs */
  minOpenInterest?: number;
  limitPrice?: number;
  fillPrice?: number;
  liveQuote?: boolean;
  target?: number;
  stop?: number;
  eventSized?: boolean;
  sources?: { source: string; price: number }[];
};

export type MarketContext = {
  spyClose?: number;
  spyVolume?: number;
  spyVolumeAvg20?: number;
  /** SPY trend regime from the finder; replaces the fixed 750 floor when present */
  spyTrend?: "up" | "down" | "flat";
  openPositions?: number;
  events?: { kind: "FOMC" | "CPI" | "NFP" | "CLAIMS"; time: string }[];
  cpiVerified?: boolean;
};

export type Rails = {
  account: number;
  riskPct: number;
  /** dollars at risk per trade = account * riskPct */
  maxRisk: number;
  /** max capital in one trade */
  maxNotional: number;
  maxPositions: number;
  dailyLossLimit: number;
  eventWindowHours: number;
  sourceTolerance: number;
  maxLegSpreadPct: number;
  minOpenInterest: number;
  /** minimum expected value per $1 risked */
  minEdge: number;
};

export function railsFor(account: number, riskPct = 0.05, maxPositions = 3): Rails {
  const a = Math.max(1, account);
  return {
    account: a,
    riskPct,
    maxRisk: Math.round(a * riskPct * 100) / 100,
    maxNotional: Math.round(a * 0.25 * 100) / 100,
    maxPositions,
    dailyLossLimit: Math.round(a * riskPct * 2 * 100) / 100,
    eventWindowHours: 72,
    sourceTolerance: 0.005,
    maxLegSpreadPct: 0.12,
    minOpenInterest: 100,
    minEdge: 0.05,
  };
}

/** Default: the $300 sleeve at 5% = $15 risk (owner-approved Dec 8 2026). */
export const RAILS = railsFor(300);

const HARD_EVENTS = new Set(["FOMC", "CPI", "NFP"]);

/** Expected value per $1 risked, from POP and max gain/loss. Unbounded gain is capped at 3R. */
export function edgeOf(card: TradeCard): number | null {
  if (typeof card.edge === "number" && Number.isFinite(card.edge)) return card.edge;
  if (card.pop == null || card.maxLossPerUnit == null || card.maxGainPerUnit == null) return null;
  const loss = card.maxLossPerUnit;
  if (!(loss > 0)) return null;
  const gain = card.maxGainPerUnit != null && Number.isFinite(card.maxGainPerUnit) ? card.maxGainPerUnit : loss * 3;
  return (card.pop * gain - (1 - card.pop) * loss) / loss;
}

export function checkGates(card: TradeCard, ctx: MarketContext, rails: Rails = RAILS): GateResult[] {
  const out: GateResult[] = [];

  // G1 — market regime agrees with direction (SPY trend + volume)
  if (ctx.spyTrend) {
    const dir = card.direction ?? "bullish";
    const ok = ctx.spyTrend === "flat" || (dir === "bullish" ? ctx.spyTrend === "up" : ctx.spyTrend === "down");
    out.push({ gate: "G1", verdict: ok ? "PASS" : "FAIL", reason: `SPY trend ${ctx.spyTrend}, trade ${dir}` });
  } else if (ctx.spyClose == null || ctx.spyVolume == null || ctx.spyVolumeAvg20 == null) {
    out.push({ gate: "G1", verdict: "FLAG", reason: "DATA INSUFFICIENT: SPY trend/volume not supplied" });
  } else {
    const ok = ctx.spyVolume >= ctx.spyVolumeAvg20;
    out.push({ gate: "G1", verdict: ok ? "PASS" : "FAIL", reason: `SPY vol ${ctx.spyVolume} vs 20d avg ${ctx.spyVolumeAvg20}` });
  }

  // G2 — no FOMC/CPI/NFP within 72h after entry (weekly claims no longer block)
  const entry = Date.parse(card.entryTime);
  if (Number.isNaN(entry) || !/[zZ]|[+-]\d\d:?\d\d$/.test(card.entryTime)) {
    out.push({ gate: "G2", verdict: "FAIL", reason: "entryTime must be ISO with timezone offset" });
  } else {
    const horizon = entry + rails.eventWindowHours * 3600_000;
    const hits = (ctx.events ?? []).filter((e) => HARD_EVENTS.has(e.kind) && Date.parse(e.time) >= entry && Date.parse(e.time) <= horizon);
    if (hits.length && !card.eventSized) out.push({ gate: "G2", verdict: "FAIL", reason: `inside 72h: ${hits.map((h) => `${h.kind} ${h.time}`).join(", ")}` });
    else if (!ctx.cpiVerified) out.push({ gate: "G2", verdict: "FLAG", reason: "DATA INSUFFICIENT: CPI dates not verified" });
    else out.push({ gate: "G2", verdict: "PASS", reason: hits.length ? "event inside 72h, card is event-sized" : "no FOMC/CPI/NFP in 72h" });
  }

  // G3 — liquidity: tight bid/ask and real open interest
  if (card.structure === "shares") {
    out.push({ gate: "G3", verdict: "PASS", reason: "shares" });
  } else if (card.legSpreadPct == null) {
    out.push({ gate: "G3", verdict: "FLAG", reason: "DATA INSUFFICIENT: no leg bid/ask" });
  } else {
    const spreadOk = card.legSpreadPct <= rails.maxLegSpreadPct;
    const oiOk = card.minOpenInterest == null ? null : card.minOpenInterest >= rails.minOpenInterest;
    const verdict: GateVerdict = !spreadOk || oiOk === false ? "FAIL" : oiOk === null ? "FLAG" : "PASS";
    out.push({
      gate: "G3",
      verdict,
      reason: `widest leg spread ${(card.legSpreadPct * 100).toFixed(1)}% (max ${rails.maxLegSpreadPct * 100}%), OI ${card.minOpenInterest ?? "unknown"} (min ${rails.minOpenInterest})`,
    });
  }

  // G4 — defined risk
  out.push({ gate: "G4", verdict: DEFINED_RISK.has(card.structure) ? "PASS" : "FAIL", reason: `structure ${card.structure}` });

  // G5 — positive edge
  const edge = edgeOf(card);
  if (edge == null) out.push({ gate: "G5", verdict: "FLAG", reason: "DATA INSUFFICIENT: need POP, max gain, max loss" });
  else out.push({ gate: "G5", verdict: edge >= rails.minEdge ? "PASS" : "FAIL", reason: `edge ${edge.toFixed(2)} per $1 risked (min ${rails.minEdge})` });

  // G6 — position count
  if (ctx.openPositions == null) out.push({ gate: "G6", verdict: "FLAG", reason: "DATA INSUFFICIENT: open positions not supplied" });
  else out.push({ gate: "G6", verdict: ctx.openPositions < rails.maxPositions ? "PASS" : "FAIL", reason: `${ctx.openPositions} open vs max ${rails.maxPositions}` });

  // G7 — 2+ price sources agree
  const src = card.sources ?? [];
  if (src.length < 2) out.push({ gate: "G7", verdict: "FLAG", reason: "DATA INSUFFICIENT: fewer than 2 price sources" });
  else {
    const p = src.map((s) => s.price);
    const lo = Math.min(...p);
    const spread = lo > 0 ? (Math.max(...p) - lo) / lo : Infinity;
    out.push({ gate: "G7", verdict: spread <= rails.sourceTolerance ? "PASS" : "FAIL", reason: `${src.length} sources, spread ${(spread * 100).toFixed(3)}%` });
  }
  return out;
}

export type ExecScore = { score: number; max: 10; components: Record<string, { points: 0 | 1; reason: string }> };

export function executionScore(card: TradeCard, gates: GateResult[], rails: Rails = RAILS): ExecScore {
  const c: ExecScore["components"] = {};
  for (const g of gates) c[g.gate] = { points: g.verdict === "PASS" ? 1 : 0, reason: g.reason };
  const maxLoss = (card.maxLossPerUnit ?? card.debit * 100) * card.qty;
  const notional = card.notional ?? card.debit * 100 * card.qty;
  const ok = maxLoss <= rails.maxRisk && notional <= rails.maxNotional;
  c.Sizing = { points: ok ? 1 : 0, reason: `max loss $${maxLoss.toFixed(2)} (cap $${rails.maxRisk.toFixed(2)}), capital $${notional.toFixed(2)} (cap $${rails.maxNotional.toFixed(2)})` };
  if (card.limitPrice == null) c.Timing = { points: 0, reason: "DATA INSUFFICIENT: no written limit" };
  else {
    const t = card.liveQuote === true && card.fillPrice != null && card.fillPrice <= card.limitPrice;
    c.Timing = { points: t ? 1 : 0, reason: t ? "fill at/under limit on live quote" : "no live-quote fill at/under limit" };
  }
  const ex = card.target != null && card.stop != null;
  c.ExitPlan = { points: ex ? 1 : 0, reason: ex ? "target and stop written" : "target or stop missing" };
  return { score: Object.values(c).reduce((s, v) => s + v.points, 0), max: 10, components: c };
}

export type SophiaPacket = {
  mode: "PAPER";
  live: "LOCKED";
  symbol: string;
  gates: GateResult[];
  execution: ExecScore;
  verdict: "READY FOR TALOS REVIEW" | "NO TRADE";
  failed: string[];
  flagged: string[];
  rails: Rails;
  note: string;
};

export function sophiaReview(card: TradeCard, ctx: MarketContext, rails: Rails = RAILS): SophiaPacket {
  const gates = checkGates(card, ctx, rails);
  const execution = executionScore(card, gates, rails);
  const failed = gates.filter((g) => g.verdict === "FAIL").map((g) => g.gate);
  const flagged = gates.filter((g) => g.verdict === "FLAG").map((g) => g.gate);
  return {
    mode: "PAPER",
    live: "LOCKED",
    symbol: card.symbol.toUpperCase(),
    gates,
    execution,
    verdict: failed.length === 0 && flagged.length === 0 && execution.components.Sizing.points === 1 ? "READY FOR TALOS REVIEW" : "NO TRADE",
    failed,
    flagged,
    rails,
    note: "Paper analysis only. Owner's own tap in the broker is the only way an order is placed.",
  };
}
