import { INDEX_META, isCashIndex, isPlausibleIndexLast } from "@/lib/market/symbols";
import { SNAPSHOT_QUOTES } from "@/lib/sophia/snapshot";
import { sessionState } from "@/lib/sophia/session";
import { LIQUID_ETFS, type LiveQuote, type QuoteSource, type SourceHealth, type SourcePrint } from "@/lib/sophia/types";
import type { SourceId } from "@/lib/sophia/data-sources";
import { fetchQuote, isListedTicker } from "./chain.server";
import { fetchCnbcQuotes } from "./cnbc.server";
import { fetchNasdaqQuotes } from "./nasdaq.server";
import { fetchYahooBatch } from "./yahoo.server";

function sessionLabel(): LiveQuote["session"] {
  const s = sessionState();
  if (s.phase === "open") return "rth";
  if (s.phase === "preopen") return "pre";
  if (s.phase === "closed") return "post";
  return "closed";
}

function kindOf(symbol: string): LiveQuote["kind"] {
  const meta = INDEX_META[symbol];
  if (meta) return meta.kind;
  return undefined;
}

function pickBest(parts: LiveQuote[]): LiveQuote | undefined {
  const ranked = [...parts].sort((a, b) => {
    const score = (q: LiveQuote) => {
      let s = Date.parse(q.asOf) || 0;
      if (isCashIndex(q.symbol) && isPlausibleIndexLast(q.symbol, q.last)) s += q.source === "yahoo" ? 8e12 : 4e12;
      if (q.source === "yahoo") s += 1e9;
      return s;
    };
    return score(b) - score(a);
  });
  return ranked[0];
}

function merge(symbol: string, parts: LiveQuote[]): LiveQuote {
  const seed = SNAPSHOT_QUOTES[symbol];
  const usable = isCashIndex(symbol)
    ? parts.filter((p) => isPlausibleIndexLast(symbol, p.last))
    : parts.filter((p) => p.last > 0);
  const prints: SourcePrint[] = [];
  for (const p of usable) prints.push({ source: p.source, last: p.last, asOf: p.asOf });
  const best = pickBest(usable);
  const last = best?.last ?? (seed && (!isCashIndex(symbol) || isPlausibleIndexLast(symbol, seed.last)) ? seed.last : 0);
  const rthClose = usable.find((p) => p.rthClose)?.rthClose ?? seed?.rthClose ?? last;
  const bid = usable.find((p) => p.bid)?.bid ?? seed?.bid;
  const ask = usable.find((p) => p.ask)?.ask ?? seed?.ask;
  const lasts = usable.map((p) => p.last).filter((n) => n > 0);
  const max = Math.max(...lasts, 0);
  const min = lasts.length ? Math.min(...lasts) : 0;
  const disagree = min > 0 && max > 0 && (max - min) / min > 0.004;
  const source: QuoteSource = best?.source ?? seed?.source ?? "yahoo";
  return {
    symbol,
    last,
    rthClose,
    changePct: rthClose ? ((last - rthClose) / rthClose) * 100 : 0,
    bid,
    ask,
    asOf: best?.asOf ?? seed?.asOf ?? new Date().toISOString(),
    session: sessionLabel(),
    source,
    sources: prints,
    disagree,
    kind: kindOf(symbol) ?? best?.kind,
  };
}

export async function fetchFusedQuotes(symbols: string[]): Promise<{
  quotes: LiveQuote[];
  health: SourceHealth;
}> {
  const unique = [...new Set(symbols.map((s) => s.toUpperCase()))];
  const nasdaqSyms = unique.filter((s) => !isCashIndex(s) && LIQUID_ETFS.has(s)).slice(0, 12);
  const settle = (p: Promise<LiveQuote[]>) => p.then((q) => ({ ok: q.length > 0, q }), () => ({ ok: false, q: [] as LiveQuote[] }));

  // Yahoo is the primary. CNBC and Nasdaq are free cross-checks that also cover its gaps.
  const [yahoo, cnbc, nasdaq] = await Promise.all([
    settle(fetchYahooBatch(unique)),
    settle(fetchCnbcQuotes(unique.filter((s) => !s.includes("-")))),
    settle(fetchNasdaqQuotes(nasdaqSyms)),
  ]);

  const by = new Map<string, LiveQuote[]>();
  const add = (rows: LiveQuote[]) => {
    for (const q of rows) {
      const list = by.get(q.symbol) ?? [];
      list.push(q);
      by.set(q.symbol, list);
    }
  };
  add(cnbc.q);
  add(yahoo.q);
  add(nasdaq.q);

  // Only symbols every free source missed go on to the keyed fallbacks, a few per pull.
  const keyed = new Set<SourceId>();
  const gaps = unique.filter((s) => isListedTicker(s) && !by.get(s)?.some((q) => q.last > 0)).slice(0, 8);
  const none = async () => null;
  for (const r of await Promise.all(gaps.map((s) => fetchQuote(s, { yahoo: none, cnbc: none })))) {
    if (r.status !== "OK") continue;
    add([r.data]);
    if (r.attempts.some((x) => x.id === r.source && x.tier === "fallback")) keyed.add(r.source);
  }

  const quotes: LiveQuote[] = unique.map((symbol) => {
    const parts = by.get(symbol) ?? [];
    if (parts.length) return merge(symbol, parts);
    const seed = SNAPSHOT_QUOTES[symbol];
    if (seed) return { ...seed, session: sessionLabel(), sources: seed.sources ?? [], kind: kindOf(symbol) };
    return {
      symbol,
      last: 0,
      rthClose: 0,
      changePct: 0,
      asOf: new Date().toISOString(),
      session: sessionLabel(),
      source: "yahoo",
      sources: [],
      kind: kindOf(symbol),
    };
  });

  return {
    quotes,
    health: {
      yahoo: yahoo.ok,
      cnbc: cnbc.ok,
      nasdaq: nasdaq.ok,
      barchart: "blocked",
      keyed: [...keyed],
      at: new Date().toISOString(),
    },
  };
}
