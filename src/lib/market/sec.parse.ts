// Pure parsers for SEC EDGAR JSON (public domain). No network.
type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === "object" ? (v as Obj) : {});

/** https://www.sec.gov/files/company_tickers.json -> { "0": {cik_str, ticker, title}, ... } */
export function parseTickerMap(body: unknown): Map<string, number> {
  const m = new Map<string, number>();
  for (const v of Object.values(obj(body))) {
    const r = obj(v);
    if (typeof r.ticker === "string" && Number(r.cik_str)) m.set(r.ticker.toUpperCase(), Number(r.cik_str));
  }
  return m;
}

export type Filing = { form: string; date: string; accession: string; items: string };

/** https://data.sec.gov/submissions/CIK##########.json */
export function parseRecentFilings(body: unknown): Filing[] {
  const r = obj(obj(obj(body).filings).recent);
  const forms = (r.form as string[]) ?? [];
  const dates = (r.filingDate as string[]) ?? [];
  const acc = (r.accessionNumber as string[]) ?? [];
  const items = (r.items as string[]) ?? [];
  return forms.map((form, i) => ({ form, date: dates[i] ?? "", accession: acc[i] ?? "", items: items[i] ?? "" }));
}

/** 8-K Item 2.02 = "Results of Operations and Financial Condition", i.e. an earnings release already happened. */
export function lastEarningsRelease(filings: Filing[]): string | undefined {
  return filings.filter((f) => f.form === "8-K" && f.items.split(",").map((s) => s.trim()).includes("2.02")).map((f) => f.date).sort().pop();
}
