// Trade finder: bars -> signal -> every strategy -> gates -> ranked trade cards.
import type { Bar } from "../types.ts";
import { sophiaReview, type MarketContext, type Rails, type SophiaPacket } from "./gates.ts";
import { buildCandidates, modeledChain, toCard, type Candidate, type Chain, type Signal } from "./strategies.ts";

const sma = (xs: number[], n: number) => xs.slice(-n).reduce((s, v) => s + v, 0) / Math.min(n, xs.length);

export function analyze(symbol: string, bars: Bar[], sources?: { source: string; price: number }[]): Signal | { skip: string } {
  if (bars.length < 60) return { skip: `${symbol}: need 60+ daily bars, have ${bars.length}` };
  const c = bars.map((b) => b.c);
  const price = c[c.length - 1];
  const s20 = sma(c, 20);
  const s50 = sma(c, 50);
  const ret20 = price / c[c.length - 21] - 1;
  const rets = c.slice(-21).map((v, i, a) => (i ? Math.log(v / a[i - 1]) : 0)).slice(1);
  const mean = rets.reduce((s, v) => s + v, 0) / rets.length;
  const rv = Math.sqrt(rets.reduce((s, v) => s + (v - mean) ** 2, 0) / (rets.length - 1)) * Math.sqrt(252);
  const trs = bars.slice(-15).map((b, i, a) => (i ? Math.max(b.h - b.l, Math.abs(b.h - a[i - 1].c), Math.abs(b.l - a[i - 1].c)) : b.h - b.l)).slice(1);
  const atr = trs.reduce((s, v) => s + v, 0) / trs.length;

  // trend must be real, not noise: 20-day move ≥ 0.75 sigma of normal 20-day noise,
  // and the 20/50-day averages separated by ≥ 1%
  const noise20 = Math.max(rv, 0.05) * Math.sqrt(20 / 252);
  const strength = ret20 / noise20;
  const sep = (s20 - s50) / s50;
  let direction: Signal["direction"] | null = null;
  if (price > s20 && sep >= 0.01 && strength >= 0.75) direction = "bullish";
  else if (price < s20 && sep <= -0.01 && strength <= -0.75) direction = "bearish";
  if (!direction)
    return { skip: `${symbol}: no clean trend (20d move ${(ret20 * 100).toFixed(1)}% = ${strength.toFixed(2)}σ, 20/50 gap ${(sep * 100).toFixed(1)}%)` };
  // conservative drift: a third of the 20-day trend, annualized, capped at ±10%/yr.
  // A short trend is weak evidence; edge should come mostly from option pricing, not hope.
  const drift = Math.max(-0.1, Math.min(0.1, (ret20 * 252) / 20 / 3));
  return { symbol, price, direction, rv: Math.max(rv, 0.05), drift, atr, strength, sources };
}

export type Finding = {
  symbol: string;
  signal: Signal;
  best: Candidate;
  card: ReturnType<typeof toCard>;
  packet: SophiaPacket;
  alternatives: Candidate[];
  rejected: string[];
};

export type ScanInput = { symbol: string; bars: Bar[]; chain?: Chain; sources?: { source: string; price: number }[] };

export function findTrades(inputs: ScanInput[], rails: Rails, ctx: MarketContext, now = new Date()) {
  const findings: Finding[] = [];
  const skipped: string[] = [];
  const entryTime = now.toISOString();
  for (const inp of inputs) {
    const sig = analyze(inp.symbol, inp.bars, inp.sources);
    if ("skip" in sig) {
      skipped.push(sig.skip);
      continue;
    }
    const exp = new Date(now.getTime() + 30 * 86400_000).toISOString().slice(0, 10);
    const chain = inp.chain ?? modeledChain(sig.price, sig.rv * 1.1, 30, exp);
    const { candidates, rejected } = buildCandidates(sig, chain, rails);
    const positive = candidates.filter((c) => c.edge > 0);
    if (!positive.length) {
      skipped.push(`${inp.symbol}: ${candidates.length ? "no strategy with positive edge" : rejected.join("; ") || "nothing fits"}`);
      continue;
    }
    const best = positive[0];
    const card = toCard(best, sig, entryTime);
    findings.push({ symbol: inp.symbol, signal: sig, best, card, packet: sophiaReview(card, ctx, rails), alternatives: positive.slice(1), rejected });
  }
  findings.sort((a, b) => Number(b.packet.verdict === "READY FOR TALOS REVIEW") - Number(a.packet.verdict === "READY FOR TALOS REVIEW") || b.best.edge - a.best.edge);
  return { findings, skipped };
}
