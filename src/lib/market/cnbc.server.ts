import { cnbcSymbol, fromVendorSymbol, isCashIndex, isPlausibleIndexLast, normalizeIndexLast } from "@/lib/market/symbols";
import type { LiveQuote } from "@/lib/sophia/types";
import { sessionState } from "@/lib/sophia/session";

type CnbcQuote = {
  symbol?: string;
  last?: string;
  previous_day_closing?: string;
  curmktstatus?: string;
  ExtendedMktQuote?: {
    last?: string;
    last_time?: string;
    change_pct?: string;
  };
};

type CnbcBody = {
  FormattedQuoteResult?: { FormattedQuote?: CnbcQuote | CnbcQuote[] };
};

const cache = new Map<string, { at: number; quotes: LiveQuote[] }>();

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

function kindOf(symbol: string): LiveQuote["kind"] {
  if (isCashIndex(symbol)) {
    if (symbol === "TNX") return "yield";
    if (symbol === "DXY") return "fx";
    return "index";
  }
  return undefined;
}

async function fetchChunk(canonical: string[]): Promise<LiveQuote[]> {
  const key = canonical.join(",");
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < 15_000) return hit.quotes;

  const vendor = canonical.map(cnbcSymbol);
  const url =
    "https://quote.cnbc.com/quote-html-webservice/restQuote/symbolType/symbol" +
    `?symbols=${encodeURIComponent(vendor.join("|"))}` +
    "&requestMethod=quick&exthrs=1&noform=1&partnerId=2&fundamentals=1";

  const res = await fetch(url, {
    headers: { "User-Agent": "Mozilla/5.0 SOPHIA-Live-Desk/1.5", Accept: "application/json" },
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`CNBC ${res.status}`);
  const body = (await res.json()) as CnbcBody;
  const raw = body.FormattedQuoteResult?.FormattedQuote;
  const rows = Array.isArray(raw) ? raw : raw ? [raw] : [];
  const sess = sessionLabel();
  const wanted = new Map<string, string>();
  for (const c of canonical) {
    const vendorSym = cnbcSymbol(c);
    wanted.set(c, c);
    wanted.set(vendorSym, c);
    wanted.set(vendorSym.replace(/^\./, ""), c);
  }
  const quotes: LiveQuote[] = [];
  for (const row of rows) {
    const rawSym = (row.symbol ?? "").toUpperCase();
    if (!rawSym) continue;
    const mapped = fromVendorSymbol(rawSym);
    const symbol = wanted.get(rawSym) ?? wanted.get(mapped) ?? mapped;
    const rthCloseRaw = num(row.previous_day_closing);
    const ext = num(row.ExtendedMktQuote?.last);
    const rth = num(row.last);
    let last = ext || rth || rthCloseRaw;
    last = normalizeIndexLast(symbol, last);
    const rthClose = normalizeIndexLast(symbol, rthCloseRaw || rth || last);
    if (isCashIndex(symbol) && !isPlausibleIndexLast(symbol, last)) continue;
    const asOf = row.ExtendedMktQuote?.last_time
      ? new Date(row.ExtendedMktQuote.last_time).toISOString()
      : new Date().toISOString();
    quotes.push({
      symbol,
      last,
      rthClose: rthClose || last,
      changePct: rthClose ? ((last - rthClose) / rthClose) * 100 : 0,
      asOf,
      session: sess,
      source: "cnbc",
      sources: [{ source: "cnbc", last, asOf }],
      kind: kindOf(symbol),
    });
  }
  cache.set(key, { at: Date.now(), quotes });
  return quotes;
}

export async function fetchCnbcQuotes(symbols: string[]): Promise<LiveQuote[]> {
  if (!symbols.length) return [];
  const unique = [...new Set(symbols.map((s) => s.toUpperCase()))];
  const out: LiveQuote[] = [];
  for (let i = 0; i < unique.length; i += 35) {
    const chunk = unique.slice(i, i + 35);
    try {
      const rows = await fetchChunk(chunk);
      out.push(...rows);
    } catch {
      /* skip chunk */
    }
  }
  return out;
}
