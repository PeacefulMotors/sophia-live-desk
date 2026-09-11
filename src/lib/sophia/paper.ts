import { RISK, type PaperFill, type PaperPosition } from "./types";

export type PaperState = {
  cash: number;
  equity: number;
  realized: number;
  dailyPnl: number;
  dailyDate: string;
  positions: PaperPosition[];
  fills: PaperFill[];
};

export function emptyPaper(): PaperState {
  return {
    cash: RISK.sleeve,
    equity: RISK.sleeve,
    realized: 0,
    dailyPnl: 0,
    dailyDate: new Date().toISOString().slice(0, 10),
    positions: [],
    fills: [],
  };
}

function nyDate() {
  return new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" });
}

export function rollDay(state: PaperState): PaperState {
  const today = nyDate();
  if (state.dailyDate === today) return state;
  return { ...state, dailyPnl: 0, dailyDate: today };
}

export function markToMarket(
  state: PaperState,
  lastBySymbol: Record<string, number>,
): PaperState {
  let unreal = 0;
  for (const p of state.positions) {
    const last = lastBySymbol[p.symbol] ?? p.avg;
    unreal += (last - p.avg) * p.shares;
  }
  return { ...state, equity: Math.round((state.cash + unreal) * 100) / 100 };
}

export function applyBuy(
  state: PaperState,
  fill: Omit<PaperFill, "id" | "at">,
): PaperState {
  const s = rollDay(state);
  if (s.positions.length >= RISK.maxPositions) return s;
  if (s.dailyPnl <= -RISK.maxDailyLoss) return s;
  const slip = fill.price * 1.0005;
  const cost = slip * fill.shares;
  if (cost > s.cash) return s;
  const next: PaperFill = {
    ...fill,
    price: Math.round(slip * 100) / 100,
    notional: Math.round(cost * 100) / 100,
    id: `F-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
    at: new Date().toISOString(),
  };
  const existing = s.positions.find((p) => p.symbol === fill.symbol);
  let positions: PaperPosition[];
  if (existing) {
    const shares = existing.shares + fill.shares;
    const avg = (existing.avg * existing.shares + slip * fill.shares) / shares;
    positions = s.positions.map((p) =>
      p.symbol === fill.symbol
        ? { ...p, shares, avg, stop: fill.stop, target: fill.target, context: fill.context ?? p.context }
        : p,
    );
  } else {
    positions = [
      ...s.positions,
      {
        symbol: fill.symbol,
        shares: fill.shares,
        avg: next.price,
        stop: fill.stop,
        target: fill.target,
        openedAt: next.at,
        ticketId: fill.ticketId,
        context: fill.context,
      },
    ];
  }
  const cash = Math.round((s.cash - cost) * 100) / 100;
  return markToMarket(
    { ...s, cash, positions, fills: [next, ...s.fills].slice(0, 80) },
    { [fill.symbol]: next.price },
  );
}

export function closePosition(
  state: PaperState,
  symbol: string,
  last: number,
  why: string,
): PaperState {
  const s = rollDay(state);
  const pos = s.positions.find((p) => p.symbol === symbol);
  if (!pos) return s;
  const slip = last * 0.9995;
  const proceeds = slip * pos.shares;
  const pnl = (slip - pos.avg) * pos.shares;
  const fill: PaperFill = {
    id: `X-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
    ticketId: pos.ticketId,
    symbol,
    side: "sell",
    shares: pos.shares,
    price: Math.round(slip * 100) / 100,
    notional: Math.round(proceeds * 100) / 100,
    stop: pos.stop,
    target: pos.target,
    at: new Date().toISOString(),
    note: why,
    pnl: Math.round(pnl * 100) / 100,
    context: pos.context,
  };
  const next: PaperState = {
    ...s,
    cash: Math.round((s.cash + proceeds) * 100) / 100,
    realized: Math.round((s.realized + pnl) * 100) / 100,
    dailyPnl: Math.round((s.dailyPnl + pnl) * 100) / 100,
    positions: s.positions.filter((p) => p.symbol !== symbol),
    fills: [fill, ...s.fills].slice(0, 80),
  };
  return markToMarket(next, { [symbol]: slip });
}

export function reviewStops(state: PaperState, lastBySymbol: Record<string, number>): PaperState {
  let next = markToMarket(state, lastBySymbol);
  for (const p of [...next.positions]) {
    const last = lastBySymbol[p.symbol];
    if (last == null) continue;
    if (last <= p.stop) next = closePosition(next, p.symbol, last, "Stop hit (paper)");
    else if (last >= p.target) next = closePosition(next, p.symbol, last, "Target hit (paper)");
  }
  return markToMarket(next, lastBySymbol);
}

export function newSellFills(prev: PaperFill[], next: PaperFill[]): PaperFill[] {
  const seen = new Set(prev.map((f) => f.id));
  return next.filter((f) => f.side === "sell" && !seen.has(f.id));
}
