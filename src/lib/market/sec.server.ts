import { licensedFetch } from "./licensed";
import { lastEarningsRelease, parseRecentFilings, parseTickerMap, type Filing } from "./sec.parse";

let tickers: { at: number; map: Map<string, number> } | null = null;

async function json(url: string): Promise<unknown> {
  const res = await licensedFetch(url);
  if (!res.ok) throw new Error(`sec ${res.status}`);
  return res.json();
}

export async function cikFor(symbol: string): Promise<number | undefined> {
  if (!tickers || Date.now() - tickers.at > 24 * 3_600_000) {
    tickers = { at: Date.now(), map: parseTickerMap(await json("https://www.sec.gov/files/company_tickers.json")) };
  }
  return tickers.map.get(symbol.toUpperCase());
}

export async function recentFilings(symbol: string): Promise<Filing[]> {
  const cik = await cikFor(symbol);
  if (!cik) return [];
  return parseRecentFilings(await json(`https://data.sec.gov/submissions/CIK${String(cik).padStart(10, "0")}.json`));
}

/** Date of the most recent earnings release (8-K Item 2.02). Past events only: EDGAR has no future calendar. */
export async function lastEarnings(symbol: string): Promise<string | undefined> {
  return lastEarningsRelease(await recentFilings(symbol));
}
