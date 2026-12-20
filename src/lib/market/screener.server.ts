import { ACTIVE_NAMES, LIQUID_ETFS, MEGA_CAPS, OPTIONS_UNDERLYINGS, SECTOR_ETFS, WATCHLIST } from "@/lib/sophia/universe";
import type { LiveQuote } from "@/lib/sophia/types";
import { alpacaConfigured, fetchLiveQuotesWithVolume } from "./alpaca.server";

export type ListedRow = {
  symbol: string;
  name: string;
  last: number;
  changePct: number;
  volume: number;
  marketCap: number;
  sector: string;
  kind: "etf" | "equity";
};

// Whole-market scan, license-clean: the universe is SOPHIA's own optionable list (universe.ts),
// priced by Alpaca's free market data. No scraped Nasdaq/Yahoo screener. Rows are ranked later by funnel().
let cache: { at: number; rows: ListedRow[]; quotes: LiveQuote[] } | null = null;
const TTL = 45_000;

function uniq(xs: readonly string[]) {
  return [...new Set(xs.map((s) => s.toUpperCase()).filter((s) => /^[A-Z][A-Z.]{0,5}$/.test(s)))];
}

export async function fetchListedTape(): Promise<{ rows: ListedRow[]; quotes: LiveQuote[]; count: number }> {
  if (cache && Date.now() - cache.at < TTL) return { rows: cache.rows, quotes: cache.quotes, count: cache.rows.length };
  if (!alpacaConfigured()) return { rows: [], quotes: [], count: 0 };
  const universe = uniq([...OPTIONS_UNDERLYINGS, ...WATCHLIST, ...SECTOR_ETFS, ...MEGA_CAPS, ...ACTIVE_NAMES]);
  const { quotes, volume } = await fetchLiveQuotesWithVolume(universe);
  const rows: ListedRow[] = quotes.map((q) => ({
    symbol: q.symbol,
    name: q.symbol,
    last: q.last,
    changePct: q.changePct,
    // IEX-only volume understates consolidated volume, so thresholds in pickMarketScan are scaled for it.
    volume: (volume.get(q.symbol) ?? 0) * 10,
    marketCap: 0,
    sector: LIQUID_ETFS.has(q.symbol) ? "ETF" : "",
    kind: LIQUID_ETFS.has(q.symbol) ? "etf" : "equity",
  }));
  cache = { at: Date.now(), rows, quotes };
  return { rows, quotes, count: rows.length };
}

function isWarrant(symbol: string) {
  return /W$|WS$|WT$|WW$/.test(symbol);
}

export function pickMarketScan(rows: ListedRow[], n = 120): string[] {
  const tradable = rows.filter((r) => {
    if (isWarrant(r.symbol)) return false;
    if (r.last < 2 || r.last > 800) return false;
    if (r.kind === "equity" && r.volume < 250_000) return false;
    if (r.kind === "equity" && r.marketCap > 0 && r.marketCap < 80_000_000) return false;
    return true;
  });
  const gainers = tradable.filter((r) => r.changePct >= 1.2).sort((a, b) => b.changePct - a.changePct);
  const movers = [...tradable].sort((a, b) => Math.abs(b.changePct) - Math.abs(a.changePct));
  const volume = [...tradable].sort((a, b) => b.volume - a.volume);
  const etfGain = tradable.filter((r) => r.kind === "etf" && r.changePct >= 0.6).sort((a, b) => b.changePct - a.changePct);
  const out: string[] = [];
  const seen = new Set<string>();
  const push = (sym: string) => {
    if (seen.has(sym) || out.length >= n) return;
    seen.add(sym);
    out.push(sym);
  };
  for (const r of gainers.slice(0, 50)) push(r.symbol);
  for (const r of etfGain.slice(0, 25)) push(r.symbol);
  for (const r of movers.slice(0, 40)) push(r.symbol);
  for (const r of volume.slice(0, 30)) push(r.symbol);
  return out;
}
