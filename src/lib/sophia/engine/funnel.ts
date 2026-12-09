// Market funnel: whole listed market -> liquid -> ranked shortlist for deep analysis.
// Pure, so it is testable and cheap; the expensive per-symbol work happens only on the shortlist.

export type MarketRow = {
  symbol: string;
  last: number;
  changePct: number;
  volume: number;
  marketCap: number;
  kind: "etf" | "equity";
  sector?: string;
};

/** Always deep-scan these: broad index, sector and macro ETFs. */
export const CORE = ["SPY", "QQQ", "IWM", "DIA", "XLF", "XLK", "XLE", "XLV", "XLI", "XLY", "XLP", "XLU", "XLB", "XLRE", "XLC", "SMH", "GLD", "SLV", "TLT", "HYG", "IBIT"];

export type FunnelOptions = {
  deep?: number;
  minPrice?: number;
  maxPrice?: number;
  minDollarVolEquity?: number;
  minDollarVolEtf?: number;
  minMarketCap?: number;
  kinds?: ("etf" | "equity")[];
};

const isJunk = (s: string) => /W$|WS$|WT$|WW$|\.U$|\.R$|\.WS$/.test(s) || /\^/.test(s);

export function funnel(rows: MarketRow[], o: FunnelOptions = {}) {
  const deep = o.deep ?? 150;
  const minP = o.minPrice ?? 3;
  const maxP = o.maxPrice ?? 5000;
  const kinds = new Set(o.kinds ?? ["etf", "equity"]);
  const liquid = rows.filter((r) => {
    if (!kinds.has(r.kind) || isJunk(r.symbol)) return false;
    if (!(r.last >= minP && r.last <= maxP)) return false;
    const dv = r.last * r.volume;
    if (r.kind === "equity") {
      if (dv < (o.minDollarVolEquity ?? 10_000_000)) return false;
      if (r.marketCap > 0 && r.marketCap < (o.minMarketCap ?? 300_000_000)) return false;
    } else if (dv < (o.minDollarVolEtf ?? 5_000_000)) return false;
    return true;
  });
  // rank: liquidity (log dollar volume) boosted by today's move — where trends and option volume live
  const score = (r: MarketRow) => Math.log10(Math.max(1, r.last * r.volume)) * (1 + Math.min(Math.abs(r.changePct), 15) / 4);
  const ranked = [...liquid].sort((a, b) => score(b) - score(a));
  const pick: string[] = [];
  const seen = new Set<string>();
  const add = (s: string) => {
    if (!seen.has(s)) {
      seen.add(s);
      pick.push(s);
    }
  };
  const liquidSet = new Set(liquid.map((r) => r.symbol));
  for (const s of CORE) if (liquidSet.has(s) || !rows.length) add(s);
  for (const r of ranked) {
    if (pick.length >= deep) break;
    add(r.symbol);
  }
  return { total: rows.length, liquid: liquid.length, shortlist: pick };
}

/** Run async work over items with a concurrency cap and an overall deadline. */
export async function pool<T, R>(items: T[], limit: number, fn: (t: T) => Promise<R>, deadlineMs?: number) {
  const out: (R | undefined)[] = new Array(items.length);
  let i = 0;
  const stopAt = deadlineMs ? Date.now() + deadlineMs : Infinity;
  const worker = async () => {
    while (i < items.length && Date.now() < stopAt) {
      const k = i++;
      try {
        out[k] = await fn(items[k]);
      } catch {
        out[k] = undefined;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}
