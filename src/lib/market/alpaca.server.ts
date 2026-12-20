// Alpaca Market Data (free Basic plan: real-time IEX, 15-min-delayed SIP via REST, indicative options).
// Licensed for personal use with an Alpaca account; keys live in env vars only.
import { sessionState } from "@/lib/sophia/session";
import type { Bar, LiveQuote } from "@/lib/sophia/types";
import type { Chain } from "@/lib/sophia/engine/strategies";
import { isCashIndex } from "@/lib/market/symbols";
import { licensedFetch } from "./licensed";
import { buildChain, parseBars, parseSnapshots, pickExpiry, snapshotVolumes, type OptContract } from "./alpaca.parse";

const DATA = "https://data.alpaca.markets";
const TRADING = "https://paper-api.alpaca.markets";

function keys() {
  const id = process.env.ALPACA_KEY_ID;
  const secret = process.env.ALPACA_SECRET_KEY;
  if (!id || !secret) throw new Error("Alpaca keys missing: set ALPACA_KEY_ID and ALPACA_SECRET_KEY in Netlify env vars");
  return { "APCA-API-KEY-ID": id, "APCA-API-SECRET-KEY": secret };
}

async function get(url: string): Promise<unknown> {
  const res = await licensedFetch(url, { headers: keys() });
  if (!res.ok) throw new Error(`alpaca ${res.status}`);
  return res.json();
}

function sessionLabel(): LiveQuote["session"] {
  const s = sessionState();
  if (s.phase === "open") return "rth";
  if (s.phase === "preopen") return "pre";
  if (s.phase === "closed") return "post";
  return "closed";
}

const barCache = new Map<string, { at: number; bars: Bar[] }>();

export function alpacaConfigured() {
  return !!(process.env.ALPACA_KEY_ID && process.env.ALPACA_SECRET_KEY);
}

export async function fetchLiveQuotesWithVolume(symbols: string[]): Promise<{ quotes: LiveQuote[]; volume: Map<string, number> }> {
  const eq = [...new Set(symbols.filter((s) => !isCashIndex(s) && !s.includes("-")))];
  const quotes: LiveQuote[] = [];
  const volume = new Map<string, number>();
  for (let i = 0; i < eq.length; i += 100) {
    const chunk = eq.slice(i, i + 100);
    const body = await get(`${DATA}/v2/stocks/snapshots?symbols=${encodeURIComponent(chunk.join(","))}&feed=iex`);
    quotes.push(...parseSnapshots(body, sessionLabel(), new Date().toISOString()));
    for (const [k, v] of snapshotVolumes(body)) volume.set(k, v);
  }
  return { quotes, volume };
}

export async function fetchLiveQuotes(symbols: string[]): Promise<LiveQuote[]> {
  const eq = [...new Set(symbols.filter((s) => !isCashIndex(s) && !s.includes("-")))];
  const out: LiveQuote[] = [];
  for (let i = 0; i < eq.length; i += 100) {
    const chunk = eq.slice(i, i + 100);
    const body = await get(`${DATA}/v2/stocks/snapshots?symbols=${encodeURIComponent(chunk.join(","))}&feed=iex`);
    out.push(...parseSnapshots(body, sessionLabel(), new Date().toISOString()));
  }
  return out;
}

export async function fetchLiveQuote(symbol: string): Promise<LiveQuote> {
  const [q] = await fetchLiveQuotes([symbol]);
  if (!q) throw new Error(`No live quote for ${symbol}`);
  return q;
}

async function bars(symbol: string, timeframe: string, days: number, limit: number): Promise<Bar[]> {
  const key = `${symbol}:${timeframe}`;
  const hit = barCache.get(key);
  if (hit && Date.now() - hit.at < (timeframe === "1Day" ? 5 * 60_000 : 60_000)) return hit.bars;
  const start = new Date(Date.now() - days * 86_400_000).toISOString();
  const body = await get(`${DATA}/v2/stocks/bars?symbols=${encodeURIComponent(symbol)}&timeframe=${timeframe}&start=${encodeURIComponent(start)}&limit=${limit}&adjustment=split&feed=iex`);
  const out = parseBars(body, symbol);
  barCache.set(key, { at: Date.now(), bars: out });
  return out;
}

export const fetchDailyBars = (symbol: string) => bars(symbol, "1Day", 400, 400);
export const fetchFiveMinBars = (symbol: string) => bars(symbol, "5Min", 6, 1000);

/** Option chain for a ~21-45 DTE expiry. Indicative quotes: scan only. */
export async function fetchOptionChain(symbol: string): Promise<Chain | undefined> {
  const now = Date.now();
  const lo = new Date(now + 14 * 86_400_000).toISOString().slice(0, 10);
  const hi = new Date(now + 50 * 86_400_000).toISOString().slice(0, 10);
  const meta = (await get(`${TRADING}/v2/options/contracts?underlying_symbols=${encodeURIComponent(symbol)}&expiration_date_gte=${lo}&expiration_date_lte=${hi}&status=active&limit=1000`)) as { option_contracts?: OptContract[] };
  const contracts = meta.option_contracts ?? [];
  const expiry = pickExpiry(contracts, now);
  if (!expiry) return undefined;
  const snaps = await get(`${DATA}/v1beta1/options/snapshots/${encodeURIComponent(symbol)}?feed=indicative&expiration_date=${expiry}&limit=1000`);
  return buildChain(expiry, contracts, snaps, now);
}
