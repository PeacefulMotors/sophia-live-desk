import { test } from "node:test";
import assert from "node:assert/strict";
import { checkGates, railsFor, sophiaReview, type MarketContext, type TradeCard } from "./gates.ts";

const rails = railsFor(300);
const ctx: MarketContext = { spyTrend: "up", openPositions: 0, events: [], cpiVerified: true };
const card: TradeCard = {
  symbol: "SPY",
  entryTime: "2026-12-14T09:05:00-06:00",
  structure: "debit_spread",
  direction: "bullish",
  debit: 0.8,
  qty: 1,
  maxLossPerUnit: 81.3,
  maxGainPerUnit: 118.7,
  pop: 0.5,
  notional: 80,
  legSpreadPct: 0.05,
  minOpenInterest: 500,
  limitPrice: 0.8,
  fillPrice: 0.8,
  liveQuote: true,
  target: 1.4,
  stop: 0.4,
  sources: [{ source: "a", price: 600 }, { source: "b", price: 600.5 }],
};
const g = (c: TradeCard, x = ctx, r = rails) => Object.fromEntries(checkGates(c, x, r).map((v) => [v.gate, v.verdict]));

test("rails scale with any account size", () => {
  assert.equal(railsFor(300).maxRisk, 15);
  assert.equal(railsFor(100).maxRisk, 5);
  assert.equal(railsFor(100_000, 0.01).maxRisk, 1000);
});

test("good card passes all gates; sizing fails at $300 but passes at $2,000", () => {
  assert.deepEqual(Object.values(g(card)), ["PASS", "PASS", "PASS", "PASS", "PASS", "PASS", "PASS"]);
  assert.equal(sophiaReview(card, ctx, rails).verdict, "NO TRADE"); // $81 risk > $15
  assert.equal(sophiaReview(card, ctx, railsFor(2000)).verdict, "READY FOR TALOS REVIEW");
});

test("G1 fails when trade fights SPY trend", () => {
  assert.equal(g(card, { ...ctx, spyTrend: "down" }).G1, "FAIL");
});

test("G2: weekly claims no longer block; FOMC does", () => {
  assert.equal(g(card, { ...ctx, events: [{ kind: "CLAIMS", time: "2026-12-17T07:30:00-06:00" }] }).G2, "PASS");
  assert.equal(g(card, { ...ctx, events: [{ kind: "FOMC", time: "2026-12-15T13:00:00-06:00" }] }).G2, "FAIL");
});

test("G3 liquidity: wide spread or thin OI fails", () => {
  assert.equal(g({ ...card, legSpreadPct: 0.3 }).G3, "FAIL");
  assert.equal(g({ ...card, minOpenInterest: 10 }).G3, "FAIL");
  assert.equal(g({ ...card, legSpreadPct: undefined }).G3, "FLAG");
});

test("G4 naked short fails; G5 negative edge fails", () => {
  assert.equal(g({ ...card, structure: "short_naked" }).G4, "FAIL");
  assert.equal(g({ ...card, pop: 0.2 }).G5, "FAIL");
});
