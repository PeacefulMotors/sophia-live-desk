import { sessionState } from "@/lib/sophia/session";
import type { LiveQuote } from "@/lib/sophia/types";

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

const UA = "Mozilla/5.0 SOPHIA-Live-Desk/1.6";
const HEADERS = {
  "User-Agent": UA,
  Accept: "application/json",
  Origin: "https://www.nasdaq.com",
  Referer: "https://www.nasdaq.com/",
};

let cache: { at: number; rows: ListedRow[]; quotes: LiveQuote[] } | null = null;
const TTL = 45_000;

function sessionLabel(): LiveQuote["session"] {
  const s = sessionState();
  if (s.phase === "open") return "rth";
  if (s.phase === "preopen") return "pre";
  if (s.phase === "closed") return "post";
  return "closed";
}

function num(v: unknown): number {
  if (v == null) return 0;
  return Number(String(v).replace(/[$,+%,]/g, "")) || 0;
}

function cleanSymbol(raw: string): string | null {
  const s = raw.toUpperCase().trim().replace(/\//g, ".");
  if (!/^[A-Z][A-Z0-9.]{0,7}$/.test(s)) return null;
  return s;
}

function isWarrant(symbol: string) {
  return /W$|WS$|WT$|WW$/.test(symbol);
}

function toQuote(row: ListedRow): LiveQuote {
  const rthClose = row.changePct ? row.last / (1 + row.changePct / 100) : row.last;
  const asOf = new Date().toISOString();
  return {
    symbol: row.symbol,
    last: row.last,
    rthClose,
    changePct: row.changePct,
    asOf,
    session: sessionLabel(),
    source: "nasdaq",
    kind: row.kind,
    volume: row.volume,
    name: row.name,
    sector: row.sector,
    listed: true,
  };
}

function extractRows(body: unknown): Record<string, unknown>[] {
  const d = body as Record<string, unknown>;
  const data = (d?.data ?? d) as Record<string, unknown>;
  const nested = data?.data as Record<string, unknown> | unknown[] | undefined;
  const records = data?.records as Record<string, unknown> | undefined;
  const recData = records?.data as Record<string, unknown> | undefined;
  const table = data?.table as Record<string, unknown> | undefined;
  const nestedObj = nested && !Array.isArray(nested) ? nested : undefined;
  const rows =
    (Array.isArray(data?.rows) && data.rows) ||
    (Array.isArray(nestedObj?.rows) && nestedObj.rows) ||
    (Array.isArray(nested) && nested) ||
    (Array.isArray(recData?.rows) && recData.rows) ||
    (Array.isArray(table?.rows) && table.rows) ||
    [];
  return rows as Record<string, unknown>[];
}

async function fetchJson(url: string): Promise<unknown> {
  const res = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`Nasdaq listed ${res.status}`);
  return res.json();
}

function fromStock(raw: Record<string, unknown>): ListedRow | null {
  const symbol = cleanSymbol(String(raw.symbol ?? ""));
  if (!symbol) return null;
  const last = num(raw.lastsale ?? raw.lastSalePrice);
  if (last <= 0) return null;
  return {
    symbol,
    name: String(raw.name ?? raw.companyName ?? ""),
    last,
    changePct: num(raw.pctchange ?? raw.percentageChange),
    volume: num(raw.volume),
    marketCap: num(raw.marketCap),
    sector: String(raw.sector ?? ""),
    kind: "equity",
  };
}

function fromEtf(raw: Record<string, unknown>): ListedRow | null {
  const symbol = cleanSymbol(String(raw.symbol ?? ""));
  if (!symbol) return null;
  const last = num(raw.lastSalePrice ?? raw.lastsale);
  if (last <= 0) return null;
  return {
    symbol,
    name: String(raw.companyName ?? raw.name ?? ""),
    last,
    changePct: num(raw.percentageChange ?? raw.pctchange),
    volume: num(raw.volume),
    marketCap: 0,
    sector: "ETF",
    kind: "etf",
  };
}

export async function fetchListedTape(): Promise<{
  rows: ListedRow[];
  quotes: LiveQuote[];
  count: number;
}> {
  if (cache && Date.now() - cache.at < TTL) return { rows: cache.rows, quotes: cache.quotes, count: cache.rows.length };

  const [stocksBody, etfBody] = await Promise.all([
    fetchJson("https://api.nasdaq.com/api/screener/stocks?tableonly=true&limit=10000&offset=0&download=true"),
    fetchJson("https://api.nasdaq.com/api/screener/etf?tableonly=true&limit=10000&download=true").catch(() => null),
  ]);

  const by = new Map<string, ListedRow>();
  for (const raw of extractRows(stocksBody)) {
    const row = fromStock(raw);
    if (row) by.set(row.symbol, row);
  }
  for (const raw of extractRows(etfBody)) {
    const row = fromEtf(raw);
    if (!row) continue;
    const prev = by.get(row.symbol);
    if (!prev) by.set(row.symbol, row);
    else if (!prev.volume && row.kind === "etf") by.set(row.symbol, { ...prev, kind: "etf", sector: prev.sector || "ETF" });
  }

  const rows = [...by.values()];
  const quotes = rows.map(toQuote);
  cache = { at: Date.now(), rows, quotes };
  return { rows, quotes, count: rows.length };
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
