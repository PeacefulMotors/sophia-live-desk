import { test } from "node:test";
import assert from "node:assert/strict";
import { analyze, findTrades } from "./finder.ts";
import { railsFor } from "./gates.ts";
import { buildCandidates, modeledChain, probAbove } from "./strategies.ts";
import { execute, newLedger, PaperBroker } from "./execution.ts";

function bars(start: number, dailyPct: number, n = 120, noise = 0.004) {
  let p = start;
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 2;
  return Array.from({ length: n }, (_, i) => {
    const o = p;
    p = p * (1 + dailyPct + rnd() * noise);
    return { t: i * 86400_000, o, h: Math.max(o, p) * 1.003, l: Math.min(o, p) * 0.997, c: p, v: 1e6 };
  });
}
const ctx = { spyTrend: "up" as const, openPositions: 0, events: [], cpiVerified: true };

test("probAbove sanity", () => {
  assert.ok(Math.abs(probAbove(100, 100, 0, 0.2, 0.1) - 0.49) < 0.02);
  assert.ok(probAbove(100, 90, 0, 0.2, 0.1) > 0.9);
});

test("analyze: uptrend → bullish, downtrend → bearish, chop → skip", () => {
  assert.equal((analyze("UP", bars(100, 0.003)) as { direction: string }).direction, "bullish");
  assert.equal((analyze("DN", bars(100, -0.003)) as { direction: string }).direction, "bearish");
  const chop = Array.from({ length: 120 }, (_, i) => { const c = 100 + 3 * Math.sin(i / 2); return { t: i, o: c, h: c + 1, l: c - 1, c, v: 1 }; });
  assert.ok("skip" in analyze("FLAT", chop));
});

test("builder: bullish makes calls/bull spreads/credit/shares; bearish makes puts/bear spreads", () => {
  const sig = analyze("UP", bars(50, 0.003)) as Exclude<ReturnType<typeof analyze>, { skip: string }>;
  const chain = modeledChain(sig.price, sig.rv * 0.8, 30, "2027-01-15");
  const { candidates } = buildCandidates(sig, chain, railsFor(5000));
  const kinds = new Set(candidates.map((c) => c.strategy));
  for (const k of ["long_call", "bull_call_debit", "bull_put_credit", "shares"]) assert.ok(kinds.has(k as never), k);

  const bear = analyze("DN", bars(50, -0.003)) as Exclude<ReturnType<typeof analyze>, { skip: string }>;
  const bk = new Set(buildCandidates(bear, modeledChain(bear.price, bear.rv * 0.8, 30, "2027-01-15"), railsFor(5000)).candidates.map((c) => c.strategy));
  for (const k of ["long_put", "bear_put_debit", "bear_call_credit"]) assert.ok(bk.has(k as never), k);
});

test("every candidate fits the account's risk budget, at any account size", () => {
  for (const acct of [100, 300, 1000, 5000, 25_000, 100_000]) {
    const rails = railsFor(acct);
    const { findings } = findTrades(
      [
        { symbol: "UP", bars: bars(40, 0.003) },
        { symbol: "BIG", bars: bars(400, 0.003) },
        { symbol: "DN", bars: bars(60, -0.003) },
      ],
      rails,
      ctx,
    );
    for (const f of findings) {
      assert.ok(f.best.maxLossPerUnit * f.best.qty <= rails.maxRisk + 1e-6, `${acct} ${f.symbol} ${f.best.strategy}`);
      assert.ok(f.best.edge > 0);
    }
  }
});

test("modeled chain never reaches READY (needs live bid/ask + OI)", () => {
  const { findings } = findTrades([{ symbol: "UP", bars: bars(40, 0.003) }], railsFor(5000), ctx);
  for (const f of findings) if (f.best.structure !== "shares") assert.equal(f.packet.verdict, "NO TRADE");
});

test("live chain with real liquidity → READY and paper-fills through execute()", async () => {
  const b = bars(40, 0.003);
  const sig = analyze("UP", b) as Exclude<ReturnType<typeof analyze>, { skip: string }>;
  const chain = modeledChain(sig.price, sig.rv * 0.8, 30, "2027-01-15");
  chain.modeled = false;
  for (const o of [...chain.calls, ...chain.puts]) o.oi = 1000;
  const rails = railsFor(2000);
  const { findings } = findTrades([{ symbol: "UP", bars: b, chain, sources: [{ source: "a", price: sig.price }, { source: "b", price: sig.price }] }], rails, ctx);
  const f = findings[0];
  assert.ok(f, "found a trade");
  assert.equal(f.packet.verdict, "READY FOR TALOS REVIEW", JSON.stringify(f.packet.gates));
  const now = Date.now();
  const r = await execute(
    { id: "f1", mode: "PAPER", symbol: "UP", legs: f.best.legs, qty: f.best.qty, limit: f.best.limit, quoteTime: new Date(now).toISOString(), card: f.card },
    { ledger: newLedger("d", 2000), ctx, paper: new PaperBroker(), rails, now: () => now },
  );
  assert.equal(r.ok, true, JSON.stringify(r));
});

import { funnel, pool } from "./funnel.ts";

test("funnel: whole market -> liquid -> shortlist with core ETFs first", () => {
  const rows = [
    ...Array.from({ length: 12000 }, (_, i) => ({ symbol: `S${i}`, last: 1 + (i % 300), changePct: (i % 17) - 8, volume: (i % 50) * 100_000, marketCap: (i % 40) * 1e8, kind: "equity" as const })),
    ...["SPY", "QQQ", "IWM"].map((s) => ({ symbol: s, last: 600, changePct: 0.5, volume: 5e7, marketCap: 0, kind: "etf" as const })),
    { symbol: "JUNKW", last: 10, changePct: 30, volume: 1e8, marketCap: 1e10, kind: "equity" as const },
    { symbol: "PENNY", last: 0.5, changePct: 40, volume: 1e9, marketCap: 1e9, kind: "equity" as const },
  ];
  const f = funnel(rows, { deep: 150 });
  assert.equal(f.total, 12005);
  assert.ok(f.liquid > 1000 && f.liquid < 12000);
  assert.equal(f.shortlist.length, 150);
  assert.deepEqual(f.shortlist.slice(0, 3), ["SPY", "QQQ", "IWM"]);
  assert.ok(!f.shortlist.includes("JUNKW") && !f.shortlist.includes("PENNY"));
});

test("pool respects concurrency and survives failures", async () => {
  let live = 0;
  let peak = 0;
  const r = await pool(Array.from({ length: 50 }, (_, i) => i), 8, async (i) => {
    live++;
    peak = Math.max(peak, live);
    await new Promise((res) => setTimeout(res, 2));
    live--;
    if (i % 10 === 0) throw new Error("x");
    return i * 2;
  });
  assert.ok(peak <= 8);
  assert.equal(r.filter((x) => x !== undefined).length, 45);
});
