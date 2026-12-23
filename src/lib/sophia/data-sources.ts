/**
 * Market data order for the whole desk.
 *
 *   1. primary   free, no account, no key: Yahoo Finance, SEC EDGAR, IEX historical
 *   2. backup    free, no account, no key: CNBC, Nasdaq
 *   3. fallback  needs a key: tried only after every source above it failed AND
 *                that source's env var is set
 *
 * No source that needs a sign-up can sit on the primary path; a test enforces it.
 * When everything fails the answer is MISSING with the reasons, never a made-up number.
 */
export type SourceId =
  | "yahoo" | "sec" | "iex"
  | "cnbc" | "nasdaq"
  | "finnhub" | "massive" | "alphavantage" | "fmp" | "tiingo" | "twelvedata" | "eodhd" | "ohlc";
export type Tier = "primary" | "backup" | "fallback";
export type Capability = "quote" | "bars" | "options" | "filings" | "fundamentals" | "iex-history";

export type DataSource = {
  id: SourceId;
  name: string;
  tier: Tier;
  auth: "none" | "user-agent" | "key";
  envKey?: string;
  /** Calls allowed per minute, kept under each vendor's free plan. */
  perMinute?: number;
  capabilities: Capability[];
  home: string;
  attribution?: { text: string; url: string };
  note?: string;
};

export const IEX_ATTRIBUTION = {
  text: "Data provided for free by IEX. By accessing or using IEX Historical Data, you agree to the IEX Historical Data Terms of Use.",
  url: "https://iextrading.com/iex-historical-data-terms/",
};

/** Listed in the order they are tried. */
export const DATA_SOURCES: readonly DataSource[] = [
  { id: "yahoo", name: "Yahoo Finance", tier: "primary", auth: "none", capabilities: ["quote", "bars", "options"], home: "https://finance.yahoo.com", note: "Unofficial endpoints. They can change or rate limit without notice." },
  { id: "sec", name: "SEC EDGAR", tier: "primary", auth: "user-agent", capabilities: ["filings", "fundamentals"], home: "https://data.sec.gov", note: "Sends a descriptive User-Agent. Set SEC_USER_AGENT to add a contact address." },
  { id: "iex", name: "IEX historical", tier: "primary", auth: "none", capabilities: ["iex-history"], home: "https://iextrading.com", attribution: IEX_ATTRIBUTION, note: "Exchange-level daily history. IEX publishes per-symbol history only as whole-day packet captures, so it cannot serve candles here." },

  { id: "cnbc", name: "CNBC", tier: "backup", auth: "none", capabilities: ["quote"], home: "https://www.cnbc.com" },
  { id: "nasdaq", name: "Nasdaq", tier: "backup", auth: "none", capabilities: ["quote", "bars", "options"], home: "https://www.nasdaq.com" },

  { id: "finnhub", name: "Finnhub", tier: "fallback", auth: "key", envKey: "FINNHUB_API_KEY", perMinute: 50, capabilities: ["quote", "filings"], home: "https://finnhub.io" },
  { id: "massive", name: "Massive", tier: "fallback", auth: "key", envKey: "MASSIVE_API_KEY", perMinute: 5, capabilities: ["bars"], home: "https://massive.com", note: "Formerly Polygon.io." },
  { id: "alphavantage", name: "Alpha Vantage", tier: "fallback", auth: "key", envKey: "ALPHA_VANTAGE_API_KEY", perMinute: 5, capabilities: ["quote", "bars"], home: "https://www.alphavantage.co", note: "Free plan returns the last 100 daily bars." },
  { id: "fmp", name: "Financial Modeling Prep", tier: "fallback", auth: "key", envKey: "FMP_API_KEY", perMinute: 10, capabilities: ["quote", "bars", "fundamentals"], home: "https://financialmodelingprep.com" },
  { id: "tiingo", name: "Tiingo", tier: "fallback", auth: "key", envKey: "TIINGO_API_KEY", perMinute: 5, capabilities: ["quote", "bars"], home: "https://www.tiingo.com" },
  { id: "twelvedata", name: "Twelve Data", tier: "fallback", auth: "key", envKey: "TWELVE_DATA_API_KEY", perMinute: 7, capabilities: ["quote", "bars"], home: "https://twelvedata.com" },
  { id: "eodhd", name: "EODHD", tier: "fallback", auth: "key", envKey: "EODHD_API_KEY", perMinute: 5, capabilities: ["quote", "bars"], home: "https://eodhd.com" },
  { id: "ohlc", name: "OHLC.io", tier: "fallback", auth: "key", envKey: "OHLC_API_KEY", perMinute: 10, capabilities: ["bars"], home: "https://ohlc.io" },
];

export type Attempt = { id: SourceId; name: string; tier: Tier; status: "OK" | "EMPTY" | "ERROR" | "SKIPPED"; detail: string };
export type ChainResult<T> =
  | { status: "OK"; data: T; source: SourceId; attempts: Attempt[] }
  | { status: "MISSING"; data: null; source: null; reason: string; attempts: Attempt[] };
/** Keyed adapters receive their key; the rest receive an empty string. */
export type Adapters<T> = Partial<Record<SourceId, (key: string) => Promise<T | null | undefined>>>;
export type Env = Record<string, string | undefined>;

export type Budget = { take: (s: DataSource) => string | null; fail: (s: DataSource, message: string) => void };

/** Keeps keyed vendors inside their free plans and rests one that refuses us. */
export function makeBudget(now: () => number = Date.now): Budget {
  const calls = new Map<SourceId, number[]>();
  const restUntil = new Map<SourceId, number>();
  return {
    take(s) {
      if (s.tier !== "fallback") return null;
      if ((restUntil.get(s.id) ?? 0) > now()) return "resting after the vendor refused a call";
      const recent = (calls.get(s.id) ?? []).filter((t) => now() - t < 60_000);
      if (s.perMinute && recent.length >= s.perMinute) return "free plan limit for this minute is used";
      calls.set(s.id, [...recent, now()]);
      return null;
    },
    fail(s, message) {
      if (s.tier === "fallback" && /\b(401|402|403|429)\b/.test(message)) restUntil.set(s.id, now() + 600_000);
    },
  };
}

const isEmpty = (v: unknown) => v == null || (Array.isArray(v) && v.length === 0);

export async function runChain<T>(
  capability: Capability,
  adapters: Adapters<T>,
  opts: { env?: Env; budget?: Budget; accept?: (v: T) => boolean } = {},
): Promise<ChainResult<T>> {
  const env = opts.env ?? process.env;
  const attempts: Attempt[] = [];
  for (const s of DATA_SOURCES) {
    const run = adapters[s.id];
    if (!run || !s.capabilities.includes(capability)) continue;
    const log = (status: Attempt["status"], detail = "") => attempts.push({ id: s.id, name: s.name, tier: s.tier, status, detail });
    let key = "";
    if (s.auth === "key") {
      key = env[s.envKey ?? ""]?.trim() ?? "";
      if (!key) {
        log("SKIPPED", `${s.envKey} is not set`);
        continue;
      }
    }
    const hold = opts.budget?.take(s);
    if (hold) {
      log("SKIPPED", hold);
      continue;
    }
    try {
      const data = await run(key);
      if (isEmpty(data) || (opts.accept && !opts.accept(data as T))) {
        log("EMPTY", "answered without usable data");
        continue;
      }
      log("OK");
      return { status: "OK", data: data as T, source: s.id, attempts };
    } catch (err) {
      const raw = err instanceof Error ? (err.name === "TimeoutError" ? "timed out" : err.message) : "failed";
      // Keys travel in some vendor URLs, so never let one reach a log or the screen.
      const detail = (key ? raw.split(key).join("[key]") : raw).slice(0, 140);
      opts.budget?.fail(s, detail);
      log("ERROR", detail);
    }
  }
  const reason = attempts.length ? attempts.map((a) => `${a.name}: ${a.detail}`).join("; ") : "no source offers this";
  return { status: "MISSING", data: null, source: null, reason, attempts };
}

/** For the Ops tab. Says whether a key exists, never what it is. */
export function sourceRegistry(env: Env = process.env) {
  return DATA_SOURCES.map((s) => ({
    id: s.id,
    name: s.name,
    tier: s.tier,
    capabilities: s.capabilities,
    home: s.home,
    note: s.note ?? "",
    attribution: s.attribution ?? null,
    ready: s.auth !== "key" || Boolean(env[s.envKey ?? ""]?.trim()),
    envKey: s.envKey ?? null,
  }));
}
export type SourceRow = ReturnType<typeof sourceRegistry>[number];
