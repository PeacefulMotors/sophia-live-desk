/**
 * The desk's data entry points. Everything in the actions layer reads market data
 * from here, so the order in data-sources.ts applies to every screen.
 */
import { makeBudget, runChain, type Adapters, type Attempt } from "@/lib/sophia/data-sources";
import { sessionState } from "@/lib/sophia/session";
import { nasdaqChain, nasdaqHistory, makeTracker, yahooChain } from "@/lib/sophia/talos/sources.mjs";
import { LIQUID_ETFS, type Bar, type LiveQuote } from "@/lib/sophia/types";
import type { Chain, OptionQuote } from "@/lib/sophia/engine/strategies";
import { fetchCnbcQuotes } from "./cnbc.server";
import { fetchIexHistory, type IexDay } from "./iex.server";
import { finnhubFilings, fmpFundamentals, keyedBars, keyedQuotes, type Filing, type RawFundamentals, type RawQuote } from "./keyed.server";
import { fetchNasdaqQuote } from "./nasdaq.server";
import { secFilings, secFundamentals } from "./sec.server";
import { isCashIndex } from "./symbols";
import { fetchYahooBars, fetchYahooBatch } from "./yahoo.server";

const budget = makeBudget();

/** Indices and crypto pairs use Yahoo-only symbols, so no other vendor is asked for them. */
export const isListedTicker = (s: string) => /^[A-Z]{1,6}([.-][A-Z]{1,2})?$/.test(s) && !isCashIndex(s);

function session(): LiveQuote["session"] {
  const p = sessionState().phase;
  return p === "open" ? "rth" : p === "preopen" ? "pre" : p === "closed" ? "post" : "closed";
}

const fromRaw = (symbol: string, source: LiveQuote["source"], q: RawQuote | null): LiveQuote | null =>
  q && {
    symbol,
    last: q.last,
    rthClose: q.prevClose,
    changePct: ((q.last - q.prevClose) / q.prevClose) * 100,
    asOf: q.asOf,
    session: session(),
    source,
    sources: [{ source, last: q.last, asOf: q.asOf }],
  };

/** One quote. `have` lets the tape reuse batch results it already pulled. */
export function fetchQuote(symbol: string, have: Adapters<LiveQuote> = {}) {
  const s = symbol.toUpperCase();
  const a: Adapters<LiveQuote> = { yahoo: async () => (await fetchYahooBatch([s]))[0], ...have };
  if (isListedTicker(s)) {
    a.cnbc ??= async () => (await fetchCnbcQuotes([s]))[0];
    a.nasdaq ??= () => fetchNasdaqQuote(s);
    for (const id of Object.keys(keyedQuotes) as (keyof typeof keyedQuotes)[]) a[id] = async (key) => fromRaw(s, id, await keyedQuotes[id](s, key));
  }
  return runChain<LiveQuote>("quote", a, { budget, accept: (q) => q.last > 0 });
}

const barsHit = new Map<string, { at: number; r: { bars: Bar[]; source: string } }>();

export async function fetchDailyBarsFrom(symbol: string): Promise<{ bars: Bar[]; source: string }> {
  const s = symbol.toUpperCase();
  const hit = barsHit.get(s);
  if (hit && Date.now() - hit.at < 300_000) return hit.r;
  const a: Adapters<Bar[]> = { yahoo: () => fetchYahooBars(s) };
  if (isListedTicker(s)) {
    a.nasdaq = async () => {
      const rows = (await nasdaqHistory(makeTracker(), s, LIQUID_ETFS.has(s))) as { date: string; o: number; h: number; l: number; c: number; v: number }[] | null;
      return rows?.map(({ date, ...b }) => ({ ...b, t: Date.parse(`${date}T14:30:00Z`) })) ?? null;
    };
    for (const id of Object.keys(keyedBars) as (keyof typeof keyedBars)[]) a[id] = (key) => keyedBars[id](s, key);
  }
  const r = await runChain<Bar[]>("bars", a, { budget });
  if (r.status === "MISSING") throw new Error(`Daily bars MISSING for ${s}. ${r.reason}`);
  const out = { bars: r.data, source: r.source };
  if (barsHit.size > 800) barsHit.clear();
  barsHit.set(s, { at: Date.now(), r: out });
  return out;
}
export const fetchDailyBars = async (symbol: string) => (await fetchDailyBarsFrom(symbol)).bars;

type RawChain = { contracts: { expiration: string; strike: number; type: "call" | "put"; bid: number | null; ask: number | null; openInterest: number | null }[] } | null;

/** Nearest expiry 21 to 45 days out (else 14 or more), two-sided quotes only. No free-plan keyed vendor offers live chains. */
export async function fetchOptionChain(symbol: string): Promise<Chain | undefined> {
  const s = symbol.toUpperCase();
  const r = await runChain<NonNullable<RawChain>>("options", {
    yahoo: () => yahooChain(s) as Promise<RawChain>,
    nasdaq: () => nasdaqChain(s, LIQUID_ETFS.has(s)) as Promise<RawChain>,
  }, { budget });
  if (r.status === "MISSING") return undefined;
  const dte = (d: string) => Math.round((Date.parse(`${d}T21:00:00Z`) - Date.now()) / 86_400_000);
  const exps = [...new Set(r.data.contracts.map((c) => c.expiration))].sort();
  const expiry = exps.find((e) => dte(e) >= 21 && dte(e) <= 45) ?? exps.find((e) => dte(e) >= 14);
  if (!expiry) return undefined;
  const side = (type: "call" | "put"): OptionQuote[] =>
    r.data.contracts
      .filter((c) => c.expiration === expiry && c.type === type && (c.bid ?? 0) > 0 && (c.ask ?? 0) >= (c.bid ?? 0))
      .map((c) => ({ strike: c.strike, bid: c.bid!, ask: c.ask!, oi: c.openInterest ?? undefined }));
  const calls = side("call");
  const puts = side("put");
  return calls.length < 3 || puts.length < 3 ? undefined : { expiry, dte: dte(expiry), calls, puts };
}

export type Research = {
  filings: Filing[];
  fundamentals: RawFundamentals | null;
  iex: IexDay[];
  attempts: Attempt[];
};

export async function fetchResearch(symbol: string): Promise<Research> {
  const s = symbol.toUpperCase();
  const [filings, fundamentals, iex] = await Promise.all([
    runChain<Filing[]>("filings", { sec: () => secFilings(s), finnhub: (key) => finnhubFilings(s, key) }, { budget }),
    runChain<RawFundamentals>("fundamentals", { sec: () => secFundamentals(s), fmp: (key) => fmpFundamentals(s, key) }, { budget }),
    runChain<IexDay[]>("iex-history", { iex: () => fetchIexHistory() }),
  ]);
  return {
    filings: filings.data ?? [],
    fundamentals: fundamentals.data,
    iex: iex.data ?? [],
    attempts: [...filings.attempts, ...fundamentals.attempts, ...iex.attempts],
  };
}
