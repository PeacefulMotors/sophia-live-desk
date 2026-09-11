import { bcConfluence } from "./confluence";
import { RISK, type Bar, type ReplayBook, type ReplayTrade } from "./types";

const HOLD = 8;

export function replaySymbol(symbol: string, bars: Bar[], sleeve: number = RISK.maxNotional): ReplayBook {
  const lines: ReplayTrade[] = [];
  if (bars.length < 80) {
    return emptyBook(symbol);
  }
  let cash = sleeve;
  let peak = sleeve;
  let maxDd = 0;
  let i = 60;
  while (i < bars.length - 1) {
    const slice = bars.slice(0, i + 1);
    const c = bcConfluence(slice, symbol);
    const next = bars[i + 1];
    if (!c || !next) {
      i++;
      continue;
    }
    const long =
      (c.signal === "LONG_SETUP" || c.score >= 55) &&
      c.mas.fastVsSlow === "bull" &&
      c.ind.macd.hist > 0 &&
      c.ind.rsi < 72 &&
      c.regime !== "HIGH VOL";
    if (!long) {
      i++;
      continue;
    }
    const entry = next.o || next.c;
    const shares = entry > 0 ? Math.floor((Math.min(sleeve, cash) / entry) * 1e6) / 1e6 : 0;
    if (shares <= 0) {
      i++;
      continue;
    }
    const stop = entry - c.atr * RISK.atrStopMult;
    const target = entry + c.atr * RISK.atrTargetMult;
    let exit = bars[bars.length - 1]!.c;
    let why = "Session end";
    let held = 1;
    let j = i + 1;
    const lastJ = Math.min(bars.length - 1, i + HOLD);
    for (; j <= lastJ; j++) {
      const b = bars[j]!;
      held = j - i;
      if (b.l <= stop) {
        exit = stop;
        why = "Stop";
        break;
      }
      if (b.h >= target) {
        exit = target;
        why = "Target";
        break;
      }
      exit = b.c;
      why = j === lastJ ? "Time" : why;
    }
    const slipIn = entry * 1.0005;
    const slipOut = exit * 0.9995;
    const pnl = (slipOut - slipIn) * shares;
    cash += pnl;
    peak = Math.max(peak, cash);
    maxDd = Math.max(maxDd, peak - cash);
    lines.push({
      symbol,
      entry: Math.round(slipIn * 100) / 100,
      exit: Math.round(slipOut * 100) / 100,
      shares,
      pnl: Math.round(pnl * 100) / 100,
      barsHeld: held,
      why,
    });
    i = j + 1;
  }
  const wins = lines.filter((t) => t.pnl > 0).length;
  const pnl = lines.reduce((s, t) => s + t.pnl, 0);
  return {
    start: sleeve,
    end: Math.round((sleeve + pnl) * 100) / 100,
    trades: lines.length,
    wins,
    pnl: Math.round(pnl * 100) / 100,
    maxDd: Math.round(maxDd * 100) / 100,
    symbols: [symbol],
    lines: lines.slice(-12),
    asOf: new Date(bars[bars.length - 1]!.t).toISOString(),
  };
}

export function mergeReplay(books: ReplayBook[]): ReplayBook {
  const lines = books.flatMap((b) => b.lines);
  const pnl = books.reduce((s, b) => s + b.pnl, 0);
  const start = books.reduce((s, b) => s + b.start, 0) || RISK.sleeve;
  const trades = books.reduce((s, b) => s + b.trades, 0);
  const wins = books.reduce((s, b) => s + b.wins, 0);
  const maxDd = Math.max(0, ...books.map((b) => b.maxDd));
  return {
    start,
    end: Math.round((start + pnl) * 100) / 100,
    trades,
    wins,
    pnl: Math.round(pnl * 100) / 100,
    maxDd,
    symbols: books.map((b) => b.symbols[0] ?? "").filter(Boolean),
    lines: lines.slice(-20),
    asOf: books[0]?.asOf ?? new Date().toISOString(),
  };
}

function emptyBook(symbol: string): ReplayBook {
  return {
    start: RISK.maxNotional,
    end: RISK.maxNotional,
    trades: 0,
    wins: 0,
    pnl: 0,
    maxDd: 0,
    symbols: [symbol],
    lines: [],
    asOf: new Date().toISOString(),
  };
}
