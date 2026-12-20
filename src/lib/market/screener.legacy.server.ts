import { sessionState } from "@/lib/sophia/session";
import type { LiveQuote } from "@/lib/sophia/types";
import type { ListedRow } from "./screener.server";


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

export async function fetchLegacyListedTape(): Promise<{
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

