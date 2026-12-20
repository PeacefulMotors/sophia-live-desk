import { licensedFetch } from "./licensed";

/** Latest daily observation of a FRED series, e.g. DGS10 (10-year Treasury yield, %). Needs FRED_API_KEY (free). */
export async function fredLatest(seriesId: string): Promise<{ value: number; date: string } | null> {
  const key = process.env.FRED_API_KEY;
  if (!key) return null;
  const url = `https://api.stlouisfed.org/fred/series/observations?series_id=${encodeURIComponent(seriesId)}&api_key=${key}&file_type=json&sort_order=desc&limit=5`;
  const res = await licensedFetch(url);
  if (!res.ok) return null;
  const body = (await res.json()) as { observations?: { date: string; value: string }[] };
  const row = (body.observations ?? []).find((o) => o.value !== ".");
  return row ? { value: Number(row.value), date: row.date } : null;
}
