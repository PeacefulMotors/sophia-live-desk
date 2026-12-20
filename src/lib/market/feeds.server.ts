// One entry point for prices, bars and option chains. Alpaca (licensed) is primary. Legacy public-page sources
// (Yahoo, CNBC, Nasdaq) back it up, and are labelled legacy because their terms bar automated use.
import type { Bar, LiveQuote } from "@/lib/sophia/types";
import type { Chain, OptionQuote } from "@/lib/sophia/engine/strategies";
import * as alpaca from "./alpaca.server";
import { mergeChains } from "./chain.merge";
import { legacyEnabled } from "./licensed";

const yahoo = () => import("./yahoo.server");

export async function fetchDailyBars(symbol: string): Promise<Bar[]> {
  if (alpaca.alpacaConfigured()) {
    const b = await alpaca.fetchDailyBars(symbol).catch(() => [] as Bar[]);
    if (b.length >= 60) return b;
  }
  if (!legacyEnabled()) return [];
  return (await yahoo()).fetchDailyBars(symbol);
}

export async function fetchFiveMinBars(symbol: string): Promise<Bar[]> {
  if (alpaca.alpacaConfigured()) {
    const b = await alpaca.fetchFiveMinBars(symbol).catch(() => [] as Bar[]);
    if (b.length) return b;
  }
  if (!legacyEnabled()) return [];
  return (await yahoo()).fetchFiveMinBars(symbol);
}

export async function fetchLiveQuotes(symbols: string[]): Promise<LiveQuote[]> {
  const a = alpaca.alpacaConfigured() ? await alpaca.fetchLiveQuotes(symbols).catch(() => [] as LiveQuote[]) : [];
  const have = new Set(a.map((q) => q.symbol));
  const need = symbols.filter((s) => !have.has(s.toUpperCase()));
  if (!need.length || !legacyEnabled()) return a;
  const y = await (await yahoo()).fetchLiveQuotes(need).catch(() => [] as LiveQuote[]);
  return [...a, ...y];
}

export async function fetchLiveQuote(symbol: string): Promise<LiveQuote> {
  const [q] = await fetchLiveQuotes([symbol]);
  if (!q) throw new Error(`No live quote for ${symbol}`);
  return q;
}

type YOpt = { strike?: number; bid?: number; ask?: number; openInterest?: number; impliedVolatility?: number };

/** Yahoo public options page (legacy, terms-risk). Same 21-45 DTE expiry rule as the Alpaca chain. */
async function yahooChain(symbol: string): Promise<Chain | undefined> {
  try {
    const base = `https://query2.finance.yahoo.com/v7/finance/options/${encodeURIComponent(symbol)}`;
    const head = await fetch(base, { headers: { "User-Agent": "Mozilla/5.0" }, signal: AbortSignal.timeout(6000) });
    if (!head.ok) return undefined;
    const j = (await head.json()) as { optionChain?: { result?: { expirationDates?: number[] }[] } };
    const exps = j.optionChain?.result?.[0]?.expirationDates ?? [];
    const now = Date.now() / 1000;
    const exp = exps.find((e) => e - now >= 21 * 86400 && e - now <= 45 * 86400) ?? exps.find((e) => e - now >= 14 * 86400);
    if (!exp) return undefined;
    const res = await fetch(`${base}?date=${exp}`, { headers: { "User-Agent": "Mozilla/5.0" }, signal: AbortSignal.timeout(6000) });
    if (!res.ok) return undefined;
    const b = (await res.json()) as { optionChain?: { result?: { options?: { calls?: YOpt[]; puts?: YOpt[] }[] }[] } };
    const o = b.optionChain?.result?.[0]?.options?.[0];
    const map = (xs: YOpt[] = []): OptionQuote[] =>
      xs.filter((x) => x.strike && (x.bid ?? 0) > 0 && (x.ask ?? 0) >= (x.bid ?? 0)).map((x) => ({ strike: x.strike!, bid: x.bid!, ask: x.ask!, oi: x.openInterest, iv: x.impliedVolatility }));
    const calls = map(o?.calls);
    const puts = map(o?.puts);
    if (calls.length < 3 || puts.length < 3) return undefined;
    return { expiry: new Date(exp * 1000).toISOString().slice(0, 10), dte: Math.round((exp - now) / 86400), calls, puts };
  } catch {
    return undefined;
  }
}

/** Best chain available: Alpaca + Yahoo merged when they share an expiry (cross-checked strikes), else whichever has more. */
export async function fetchChain(symbol: string): Promise<Chain | undefined> {
  const [a, y] = await Promise.all([
    alpaca.alpacaConfigured() ? alpaca.fetchOptionChain(symbol).catch(() => undefined) : Promise.resolve(undefined),
    legacyEnabled() ? yahooChain(symbol) : Promise.resolve(undefined),
  ]);
  return mergeChains(a, y);
}
