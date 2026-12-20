// Unusual Whales API (paid key, personal use only, no redistribution). Set UNUSUAL_WHALES_API_KEY in Netlify.
import { licensedFetch } from "./licensed";
import { flowBias, parseFlowAlerts, type FlowAlert } from "./uw.parse";

const BASE = "https://api.unusualwhales.com";
export const uwConfigured = () => !!process.env.UNUSUAL_WHALES_API_KEY;

async function get(path: string): Promise<unknown> {
  const res = await licensedFetch(`${BASE}${path}`, { headers: { Authorization: `Bearer ${process.env.UNUSUAL_WHALES_API_KEY}`, Accept: "application/json" } });
  if (!res.ok) throw new Error(`unusual whales ${res.status}`);
  return res.json();
}

let cache: { at: number; alerts: FlowAlert[] } | null = null;

/** Recent flow alerts market-wide (min premium filter), cached 60s. */
export async function flowAlerts(minPremium = 100_000): Promise<FlowAlert[]> {
  if (!uwConfigured()) return [];
  if (cache && Date.now() - cache.at < 60_000) return cache.alerts;
  const alerts = parseFlowAlerts(await get(`/api/option-trades/flow-alerts?min_premium=${minPremium}&limit=200`));
  cache = { at: Date.now(), alerts };
  return alerts;
}

export async function flowBySymbol() {
  return flowBias(await flowAlerts().catch(() => []));
}

/** Symbols with the heaviest unusual premium, for seeding the scan. */
export async function flowLeaders(n = 40): Promise<string[]> {
  return [...(await flowBySymbol())].sort((a, b) => b[1].premium - a[1].premium).slice(0, n).map(([s]) => s);
}
