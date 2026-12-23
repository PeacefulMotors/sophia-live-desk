/** SEC EDGAR: free, no key. The SEC asks every caller to identify itself in the User-Agent. */
import type { Filing, RawFundamentals } from "./keyed.server";

const UA = () => process.env.SEC_USER_AGENT?.trim() || "SOPHIA-Live-Desk/1.0 (+https://sophia-live-desk.netlify.app)";
const cache = new Map<string, { at: number; value: unknown }>();

async function get<T>(url: string, ttl: number): Promise<T> {
  const hit = cache.get(url);
  if (hit && Date.now() - hit.at < ttl) return hit.value as T;
  const res = await fetch(url, { headers: { "User-Agent": UA(), Accept: "application/json" }, signal: AbortSignal.timeout(9000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const value = (await res.json()) as T;
  if (cache.size > 200) cache.clear();
  cache.set(url, { at: Date.now(), value });
  return value;
}

export async function secCik(symbol: string): Promise<string | null> {
  const map = await get<Record<string, { cik_str: number; ticker: string }>>("https://www.sec.gov/files/company_tickers.json", 86_400_000);
  const want = symbol.toUpperCase().replace(/\./g, "-");
  const row = Object.values(map).find((r) => r.ticker === want);
  return row ? String(row.cik_str).padStart(10, "0") : null;
}

type Submissions = { filings?: { recent?: { form: string[]; filingDate: string[]; accessionNumber: string[]; primaryDocument: string[]; primaryDocDescription: string[] } } };

export async function secFilings(symbol: string, limit = 8): Promise<Filing[] | null> {
  const cik = await secCik(symbol);
  if (!cik) return null;
  const r = (await get<Submissions>(`https://data.sec.gov/submissions/CIK${cik}.json`, 900_000)).filings?.recent;
  if (!r) return null;
  return r.form.slice(0, limit).map((form, i) => ({
    form,
    filed: r.filingDate[i] ?? "",
    title: r.primaryDocDescription[i] || form,
    url: `https://www.sec.gov/Archives/edgar/data/${Number(cik)}/${(r.accessionNumber[i] ?? "").replace(/-/g, "")}/${r.primaryDocument[i] ?? ""}`,
  }));
}

type Fact = { start?: string; end: string; val: number; form: string; filed: string };
type Concept = { units?: Record<string, Fact[]> };

/** Latest full-year value of a concept, trying each XBRL tag because companies use different ones. */
async function annual(cik: string, tags: string[], instant = false): Promise<Fact | null> {
  const all: Fact[] = [];
  for (const tag of tags) {
    const c = await get<Concept>(`https://data.sec.gov/api/xbrl/companyconcept/CIK${cik}/us-gaap/${tag}.json`, 3_600_000).catch((e: Error) => {
      if (e.message === "HTTP 404") return null;
      throw e;
    });
    for (const f of Object.values(c?.units ?? {}).flat()) {
      if (!/^(10-K|20-F|40-F)/.test(f.form)) continue;
      const days = f.start ? (Date.parse(f.end) - Date.parse(f.start)) / 86_400_000 : 0;
      if (instant ? !f.start : days > 340 && days < 390) all.push(f);
    }
  }
  return all.sort((a, b) => b.end.localeCompare(a.end) || b.filed.localeCompare(a.filed))[0] ?? null;
}

export async function secFundamentals(symbol: string): Promise<RawFundamentals | null> {
  const cik = await secCik(symbol);
  if (!cik) return null;
  const [rev, net, equity, eps] = await Promise.all([
    annual(cik, ["RevenueFromContractWithCustomerExcludingAssessedTax", "Revenues"]),
    annual(cik, ["NetIncomeLoss"]),
    annual(cik, ["StockholdersEquity"], true),
    annual(cik, ["EarningsPerShareDiluted"]),
  ]);
  const lead = net ?? rev;
  if (!lead) return null;
  // Only figures from the same fiscal year are shown together.
  const same = (f: Fact | null) => (f && f.end === lead.end ? f.val : null);
  return { period: lead.end, form: lead.form, revenue: same(rev), netIncome: same(net), equity: same(equity), epsDiluted: same(eps) };
}
