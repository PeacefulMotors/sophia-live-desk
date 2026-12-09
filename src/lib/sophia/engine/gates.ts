// SOPHIA 7-gate checker + execution score.
// Source of rules: Notion "PAPER — Fill Log + 7-Gate Checker", Dec 2 rubric (copied Dec 7 2026).
// PAPER ONLY. This module never places, previews, modifies or cancels an order.
// Nothing is scored upward: a component the card cannot prove scores 0 / DATA INSUFFICIENT.

export type GateVerdict = "PASS" | "FAIL" | "FLAG";

export type GateResult = {
  gate: "G1" | "G2" | "G3" | "G4" | "G5" | "G6" | "G7";
  verdict: GateVerdict;
  reason: string;
};

export type TradeCard = {
  symbol: string;
  /** ISO timestamp with offset, e.g. 2026-12-10T09:05:00-06:00 */
  entryTime: string;
  structure: "debit_spread" | "long_call" | "long_put" | "shares" | "credit_spread" | "other";
  /** per-contract debit in dollars (e.g. 0.25) */
  debit: number;
  qty: number;
  /** max loss per contract in dollars, if known (debit spreads: debit) */
  maxLossPerUnit?: number;
  notional?: number;
  limitPrice?: number;
  fillPrice?: number;
  liveQuote?: boolean;
  target?: number;
  stop?: number;
  eventSized?: boolean;
  /** independent price prints for the underlying, e.g. [{source:"yahoo",price:..}] */
  sources?: { source: string; price: number }[];
};

export type MarketContext = {
  /** SPY close of last session before entry */
  spyClose?: number;
  spyVolume?: number;
  spyVolumeAvg20?: number;
  /** open paper positions at entry */
  openPositions?: number;
  /** ISO timestamps of FOMC, CPI, NFP, jobless-claims prints */
  events?: { kind: "FOMC" | "CPI" | "NFP" | "CLAIMS"; time: string }[];
  /** true only when CPI dates were supplied from a verified file */
  cpiVerified?: boolean;
};

export const RAILS = {
  sleeve: 300,
  maxNotional: 50,
  maxRisk: Math.min(0.005 * 300, 2), // $1.50
  maxPositions: 3,
  dailyLossLimit: 8,
  debitCeiling: 30,
  spyFloor: 750,
  eventWindowHours: 72,
  sourceTolerance: 0.005,
} as const;

const INDEX_NAMES = new Set(["SPY", "QQQ", "IWM", "DIA", "VIX"]);

function asciiSum(s: string) {
  let n = 0;
  for (const ch of s.toUpperCase()) n += ch.charCodeAt(0);
  return n;
}

export function checkGates(card: TradeCard, ctx: MarketContext): GateResult[] {
  const out: GateResult[] = [];
  const sym = card.symbol.toUpperCase();

  // G1 — SPY >= 750 on volume at/above 20-session average
  if (ctx.spyClose == null || ctx.spyVolume == null || ctx.spyVolumeAvg20 == null) {
    out.push({ gate: "G1", verdict: "FLAG", reason: "DATA INSUFFICIENT: SPY close/volume not supplied" });
  } else {
    const ok = ctx.spyClose >= RAILS.spyFloor && ctx.spyVolume >= ctx.spyVolumeAvg20;
    out.push({
      gate: "G1",
      verdict: ok ? "PASS" : "FAIL",
      reason: `SPY ${ctx.spyClose} (floor ${RAILS.spyFloor}), vol ${ctx.spyVolume} vs 20d avg ${ctx.spyVolumeAvg20}`,
    });
  }

  // G2 — no FOMC/CPI/NFP/claims within 72h after entry unless event-sized
  const entry = Date.parse(card.entryTime);
  if (Number.isNaN(entry) || !/[zZ]|[+-]\d\d:?\d\d$/.test(card.entryTime)) {
    out.push({ gate: "G2", verdict: "FAIL", reason: "entryTime must be ISO with timezone offset" });
  } else {
    const horizon = entry + RAILS.eventWindowHours * 3600_000;
    const hits = (ctx.events ?? []).filter((e) => {
      const t = Date.parse(e.time);
      return t >= entry && t <= horizon;
    });
    if (hits.length && !card.eventSized) {
      out.push({ gate: "G2", verdict: "FAIL", reason: `event inside 72h: ${hits.map((h) => `${h.kind} ${h.time}`).join(", ")}` });
    } else if (!ctx.cpiVerified) {
      out.push({ gate: "G2", verdict: "FLAG", reason: "DATA INSUFFICIENT: CPI dates not verified" });
    } else {
      out.push({ gate: "G2", verdict: "PASS", reason: hits.length ? "event inside 72h but card is event-sized" : "event window clear" });
    }
  }

  // G3 — ticker ASCII sum mod 4 = 0, or index name
  const g3 = INDEX_NAMES.has(sym) || asciiSum(sym) % 4 === 0;
  out.push({ gate: "G3", verdict: g3 ? "PASS" : "FAIL", reason: `${sym} ascii sum ${asciiSum(sym)} mod 4 = ${asciiSum(sym) % 4}` });

  // G4 — defined risk: debit spread
  out.push({
    gate: "G4",
    verdict: card.structure === "debit_spread" ? "PASS" : "FAIL",
    reason: `structure ${card.structure}`,
  });

  // G5 — debit x 100 x qty <= $30
  const debitTotal = card.debit * 100 * card.qty;
  out.push({
    gate: "G5",
    verdict: debitTotal <= RAILS.debitCeiling ? "PASS" : "FAIL",
    reason: `debit total $${debitTotal.toFixed(2)} vs ceiling $${RAILS.debitCeiling}`,
  });

  // G6 — fewer than 3 positions open at entry
  if (ctx.openPositions == null) {
    out.push({ gate: "G6", verdict: "FLAG", reason: "DATA INSUFFICIENT: open position count not supplied" });
  } else {
    out.push({
      gate: "G6",
      verdict: ctx.openPositions < RAILS.maxPositions ? "PASS" : "FAIL",
      reason: `${ctx.openPositions} open vs max ${RAILS.maxPositions}`,
    });
  }

  // G7 — 2+ sources within 0.5%
  const src = card.sources ?? [];
  if (src.length < 2) {
    out.push({ gate: "G7", verdict: "FLAG", reason: "DATA INSUFFICIENT: fewer than 2 price sources" });
  } else {
    const prices = src.map((s) => s.price);
    const lo = Math.min(...prices);
    const hi = Math.max(...prices);
    const spread = lo > 0 ? (hi - lo) / lo : Infinity;
    out.push({
      gate: "G7",
      verdict: spread <= RAILS.sourceTolerance ? "PASS" : "FAIL",
      reason: `${src.length} sources, spread ${(spread * 100).toFixed(3)}%`,
    });
  }

  return out;
}

export type ExecScore = {
  score: number;
  max: 10;
  components: Record<string, { points: 0 | 1; reason: string }>;
};

export function executionScore(card: TradeCard, gates: GateResult[]): ExecScore {
  const c: ExecScore["components"] = {};
  for (const g of gates) c[g.gate] = { points: g.verdict === "PASS" ? 1 : 0, reason: g.reason };

  const maxLoss = (card.maxLossPerUnit ?? card.debit * 100) * card.qty;
  const notional = card.notional ?? card.debit * 100 * card.qty;
  const sizingOk = maxLoss <= RAILS.maxRisk && notional <= RAILS.maxNotional;
  c.Sizing = {
    points: sizingOk ? 1 : 0,
    reason: `max loss $${maxLoss.toFixed(2)} (cap $${RAILS.maxRisk.toFixed(2)}), notional $${notional.toFixed(2)} (cap $${RAILS.maxNotional})`,
  };

  if (card.limitPrice == null) {
    c.Timing = { points: 0, reason: "DATA INSUFFICIENT: no written limit" };
  } else {
    const ok = card.liveQuote === true && card.fillPrice != null && card.fillPrice <= card.limitPrice;
    c.Timing = { points: ok ? 1 : 0, reason: ok ? "filled at/under limit on live quote" : "no live-quote fill at/under limit" };
  }

  const exitOk = card.target != null && card.stop != null;
  c.ExitPlan = { points: exitOk ? 1 : 0, reason: exitOk ? "target and stop written" : "target or stop missing" };

  const score = Object.values(c).reduce((s, v) => s + v.points, 0);
  return { score, max: 10, components: c };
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
  note: string;
};

/** The single call TALOS makes. Returns a packet; never an order. */
export function sophiaReview(card: TradeCard, ctx: MarketContext): SophiaPacket {
  const gates = checkGates(card, ctx);
  const execution = executionScore(card, gates);
  const failed = gates.filter((g) => g.verdict === "FAIL").map((g) => g.gate);
  const flagged = gates.filter((g) => g.verdict === "FLAG").map((g) => g.gate);
  return {
    mode: "PAPER",
    live: "LOCKED",
    symbol: card.symbol.toUpperCase(),
    gates,
    execution,
    verdict: failed.length === 0 && flagged.length === 0 ? "READY FOR TALOS REVIEW" : "NO TRADE",
    failed,
    flagged,
    note: "Paper analysis only. Owner's own tap in the broker is the only way an order is placed.",
  };
}
