import { fromVendorSymbol, isCashIndex, isPlausibleIndexLast, normalizeIndexLast, yahooSymbol } from "@/lib/market/symbols";
import { sessionState } from "@/lib/sophia/session";
import { SNAPSHOT_QUOTES } from "@/lib/sophia/snapshot";
import type { Bar, LiveQuote } from "@/lib/sophia/types";

type YahooChart = {
  chart?: {
    result?: Array<{
      meta?: {
        symbol?: string;
        regularMarketPrice?: number;
        chartPreviousClose?: number;
        previousClose?: number;
        preMarketPrice?: number;
        postMarketPrice?: number;
      };
      timestamp?: number[];
      indicators?: {
        quote?: Array<{
          open?: (number | null)[];
          high?: (number | null)[];
          low?: (number | null)[];
          close?: (number | null)[];
          volume?: (number | null)[];
        }>;
      };
    }>;
    error?: { description?: string };
  };
};

const barCache = new Map<string, { at: number; bars: Bar[] }>();
const fiveCache = new Map<string, { at: number; bars: Bar[] }>();
const quoteCache = new Map<string, { at: number; quote: LiveQuote }>();

const UA = "Mozilla/5.0 SOPHIA-Live-Desk/1.5";

function sessionLabel(): LiveQuote["session"] {
  const s = sessionState();
  if (s.phase === "open") return "rth";
  if (s.phase === "preopen") return "pre";
  if (s.phase === "closed") return "post";
  return "closed";
}

function kindOf(symbol: string): LiveQuote["kind"] {
  if (isCashIndex(symbol)) {
    if (symbol === "TNX") return "yield";
    if (symbol === "DXY") return "fx";
    return "index";
  }
  return undefined;
}

function barsFrom(body: YahooChart): Bar[] {
  const result = body.chart?.result?.[0];
  const ts = result?.timestamp ?? [];
  const q = result?.indicators?.quote?.[0];
  const bars: Bar[] = [];
  for (let i = 0; i < ts.length; i++) {
    const o = q?.open?.[i];
    const h = q?.high?.[i];
    const l = q?.low?.[i];
    const c = q?.close?.[i];
    const v = q?.volume?.[i];
    if (o == null || h == null || l == null || c == null) continue;
    bars.push({ t: (ts[i] ?? 0) * 1000, o, h, l, c, v: v ?? 0 });
  }
  return bars;
}

export async function fetchDailyBars(symbol: string): Promise<Bar[]> {
  const hit = barCache.get(symbol);
  if (hit && Date.now() - hit.at < 5 * 60 * 1000) return hit.bars;

  const y = yahooSymbol(symbol);
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(y)}?range=1y&interval=1d&events=div%7Csplit`;
  const res = await fetch(url, {
    headers: { "User-Agent": UA },
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`Market data ${symbol} ${res.status}`);
  const body = (await res.json()) as YahooChart;
  const bars = barsFrom(body);
  barCache.set(symbol, { at: Date.now(), bars });
  return bars;
}

export async function fetchFiveMinBars(symbol: string): Promise<Bar[]> {
  const hit = fiveCache.get(symbol);
  if (hit && Date.now() - hit.at < 60_000) return hit.bars;
  const y = yahooSymbol(symbol);
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(y)}?range=5d&interval=5m&includePrePost=true`;
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": UA },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) throw new Error(`5m ${res.status}`);
    const body = (await res.json()) as YahooChart;
    const bars = barsFrom(body);
    fiveCache.set(symbol, { at: Date.now(), bars });
    return bars;
  } catch {
    return [];
  }
}

export async function fetchLiveQuote(symbol: string): Promise<LiveQuote> {
  const hit = quoteCache.get(symbol);
  if (hit && Date.now() - hit.at < 12_000) return hit.quote;

  const seed = SNAPSHOT_QUOTES[symbol];
  const y = yahooSymbol(symbol);
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(y)}?range=1d&interval=1m&includePrePost=true`;
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": UA },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) throw new Error(`quote ${res.status}`);
    const body = (await res.json()) as YahooChart;
    const result = body.chart?.result?.[0];
    const meta = result?.meta ?? {};
    const closes = result?.indicators?.quote?.[0]?.close ?? [];
    const stamps = result?.timestamp ?? [];
    let last = 0;
    let lastT = 0;
    for (let i = closes.length - 1; i >= 0; i--) {
      const c = closes[i];
      if (c != null) {
        last = c;
        lastT = (stamps[i] ?? 0) * 1000;
        break;
      }
    }
    last = normalizeIndexLast(symbol, last);
    const rthRaw = meta.regularMarketPrice ?? seed?.rthClose ?? last;
    const rthClose = normalizeIndexLast(symbol, rthRaw);
    const pre = meta.preMarketPrice ? normalizeIndexLast(symbol, meta.preMarketPrice) : undefined;
    const post = meta.postMarketPrice ? normalizeIndexLast(symbol, meta.postMarketPrice) : undefined;
    if (!last) last = pre ?? post ?? rthClose;
    if (isCashIndex(symbol) && !isPlausibleIndexLast(symbol, last)) {
      if (seed && isPlausibleIndexLast(symbol, seed.last)) {
        return { ...seed, session: sessionLabel(), sources: seed.sources ?? [], kind: kindOf(symbol) };
      }
      throw new Error(`Implausible index last for ${symbol}`);
    }
    if (seed && Math.abs(last - rthClose) < 0.01 && Math.abs(seed.last - rthClose) > 0.01) {
      last = seed.last;
      lastT = Date.parse(seed.asOf);
    }
    const asOf = lastT ? new Date(lastT).toISOString() : new Date().toISOString();
    const quote: LiveQuote = {
      symbol: fromVendorSymbol(meta.symbol ?? symbol) === symbol ? symbol : symbol,
      last,
      rthClose,
      changePct: rthClose ? ((last - rthClose) / rthClose) * 100 : 0,
      asOf,
      session: sessionLabel(),
      source: "yahoo",
      sources: [{ source: "yahoo", last, asOf }],
      kind: kindOf(symbol),
    };
    quoteCache.set(symbol, { at: Date.now(), quote });
    return quote;
  } catch {
    if (seed) return { ...seed, session: sessionLabel(), sources: seed.sources ?? [], kind: kindOf(symbol) };
    throw new Error(`No live quote for ${symbol}`);
  }
}

export async function fetchLiveQuotes(symbols: string[]): Promise<LiveQuote[]> {
  const out: LiveQuote[] = [];
  for (let i = 0; i < symbols.length; i += 10) {
    const chunk = symbols.slice(i, i + 10);
    const settled = await Promise.allSettled(chunk.map(fetchLiveQuote));
    settled.forEach((s, idx) => {
      if (s.status === "fulfilled") out.push(s.value);
      else {
        const symbol = chunk[idx] ?? "";
        const seed = SNAPSHOT_QUOTES[symbol];
        if (seed) out.push({ ...seed, session: sessionLabel(), sources: seed.sources ?? [], kind: kindOf(symbol) });
      }
    });
  }
  return out;
}
