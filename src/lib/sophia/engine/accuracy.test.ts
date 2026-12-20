import { test } from "node:test";
import assert from "node:assert/strict";
import { bsDelta, bsPrice, checkNoNakedShort, checkParity, checkQuote, computeMaxLoss, crossCheck, parseOption, verifyAccuracy, yearsTo, type LegQuote } from "./accuracy.ts";

const NOW = Date.parse("2026-12-20T16:00:00Z");
const q = (instrument: string, bid: number, ask: number, extra: Partial<LegQuote> = {}): LegQuote => ({ instrument, bid, ask, multiplier: instrument.includes(" ") ? 100 : 1, ts: NOW - 1000, source: "ibkr", ...extra });

test("parses both OCC formats and rejects garbage", () => {
  assert.deepEqual(parseOption("SPY 2027-01-15 600C"), { underlying: "SPY", expiry: "2027-01-15", strike: 600, right: "C" });
  assert.deepEqual(parseOption("CRM   270115P00150000"), { underlying: "CRM", expiry: "2027-01-15", strike: 150, right: "P" });
  assert.equal(parseOption("SPY"), null);
});

test("Black-Scholes sanity: ATM call delta ~0.5+, put-call delta gap = 1, prices positive", () => {
  const T = yearsTo("2027-01-15", NOW);
  const dc = bsDelta(600, 600, T, 0.2, "C");
  const dp = bsDelta(600, 600, T, 0.2, "P");
  assert.ok(dc > 0.5 && dc < 0.6);
  assert.ok(Math.abs(dc - dp - 1) < 1e-9);
  assert.ok(bsPrice(600, 600, T, 0.2, "C") > 0);
});

test("quote checks catch crossed, stale, wide, multiplied-premium and below-intrinsic", () => {
  assert.match(checkQuote(q("SPY 2027-01-15 600C", 5, 4), NOW).join(), /crossed/);
  assert.match(checkQuote(q("SPY 2027-01-15 600C", 4, 5, { ts: NOW - 60_000 }), NOW).join(), /old/);
  assert.match(checkQuote(q("SPY 2027-01-15 600C", 3, 5), NOW).join(), /spread/);
  assert.match(checkQuote(q("SPY 2027-01-15 600C", 1200, 1210), NOW, 600).join(), /multiplied/);
  // a "put" priced like a deep ITM call -> wrong right
  assert.match(checkQuote(q("SPY 2027-01-15 500P", 0.4, 0.42), NOW, 600).join(), /^$/); // OTM put fine
  assert.match(checkQuote(q("SPY 2027-01-15 500C", 0.4, 0.42), NOW, 600).join(), /intrinsic/);
  assert.deepEqual(checkQuote(q("SPY 2027-01-15 600C", 10, 10.3), NOW, 600), []);
});

test("cross-source disagreement is caught; small differences pass", () => {
  assert.equal(crossCheck(q("X", 10, 10.2), q("X", 10.05, 10.25, { source: "yahoo" })), null);
  assert.match(crossCheck(q("X", 10, 10.2), q("X", 11, 11.2, { source: "yahoo" }))!, /disagree/);
});

test("put-call parity flags swapped legs", () => {
  const T = yearsTo("2027-01-15", NOW);
  const c = bsPrice(600, 600, T, 0.2, "C"), p = bsPrice(600, 600, T, 0.2, "P");
  const good = [q("SPY 2027-01-15 600C", c - 0.05, c + 0.05), q("SPY 2027-01-15 600P", p - 0.05, p + 0.05)];
  assert.deepEqual(checkParity(good, 600, NOW), []);
  const bad = [q("SPY 2027-01-15 600C", p - 0.05, p + 0.05), q("SPY 2027-01-15 600P", c + 9, c + 9.1)];
  assert.equal(checkParity(bad, 600, NOW).length, 1);
});

test("max loss recompute: debit, credit spread, naked short", () => {
  const debit = [{ instrument: "SPY 2027-01-15 600C", side: "BUY" as const, ratio: 1 }, { instrument: "SPY 2027-01-15 610C", side: "SELL" as const, ratio: 1 }];
  assert.equal(computeMaxLoss(debit, 4), 400);
  const credit = [{ instrument: "SPY 2027-01-15 590P", side: "SELL" as const, ratio: 1 }, { instrument: "SPY 2027-01-15 580P", side: "BUY" as const, ratio: 1 }];
  assert.equal(computeMaxLoss(credit, -2.5), 750);
  assert.equal(checkNoNakedShort(credit), null);
  assert.match(checkNoNakedShort([credit[0]])!, /naked/);
});

test("verifyAccuracy: LIVE needs second sources; mismatched builder max loss refused", () => {
  const T = yearsTo("2027-01-15", NOW);
  const c = bsPrice(600, 600, T, 0.2, "C");
  const leg = { instrument: "SPY 2027-01-15 600C", side: "BUY" as const, ratio: 1, quote: q("SPY 2027-01-15 600C", c - 0.05, c + 0.05, { iv: 0.2, delta: bsDelta(600, 600, T, 0.2, "C") }) };
  const base = { legs: [leg], spot: 600, netPerShare: c, now: NOW };
  assert.equal(verifyAccuracy({ ...base, requireConfirm: false }).ok, true);
  const live = verifyAccuracy({ ...base, requireConfirm: true });
  assert.equal(live.ok, false);
  assert.ok(live.errors.some((e) => /second/.test(e)));
  const ok = verifyAccuracy({ ...base, spotConfirm: 600.4, legs: [{ ...leg, confirm: { ...leg.quote, source: "yahoo" } }], requireConfirm: true });
  assert.equal(ok.ok, true, ok.errors.join());
  const wrong = verifyAccuracy({ ...base, requireConfirm: false, claimedMaxLossPerUnit: 50 });
  assert.ok(wrong.errors.some((e) => /max loss/.test(e)));
  const badDelta = verifyAccuracy({ ...base, requireConfirm: false, legs: [{ ...leg, quote: { ...leg.quote, delta: -0.5 } }] });
  assert.ok(badDelta.errors.some((e) => /sign/.test(e)));
});
