import type { Chain, OptionQuote } from "../sophia/engine/strategies";

/**
 * Merge option chains for the same underlying from independent feeds. Same expiry: union of strikes; where both feeds
 * quote a strike the tighter (smaller) spread wins, and open interest / IV are filled from whichever feed has them.
 * A strike quoted by both feeds whose mids differ by more than `tol` is dropped (the feeds disagree, so it is untrusted).
 */
export function mergeChains(a: Chain | undefined, b: Chain | undefined, tol = 0.25): Chain | undefined {
  if (!a || !b) return a ?? b;
  if (a.expiry !== b.expiry) return (a.calls.length + a.puts.length) >= (b.calls.length + b.puts.length) ? a : b;
  const side = (x: OptionQuote[], y: OptionQuote[]): OptionQuote[] => {
    const by = new Map<number, OptionQuote>(x.map((q) => [q.strike, q]));
    for (const q of y) {
      const p = by.get(q.strike);
      if (!p) { by.set(q.strike, q); continue; }
      const mp = (p.bid + p.ask) / 2;
      const mq = (q.bid + q.ask) / 2;
      if (mp > 0 && Math.abs(mp - mq) / mp > tol && Math.abs(mp - mq) > 0.1) { by.delete(q.strike); continue; }
      const best = q.ask - q.bid < p.ask - p.bid ? q : p;
      by.set(q.strike, { ...best, oi: p.oi ?? q.oi, iv: p.iv ?? q.iv });
    }
    return [...by.values()].sort((m, n) => m.strike - n.strike);
  };
  return { ...a, calls: side(a.calls, b.calls), puts: side(a.puts, b.puts) };
}
