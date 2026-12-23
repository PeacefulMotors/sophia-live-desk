/** Keyed fallback adapters. Called only by runChain, only after the free sources failed. */
import type { Bar } from "@/lib/sophia/types";

export type RawQuote = { last: number; prevClose: number; asOf: string };
export type RawFundamentals = { period: string; form: string; revenue: number | null; netIncome: number | null; equity: number | null; epsDiluted: number | null };
export type Filing = { form: string; filed: string; title: string; url: string };

const DAY = 86_400_000;
const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const yearAgo = () => day(Date.now() - 400 * DAY);
const n = (v: unknown) => (v == null || v === "" ? NaN : Number(v));
const enc = encodeURIComponent;

async function get<T>(url: string, headers: Record<string, string> = {}): Promise<T> {
  const res = await fetch(url, { headers: { Accept: "application/json", ...headers }, signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as T;
}

type Row = Record<string, unknown>;
const rowsOf = (v: unknown): Row[] => (Array.isArray(v) ? (v as Row[]) : []);

function toBars(rows: Row[], f: { t: string; o: string; h: string; l: string; c: string; v: string }): Bar[] {
  return rows
    .map((r) => {
      const t = r[f.t];
      return {
        t: typeof t === "number" ? t : Date.parse(`${String(t).slice(0, 10)}T14:30:00Z`),
        o: n(r[f.o]), h: n(r[f.h]), l: n(r[f.l]), c: n(r[f.c]), v: n(r[f.v]) || 0,
      };
    })
    .filter((b) => [b.t, b.o, b.h, b.l, b.c].every(Number.isFinite))
    .sort((a, b) => a.t - b.t);
}

function quote(last: unknown, prev: unknown, seconds: unknown): RawQuote | null {
  const l = n(last);
  if (!(l > 0)) return null;
  const p = n(prev);
  const ms = typeof seconds === "string" && /\D/.test(seconds) ? Date.parse(seconds) : n(seconds) * 1000;
  if (!Number.isFinite(ms)) return null;
  return { last: l, prevClose: p > 0 ? p : l, asOf: new Date(ms).toISOString() };
}

const PLAIN = { t: "date", o: "open", h: "high", l: "low", c: "close", v: "volume" };

export const keyedBars = {
  massive: async (s: string, key: string) => {
    const j = await get<{ results?: Row[] }>(`https://api.massive.com/v2/aggs/ticker/${enc(s)}/range/1/day/${yearAgo()}/${day(Date.now())}?adjusted=true&sort=asc&limit=500`, { Authorization: `Bearer ${key}` });
    return toBars(rowsOf(j.results), { t: "t", o: "o", h: "h", l: "l", c: "c", v: "v" });
  },
  alphavantage: async (s: string, key: string) => {
    const j = await get<Record<string, Record<string, Row>>>(`https://www.alphavantage.co/query?function=TIME_SERIES_DAILY&outputsize=compact&symbol=${enc(s)}&apikey=${enc(key)}`);
    // Limit notices come back as HTTP 200 with no series.
    const series = j["Time Series (Daily)"];
    if (!series) throw new Error("no series returned (429 or bad key)");
    return toBars(Object.entries(series).map(([date, r]) => ({ ...r, date })), { t: "date", o: "1. open", h: "2. high", l: "3. low", c: "4. close", v: "5. volume" });
  },
  fmp: async (s: string, key: string) => toBars(rowsOf(await get(`https://financialmodelingprep.com/stable/historical-price-eod/full?symbol=${enc(s)}&from=${yearAgo()}&apikey=${enc(key)}`)), PLAIN),
  tiingo: async (s: string, key: string) =>
    toBars(rowsOf(await get(`https://api.tiingo.com/tiingo/daily/${enc(s)}/prices?startDate=${yearAgo()}`, { Authorization: `Token ${key}` })), { t: "date", o: "adjOpen", h: "adjHigh", l: "adjLow", c: "adjClose", v: "adjVolume" }),
  twelvedata: async (s: string, key: string) => {
    const j = await get<{ status?: string; code?: number; values?: Row[] }>(`https://api.twelvedata.com/time_series?symbol=${enc(s)}&interval=1day&outputsize=280`, { Authorization: `apikey ${key}` });
    if (j.status === "error") throw new Error(`vendor error ${j.code ?? ""}`);
    return toBars(rowsOf(j.values), { ...PLAIN, t: "datetime" });
  },
  eodhd: async (s: string, key: string) => toBars(rowsOf(await get(`https://eodhd.com/api/eod/${enc(s)}.US?fmt=json&from=${yearAgo()}&api_token=${enc(key)}`)), PLAIN),
  ohlc: async (s: string, key: string) => {
    const j = await get<{ data?: Row[] }>(`https://api.ohlc.io/v2/eod?symbols=${enc(s)}&from=${yearAgo()}&adjustment=split&limit=500`, { Authorization: `Bearer ${key}` });
    return toBars(rowsOf(j.data), PLAIN);
  },
};

export const keyedQuotes = {
  finnhub: async (s: string, key: string) => {
    const j = await get<{ c?: number; pc?: number; t?: number }>(`https://finnhub.io/api/v1/quote?symbol=${enc(s)}`, { "X-Finnhub-Token": key });
    return quote(j.c, j.pc, j.t);
  },
  alphavantage: async (s: string, key: string) => {
    const j = await get<Record<string, Row>>(`https://www.alphavantage.co/query?function=GLOBAL_QUOTE&symbol=${enc(s)}&apikey=${enc(key)}`);
    const q = j["Global Quote"];
    if (!q) throw new Error("no quote returned (429 or bad key)");
    return quote(q["05. price"], q["08. previous close"], `${String(q["07. latest trading day"])}T21:00:00Z`);
  },
  fmp: async (s: string, key: string) => {
    const q = rowsOf(await get(`https://financialmodelingprep.com/stable/quote?symbol=${enc(s)}&apikey=${enc(key)}`))[0];
    return q ? quote(q.price, q.previousClose, q.timestamp) : null;
  },
  tiingo: async (s: string, key: string) => {
    const q = rowsOf(await get(`https://api.tiingo.com/iex/?tickers=${enc(s)}`, { Authorization: `Token ${key}` }))[0];
    return q ? quote(q.tngoLast ?? q.last, q.prevClose, q.timestamp) : null;
  },
  twelvedata: async (s: string, key: string) => {
    const q = await get<Row>(`https://api.twelvedata.com/quote?symbol=${enc(s)}`, { Authorization: `apikey ${key}` });
    if (q.status === "error") throw new Error(`vendor error ${String(q.code ?? "")}`);
    return quote(q.close, q.previous_close, q.last_quote_at ?? q.timestamp);
  },
  eodhd: async (s: string, key: string) => {
    const q = await get<Row>(`https://eodhd.com/api/real-time/${enc(s)}.US?fmt=json&api_token=${enc(key)}`);
    return quote(q.close, q.previousClose, q.timestamp);
  },
};

export async function fmpFundamentals(s: string, key: string): Promise<RawFundamentals | null> {
  const r = rowsOf(await get(`https://financialmodelingprep.com/stable/income-statement?symbol=${enc(s)}&limit=1&apikey=${enc(key)}`))[0];
  if (!r) return null;
  const v = (x: unknown) => (Number.isFinite(n(x)) ? n(x) : null);
  return { period: String(r.date ?? ""), form: "annual", revenue: v(r.revenue), netIncome: v(r.netIncome), equity: null, epsDiluted: v(r.epsDiluted) };
}

export async function finnhubFilings(s: string, key: string): Promise<Filing[]> {
  const rows = rowsOf(await get(`https://finnhub.io/api/v1/stock/filings?symbol=${enc(s)}`, { "X-Finnhub-Token": key }));
  return rows.slice(0, 8).map((r) => ({ form: String(r.form ?? ""), filed: String(r.filedDate ?? "").slice(0, 10), title: String(r.form ?? ""), url: String(r.reportUrl ?? "") })).filter((f) => f.url.startsWith("https://"));
}
