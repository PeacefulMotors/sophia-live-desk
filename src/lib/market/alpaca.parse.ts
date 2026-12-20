// Pure parsers for Alpaca Market Data responses (no network, no framework imports).
import type { Bar, LiveQuote } from "../sophia/types";
import type { Chain, OptionQuote } from "../sophia/engine/strategies";

type Obj = Record<string, unknown>;
const num = (v: unknown): number => (typeof v === "number" ? v : typeof v === "string" ? Number(v) || 0 : 0);
const obj = (v: unknown): Obj => (v && typeof v === "object" ? (v as Obj) : {});

/** GET /v2/stocks/snapshots?symbols=..&feed=iex  (body is keyed by symbol, or wrapped in {snapshots}) */
export function parseSnapshots(body: unknown, session: LiveQuote["session"], nowIso: string): LiveQuote[] {
  const root = obj(body);
  const map = obj(root.snapshots ?? root);
  const out: LiveQuote[] = [];
  for (const [symbol, raw] of Object.entries(map)) {
    const s = obj(raw);
    const trade = obj(s.latestTrade);
    const quote = obj(s.latestQuote);
    const daily = obj(s.dailyBar);
    const prev = obj(s.prevDailyBar);
    const last = num(trade.p) || num(daily.c);
    if (last <= 0) continue;
    const rthClose = num(prev.c) || num(daily.o) || last;
    const bid = num(quote.bp) || undefined;
    const ask = num(quote.ap) || undefined;
    const asOf = typeof trade.t === "string" ? trade.t : nowIso;
    out.push({
      symbol,
      last,
      rthClose,
      changePct: rthClose ? ((last - rthClose) / rthClose) * 100 : 0,
      bid,
      ask,
      asOf,
      session,
      source: "alpaca",
      sources: [{ source: "alpaca", last, asOf }],
    });
  }
  return out;
}

/** Today's share volume per symbol from the same snapshot body (dailyBar.v), used for liquidity ranking. */
export function snapshotVolumes(body: unknown): Map<string, number> {
  const root = obj(body);
  const map = obj(root.snapshots ?? root);
  const out = new Map<string, number>();
  for (const [symbol, raw] of Object.entries(map)) {
    const v = num(obj(obj(raw).dailyBar).v) || num(obj(obj(raw).prevDailyBar).v);
    if (v > 0) out.set(symbol, v);
  }
  return out;
}

/** GET /v2/stocks/bars?symbols=SPY&timeframe=1Day  -> { bars: { SPY: [{t,o,h,l,c,v}] } } */
export function parseBars(body: unknown, symbol: string): Bar[] {
  const rows = obj(obj(body).bars)[symbol];
  if (!Array.isArray(rows)) return [];
  const out: Bar[] = [];
  for (const r of rows) {
    const b = obj(r);
    const t = Date.parse(String(b.t));
    if (!Number.isFinite(t) || !num(b.o) || !num(b.h) || !num(b.l) || !num(b.c)) continue;
    out.push({ t, o: num(b.o), h: num(b.h), l: num(b.l), c: num(b.c), v: num(b.v) });
  }
  return out;
}

export type OptContract = { symbol: string; expiration_date: string; strike_price: string | number; type: "call" | "put"; open_interest?: string | number | null };

/** Pick the expiry nearest the target DTE window. */
export function pickExpiry(contracts: OptContract[], nowMs: number, min = 21, max = 45): string | undefined {
  const dtes = [...new Set(contracts.map((c) => c.expiration_date))].map((e) => ({ e, dte: Math.round((Date.parse(`${e}T21:00:00Z`) - nowMs) / 86_400_000) })).sort((a, b) => a.dte - b.dte);
  return (dtes.find((x) => x.dte >= min && x.dte <= max) ?? dtes.find((x) => x.dte >= 14))?.e;
}

/**
 * Build a Chain for one expiry from contract metadata (strike, type, open interest) plus
 * option snapshots keyed by OCC symbol (quotes, implied vol). Alpaca's free options feed is
 * "indicative", so a chain from here is for SCANNING only; the order path re-checks with IBKR.
 */
export function buildChain(expiry: string, contracts: OptContract[], snaps: unknown, nowMs: number): Chain | undefined {
  const sm = obj(obj(snaps).snapshots ?? snaps);
  const calls: OptionQuote[] = [];
  const puts: OptionQuote[] = [];
  for (const c of contracts) {
    if (c.expiration_date !== expiry) continue;
    const s = obj(sm[c.symbol]);
    const q = obj(s.latestQuote);
    const bid = num(q.bp);
    const ask = num(q.ap);
    if (bid <= 0 || ask < bid) continue;
    const oi = num(c.open_interest);
    const iv = num(s.impliedVolatility);
    const row: OptionQuote = { strike: num(c.strike_price), bid, ask, oi: oi || undefined, iv: iv || undefined };
    (c.type === "call" ? calls : puts).push(row);
  }
  if (calls.length < 3 || puts.length < 3) return undefined;
  calls.sort((a, b) => a.strike - b.strike);
  puts.sort((a, b) => a.strike - b.strike);
  return { expiry, dte: Math.round((Date.parse(`${expiry}T21:00:00Z`) - nowMs) / 86_400_000), calls, puts };
}
