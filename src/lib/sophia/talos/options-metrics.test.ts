import assert from "node:assert/strict";
import { test } from "node:test";
import { gammaExposure, maxPain, optionMetricStatus, type ChainRow } from "./options-metrics.ts";

const row = (strike: number, type: "call" | "put", openInterest: number | null, gamma: number | null = 0.05): ChainRow => ({ expiration: "2027-01-15", strike, type, openInterest, gamma });

test("max pain is the strike that pays out least", () => {
  // Payout per share: 125 at 95, 75 at 100, 100 at 105.
  const m = maxPain([row(95, "call", 5), row(100, "call", 10), row(105, "call", 1), row(95, "put", 1), row(100, "put", 5), row(105, "put", 10)], 100);
  assert.equal(m?.strike, 100);
  assert.equal(m?.distancePct, 0);
});
test("no open interest means no max pain and no GEX", () => {
  const rows = [row(95, "call", null), row(100, "put", 0)];
  assert.equal(maxPain(rows, 100), null);
  assert.equal(gammaExposure(rows, 100), null);
  assert.equal(gammaExposure([row(100, "call", 10, null)], 100), null);
});
test("GEX in dollars, walls and flip", () => {
  const g = gammaExposure([row(95, "put", 100), row(105, "call", 300)], 100)!;
  // 0.05 * contracts * 100 shares * 100^2 * 1%
  assert.equal(g.netGexDollars, 100_000);
  assert.equal(g.callWallStrike, 105);
  assert.equal(g.putWallStrike, 95);
  assert.equal(g.zeroGammaStrike, 105);
  assert.match(g.regime, /^POSITIVE/);
});
test("labels never overstate: IV rank and GEX stay PARTIAL, everything is MISSING without a chain", () => {
  const all = Object.fromEntries(optionMetricStatus({ chain: true, iv: true, ivRank: true, maxPain: true, gex: true }).map((m) => [m.metric, m.status]));
  assert.equal(all["IV rank and percentile"], "PARTIAL");
  assert.equal(all["Gamma exposure (GEX)"], "PARTIAL");
  assert.equal(all["Max pain"], "OK");
  for (const m of optionMetricStatus({ chain: false, iv: false, ivRank: false, maxPain: false, gex: false })) {
    assert.equal(m.status, "MISSING");
    assert.ok(m.gap);
  }
});
