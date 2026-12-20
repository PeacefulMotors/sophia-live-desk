// Pure parsers for Unusual Whales API responses. Field names follow the public docs; parsing is defensive because
// the shapes have not been checked against a live key yet.
type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === "object" ? (v as Obj) : {});
const num = (v: unknown) => (typeof v === "number" ? v : Number(v) || 0);
const rows = (b: unknown): Obj[] => { const d = obj(b).data ?? b; return Array.isArray(d) ? d.map(obj) : []; };

export type FlowAlert = { symbol: string; type: "call" | "put"; strike: number; expiry: string; premium: number; volOi: number; sweep: boolean; ask: boolean };

export function parseFlowAlerts(body: unknown): FlowAlert[] {
  return rows(body).map((r) => ({
    symbol: String(r.ticker ?? r.underlying_symbol ?? "").toUpperCase(),
    type: (String(r.type ?? r.option_type ?? "").toLowerCase().startsWith("p") ? "put" : "call") as "call" | "put",
    strike: num(r.strike),
    expiry: String(r.expiry ?? r.expiration ?? ""),
    premium: num(r.total_premium ?? r.premium),
    volOi: num(r.volume_oi_ratio ?? (num(r.open_interest) ? num(r.volume) / num(r.open_interest) : 0)),
    sweep: Boolean(r.has_sweep ?? r.is_sweep),
    ask: num(r.total_ask_side_prem) > num(r.total_bid_side_prem),
  })).filter((a) => a.symbol && a.premium > 0);
}

/** Per-symbol flow bias from alerts: +1 all bullish premium (ask-side calls / bid-side puts), -1 all bearish. */
export function flowBias(alerts: FlowAlert[]): Map<string, { bias: number; premium: number; count: number }> {
  const out = new Map<string, { bull: number; bear: number; count: number }>();
  for (const a of alerts) {
    const e = out.get(a.symbol) ?? { bull: 0, bear: 0, count: 0 };
    const bullish = (a.type === "call") === a.ask;
    if (bullish) e.bull += a.premium; else e.bear += a.premium;
    e.count++;
    out.set(a.symbol, e);
  }
  return new Map([...out].map(([k, e]) => [k, { bias: (e.bull - e.bear) / (e.bull + e.bear || 1), premium: e.bull + e.bear, count: e.count }]));
}
