/** IEX historical, exchange level. Free, no key. Anywhere this is shown must carry IEX_ATTRIBUTION. */
export type IexDay = { date: string; volume: number; marketSharePct: number };

let cache: { at: number; days: IexDay[] } | null = null;

export async function fetchIexHistory(last = 5): Promise<IexDay[]> {
  if (cache && Date.now() - cache.at < 3_600_000) return cache.days;
  const res = await fetch(`https://iextrading.com/api/1.0/stats/historical/daily?last=${last}`, {
    headers: { "User-Agent": "Mozilla/5.0 SOPHIA-Live-Desk/1.5" },
    signal: AbortSignal.timeout(7000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const rows = (await res.json()) as { date?: string; volume?: number; marketShare?: number }[];
  const days = (Array.isArray(rows) ? rows : [])
    .filter((r) => r.date && Number.isFinite(r.volume) && Number.isFinite(r.marketShare))
    .map((r) => ({ date: r.date!, volume: r.volume!, marketSharePct: r.marketShare! * 100 }));
  cache = { at: Date.now(), days };
  return days;
}
