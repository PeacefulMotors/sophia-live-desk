/**
 * Max pain, gamma exposure and data-quality labels, computed from a real option chain.
 * A metric with nothing behind it is null here and MISSING on screen, never a guess.
 */
export type ChainRow = {
  expiration: string;
  strike: number;
  type: "call" | "put";
  openInterest: number | null;
  gamma?: number | null;
};
export type MetricStatus = { metric: string; status: "OK" | "PARTIAL" | "MISSING"; gap: string };

/** Strike where all open contracts of one expiry pay out the least. Null when no open interest was reported. */
export function maxPain(rows: ChainRow[], spot: number) {
  const open = rows.filter((r) => (r.openInterest ?? 0) > 0);
  if (!open.length) return null;
  const strikes = [...new Set(rows.map((r) => r.strike))].sort((a, b) => a - b);
  let best = { strike: strikes[0]!, pain: Infinity };
  for (const k of strikes) {
    let pain = 0;
    for (const r of open) pain += Math.max(0, r.type === "call" ? k - r.strike : r.strike - k) * r.openInterest! * 100;
    if (pain < best.pain) best = { strike: k, pain };
  }
  return { expiration: rows[0]!.expiration, strike: best.strike, distancePct: +(((best.strike - spot) / spot) * 100).toFixed(2) };
}

/**
 * Dollar gamma per 1% move, assuming dealers are long calls and short puts.
 * Free data shows open interest, not who holds it, so this is always an estimate.
 */
export function gammaExposure(rows: ChainRow[], spot: number) {
  const usable = rows.filter((r) => (r.openInterest ?? 0) > 0 && (r.gamma ?? 0) > 0);
  if (!usable.length) return null;
  const by = new Map<number, number>();
  let net = 0;
  let call = { strike: null as number | null, gex: 0 };
  let put = { strike: null as number | null, gex: 0 };
  for (const r of usable) {
    const g = (r.type === "call" ? 1 : -1) * r.gamma! * r.openInterest! * 100 * spot * spot * 0.01;
    net += g;
    by.set(r.strike, (by.get(r.strike) ?? 0) + g);
    if (r.type === "call" && g > call.gex) call = { strike: r.strike, gex: g };
    if (r.type === "put" && g < put.gex) put = { strike: r.strike, gex: g };
  }
  // The sign change closest to spot is the one that matters.
  const ks = [...by.keys()].sort((a, b) => a - b);
  let flip: number | null = null;
  for (let i = 1; i < ks.length; i++) {
    if (by.get(ks[i - 1]!)! * by.get(ks[i]!)! < 0 && (flip == null || Math.abs(ks[i]! - spot) < Math.abs(flip - spot))) flip = ks[i]!;
  }
  return {
    expiration: rows[0]!.expiration,
    netGexDollars: Math.round(net),
    regime: net >= 0 ? "POSITIVE GAMMA (Pinning / Mean-Reverting)" : "NEGATIVE GAMMA (Volatility Expanding)",
    callWallStrike: call.strike,
    putWallStrike: put.strike,
    zeroGammaStrike: flip,
  };
}

export const IV_RANK_GAP = "No free source publishes 52 weeks of past implied volatility. This compares today's ATM IV with the past year of realized volatility instead.";
export const GEX_GAP = "Real dealer positions are not public for free. This assumes dealers are long calls and short puts, uses open interest from the last clearing update, and covers one expiry.";

export function optionMetricStatus(x: { chain: boolean; iv: boolean; ivRank: boolean; maxPain: boolean; gex: boolean }): MetricStatus[] {
  const noChain = "No free source returned a usable chain.";
  const row = (metric: string, have: boolean, status: "OK" | "PARTIAL", gap: string, missing = noChain): MetricStatus => (have ? { metric, status, gap } : { metric, status: "MISSING", gap: missing });
  return [
    row("Option chain", x.chain, "OK", ""),
    row("IV and Greeks", x.iv, "OK", "Computed here with Black-Scholes from quote midpoints, 4% rate, no dividends."),
    row("Max pain", x.maxPain, "OK", "One expiry.", "The chain carried no open interest."),
    row("IV rank and percentile", x.ivRank, "PARTIAL", IV_RANK_GAP),
    row("Gamma exposure (GEX)", x.gex, "PARTIAL", GEX_GAP, "The chain carried no open interest or gamma."),
    { metric: "True 52 week IV history", status: "MISSING", gap: "No free source publishes it." },
    { metric: "Dealer positioning and dark pool prints", status: "MISSING", gap: "No free source publishes it." },
  ];
}
