import type { LiveQuote } from "@/lib/sophia/types";
import { LIQUID_ETFS } from "@/lib/sophia/types";
import { sessionState } from "@/lib/sophia/session";

type NasdaqBody = {
  data?: {
    primaryData?: {
      lastSalePrice?: string;
      lastTradeTimestamp?: string;
      bidPrice?: string;
      askPrice?: string;
    };
    secondaryData?: { lastSalePrice?: string };
    assetClass?: string;
  };
  status?: { rCode?: number };
};

const cache = new Map<string, { at: number; quote: LiveQuote }>();

function sessionLabel(): LiveQuote["session"] {
  const s = sessionState();
  if (s.phase === "open") return "rth";
  if (s.phase === "preopen") return "pre";
  if (s.phase === "closed") return "post";
  return "closed";
}

function num(v: string | undefined): number {
  if (!v) return 0;
  return Number(String(v).replace(/[$,+%,]/g, "")) || 0;
}

async function one(symbol: string, assetclass: string): Promise<LiveQuote | null> {
  const url = `https://api.nasdaq.com/api/quote/${encodeURIComponent(symbol)}/info?assetclass=${assetclass}`;
  const res = await fetch(url, {
    headers: {
      "User-Agent": "Mozilla/5.0 SOPHIA-Live-Desk/1.2",
      Accept: "application/json",
    },
    signal: AbortSignal.timeout(7000),
  });
  if (!res.ok) return null;
  const body = (await res.json()) as NasdaqBody;
  if (body.status?.rCode && body.status.rCode !== 200) return null;
  const last = num(body.data?.primaryData?.lastSalePrice);
  const rthClose = num(body.data?.secondaryData?.lastSalePrice) || last;
  if (!last) return null;
  const asOf = new Date().toISOString();
  const bid = num(body.data?.primaryData?.bidPrice) || undefined;
  const ask = num(body.data?.primaryData?.askPrice) || undefined;
  return {
    symbol,
    last,
    rthClose,
    changePct: rthClose ? ((last - rthClose) / rthClose) * 100 : 0,
    bid,
    ask,
    asOf,
    session: sessionLabel(),
    source: "nasdaq",
    sources: [{ source: "nasdaq", last, asOf }],
  };
}

export async function fetchNasdaqQuote(symbol: string): Promise<LiveQuote | null> {
  const hit = cache.get(symbol);
  if (hit && Date.now() - hit.at < 20_000) return hit.quote;
  const first = LIQUID_ETFS.has(symbol) ? "etf" : "stocks";
  const second = first === "etf" ? "stocks" : "etf";
  const quote = (await one(symbol, first)) ?? (await one(symbol, second));
  if (!quote) return null;
  cache.set(symbol, { at: Date.now(), quote });
  return quote;
}

export async function fetchNasdaqQuotes(symbols: string[]): Promise<LiveQuote[]> {
  const out: LiveQuote[] = [];
  for (let i = 0; i < symbols.length; i += 5) {
    const chunk = symbols.slice(i, i + 5);
    const settled = await Promise.allSettled(chunk.map(fetchNasdaqQuote));
    for (const s of settled) if (s.status === "fulfilled" && s.value) out.push(s.value);
  }
  return out;
}
