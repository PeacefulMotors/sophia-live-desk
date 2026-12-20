// Compliance guard: every outbound market-data request goes through licensedFetch().
// Only hosts on the allowlist can be called; known unlicensed/scrape-only hosts are refused.
// Pure (no framework imports) so it is unit-testable with node --test.

export type SourceStatus = "licensed" | "public-domain";

export type SourceRule = {
  id: string;
  hosts: string[];
  status: SourceStatus;
  /** Where the terms live, so the owner can re-check them. */
  terms: string;
  /** Be a polite client: we stay below the provider's published or typical limit. */
  maxRps: number;
  personalUseOnly: boolean;
  needsContact?: boolean;
};

export const SOURCES: SourceRule[] = [
  { id: "alpaca", hosts: ["data.alpaca.markets", "paper-api.alpaca.markets"], status: "licensed", terms: "https://alpaca.markets/disclosures", maxRps: 3, personalUseOnly: true },
  { id: "sec-edgar", hosts: ["data.sec.gov", "www.sec.gov"], status: "public-domain", terms: "https://www.sec.gov/os/accessing-edgar-data", maxRps: 8, personalUseOnly: false, needsContact: true },
  { id: "fred", hosts: ["api.stlouisfed.org"], status: "licensed", terms: "https://fred.stlouisfed.org/docs/api/terms_of_use.html", maxRps: 2, personalUseOnly: false },
  { id: "bls", hosts: ["www.bls.gov", "api.bls.gov"], status: "public-domain", terms: "https://www.bls.gov/opub/copyright-information.htm", maxRps: 1, personalUseOnly: false },
  { id: "federal-reserve", hosts: ["www.federalreserve.gov"], status: "public-domain", terms: "https://www.federalreserve.gov/disclaimer.htm", maxRps: 1, personalUseOnly: false },
  { id: "unusual-whales", hosts: ["api.unusualwhales.com"], status: "licensed", terms: "https://unusualwhales.com/public-api", maxRps: 2, personalUseOnly: true, needsContact: false },
  { id: "flashalpha", hosts: ["lab.flashalpha.com", "api.flashalpha.com"], status: "licensed", terms: "https://flashalpha.com", maxRps: 1, personalUseOnly: true, needsContact: false },
  { id: "finnhub", hosts: ["finnhub.io"], status: "licensed", terms: "https://finnhub.io/terms-of-service", maxRps: 1, personalUseOnly: true },
];

/** Never call these from code. Unofficial endpoints or sites whose terms restrict automated extraction. */
export const BLOCKED_HOSTS = [
  "query1.finance.yahoo.com", "query2.finance.yahoo.com", "finance.yahoo.com",
  "api.nasdaq.com", "www.nasdaq.com", "quote.cnbc.com", "www.cnbc.com",
  "www.barchart.com", "www.tradingview.com", "www.morningstar.com",
  "www.cboe.com", "cdn.cboe.com", "www.marketwatch.com", "stooq.com",
];

export class UnlicensedSourceError extends Error {
  host: string;
  constructor(host: string, why: string) {
    super(`Blocked by compliance guard: ${host} (${why})`);
    this.name = "UnlicensedSourceError";
    this.host = host;
  }
}

export function ruleFor(url: string): SourceRule {
  const host = new URL(url).hostname.toLowerCase();
  if (BLOCKED_HOSTS.includes(host)) throw new UnlicensedSourceError(host, "not licensed for automated use");
  const rule = SOURCES.find((s) => s.hosts.includes(host));
  if (!rule) throw new UnlicensedSourceError(host, "host is not on the SOPHIA allowlist");
  return rule;
}

type Env = Record<string, string | undefined>;
export type LicensedDeps = {
  fetcher?: (url: string, init?: RequestInit) => Promise<Response>;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  env?: Env;
};

const lastCall = new Map<string, number>();

/** Honest User-Agent. SEC requires a way to contact you; we refuse to call it without one. */
export function userAgent(rule: SourceRule, env: Env): string {
  const contact = env.SOPHIA_CONTACT_EMAIL?.trim();
  if (rule.needsContact && !contact) throw new UnlicensedSourceError(rule.hosts[0]!, "set SOPHIA_CONTACT_EMAIL (SEC fair-access policy requires it)");
  return `SOPHIA-Live-Desk/2.0 (personal research${contact ? `; contact ${contact}` : ""})`;
}

export async function licensedFetch(url: string, init: RequestInit = {}, deps: LicensedDeps = {}): Promise<Response> {
  const env = deps.env ?? (typeof process !== "undefined" ? process.env : {});
  const now = deps.now ?? Date.now;
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const fetcher = deps.fetcher ?? ((u, i) => fetch(u, i));
  const rule = ruleFor(url);
  const gap = 1000 / rule.maxRps;
  const wait = (lastCall.get(rule.id) ?? 0) + gap - now();
  lastCall.set(rule.id, Math.max(now(), (lastCall.get(rule.id) ?? 0) + gap));
  if (wait > 0) await sleep(wait);
  const headers = { ...(init.headers as Record<string, string> | undefined), "User-Agent": userAgent(rule, env), Accept: "application/json" };
  return fetcher(url, { ...init, headers, signal: init.signal ?? AbortSignal.timeout(10_000) });
}

/** Test helper. */
export function _resetRateState() {
  lastCall.clear();
}

/**
 * Owner-controlled switch for the legacy public-page sources (Yahoo, CNBC, Nasdaq). They are NOT licensed for
 * automated use, so they are a fallback only, labelled "legacy" everywhere, and off when SOPHIA_LEGACY_SOURCES=off.
 */
export function legacyEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return (env.SOPHIA_LEGACY_SOURCES ?? "on").toLowerCase() !== "off";
}
