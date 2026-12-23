import { isCashIndex, isPlausibleIndexLast, normalizeIndexLast, yahooSymbol } from "@/lib/market/symbols";
import { sessionState } from "@/lib/sophia/session";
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

/** Yahoo only. Screens use fetchDailyBars in chain.server.ts, which adds the backups. */
export async function fetchYahooBars(symbol: string, range: "1y" | "2y" = "1y"): Promise<Bar[]> {
  const cacheKey = `${range}:${symbol}`;
  const hit = barCache.get(cacheKey);
  if (hit && Date.now() - hit.at < 5 * 60 * 1000) return hit.bars;

  const y = yahooSymbol(symbol);
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(y)}?range=${range}&interval=1d&events=div%7Csplit`;
  const res = await fetch(url, {
    headers: { "User-Agent": UA },
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`Market data ${symbol} ${res.status}`);
  const body = (await res.json()) as YahooChart;
  const bars = barsFrom(body);
  barCache.set(cacheKey, { at: Date.now(), bars });
  return bars;
}

/** The last 7 days of 1 minute regular-session bars, the most Yahoo gives for free. It rejects interval=3m. */
export async function fetchYahooMinuteBars(symbol: string): Promise<Bar[]> {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(yahooSymbol(symbol))}?range=7d&interval=1m&includePrePost=false`;
  const res = await fetch(url, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(9000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  // The newest row can carry the seconds of the last trade; snap it to its minute.
  return barsFrom((await res.json()) as YahooChart).map((b) => ({ ...b, t: Math.floor(b.t / 60_000) * 60_000 }));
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

type SparkBody = {
  spark?: { result?: { symbol: string; response?: { timestamp?: number[]; meta?: { regularMarketPrice?: number; regularMarketTime?: number; previousClose?: number; chartPreviousClose?: number }; indicators?: { quote?: { close?: (number | null)[] }[] } }[] }[] };
};

/** Many quotes in few calls. Symbols Yahoo does not answer for are left out, never filled from the old snapshot. */
export async function fetchYahooBatch(symbols: string[]): Promise<LiveQuote[]> {
  const now = Date.now();
  const out: LiveQuote[] = [];
  const need: string[] = [];
  for (const s of new Set(symbols)) {
    const hit = quoteCache.get(`batch:${s}`);
    if (hit && now - hit.at < 12_000) out.push(hit.quote);
    else need.push(s);
  }
  const chunks: string[][] = [];
  for (let i = 0; i < need.length; i += 20) chunks.push(need.slice(i, i + 20));
  let lastError: unknown = null;
  for (let i = 0; i < chunks.length; i += 4) {
    const settled = await Promise.allSettled(
      chunks.slice(i, i + 4).map(async (chunk) => {
        const list = chunk.map((s) => encodeURIComponent(yahooSymbol(s))).join(",");
        const res = await fetch(`https://query1.finance.yahoo.com/v7/finance/spark?symbols=${list}&range=1d&interval=5m&includePrePost=true`, {
          headers: { "User-Agent": UA },
          signal: AbortSignal.timeout(8000),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const body = (await res.json()) as SparkBody;
        const by = new Map(body.spark?.result?.map((x) => [x.symbol, x.response?.[0]]));
        return chunk.flatMap((symbol) => {
          const r = by.get(yahooSymbol(symbol));
          const closes = r?.indicators?.quote?.[0]?.close ?? [];
          let i2 = closes.length - 1;
          while (i2 >= 0 && closes[i2] == null) i2--;
          const raw = (i2 >= 0 ? closes[i2] : r?.meta?.regularMarketPrice) ?? 0;
          const last = normalizeIndexLast(symbol, raw);
          const prev = normalizeIndexLast(symbol, r?.meta?.previousClose ?? r?.meta?.chartPreviousClose ?? 0);
          const stamp = i2 >= 0 ? r?.timestamp?.[i2] : r?.meta?.regularMarketTime;
          if (!(last > 0) || !stamp || (isCashIndex(symbol) && !isPlausibleIndexLast(symbol, last))) return [];
          const asOf = new Date(stamp * 1000).toISOString();
          const quote: LiveQuote = {
            symbol,
            last,
            rthClose: prev || last,
            changePct: prev ? ((last - prev) / prev) * 100 : 0,
            asOf,
            session: sessionLabel(),
            source: "yahoo",
            sources: [{ source: "yahoo", last, asOf }],
            kind: kindOf(symbol),
          };
          quoteCache.set(`batch:${symbol}`, { at: Date.now(), quote });
          return [quote];
        });
      }),
    );
    for (const s of settled) {
      if (s.status === "fulfilled") out.push(...s.value);
      else lastError = s.reason;
    }
  }
  if (!out.length && lastError) throw lastError;
  return out;
}
