import { INDEX_META, isCashIndex } from "@/lib/market/symbols";
import { SNAPSHOT_QUOTES } from "@/lib/sophia/snapshot";
import { sessionState } from "@/lib/sophia/session";
import type { LiveQuote, SourceHealth } from "@/lib/sophia/types";
import { alpacaConfigured, fetchLiveQuotes as fetchAlpaca } from "./alpaca.server";
import { fredLatest } from "./fred.server";

function sessionLabel(): LiveQuote["session"] {
  const s = sessionState();
  if (s.phase === "open") return "rth";
  if (s.phase === "preopen") return "pre";
  if (s.phase === "closed") return "post";
  return "closed";
}

function kindOf(symbol: string): LiveQuote["kind"] {
  return INDEX_META[symbol]?.kind;
}

/**
 * Licensed tape: Alpaca (equities/ETFs) + FRED (10Y yield). Cash indices other than TNX have no
 * licensed free feed, so they keep the last saved snapshot and are marked source "snapshot".
 * Anything stale is never presented as live: asOf stays the snapshot time.
 */
export async function fetchFusedQuotes(symbols: string[]): Promise<{ quotes: LiveQuote[]; health: SourceHealth }> {
  const unique = [...new Set(symbols.map((s) => s.toUpperCase()))];

  const alpaca = alpacaConfigured()
    ? await fetchAlpaca(unique).then((q) => ({ ok: true as const, q }), () => ({ ok: false as const, q: [] as LiveQuote[] }))
    : { ok: false as const, q: [] as LiveQuote[] };
  const by = new Map(alpaca.q.map((q) => [q.symbol, q]));

  let fredOk = false;
  let tnx: LiveQuote | undefined;
  if (unique.includes("TNX")) {
    const obs = await fredLatest("DGS10").catch(() => null);
    if (obs && obs.value > 0) {
      fredOk = true;
      const seed = SNAPSHOT_QUOTES.TNX;
      const asOf = `${obs.date}T21:00:00.000Z`;
      tnx = { symbol: "TNX", last: obs.value, rthClose: seed?.rthClose ?? obs.value, changePct: seed?.rthClose ? ((obs.value - seed.rthClose) / seed.rthClose) * 100 : 0, asOf, session: sessionLabel(), source: "fred", sources: [{ source: "fred", last: obs.value, asOf }], kind: "yield" };
    }
  }

  const quotes: LiveQuote[] = unique.map((symbol) => {
    if (symbol === "TNX" && tnx) return tnx;
    const live = by.get(symbol);
    if (live) return { ...live, kind: kindOf(symbol) };
    const seed = SNAPSHOT_QUOTES[symbol];
    if (seed) return { ...seed, session: sessionLabel(), source: seed.source === "robinhood" ? "robinhood" : "snapshot", sources: seed.sources ?? [], kind: kindOf(symbol) };
    return { symbol, last: 0, rthClose: 0, changePct: 0, asOf: new Date().toISOString(), session: sessionLabel(), source: "snapshot", sources: [], kind: kindOf(symbol) };
  });

  return { quotes, health: { alpaca: alpaca.ok && alpaca.q.length > 0, fred: fredOk, barchart: "blocked", at: new Date().toISOString() } };
}

export { isCashIndex };
