/* eslint-disable @typescript-eslint/ban-ts-comment */
// @ts-nocheck
import "../../../../scripts/test-alias.mjs";
import test from "node:test";
import assert from "node:assert/strict";
const { candleLens, technicalLens } = await import("./lenses.mjs");
const { bs, strategyMatrix, shapeChain, expectedMove, addSessions, impliedVol } = await import("./strategy.mjs");
const { locationPlan } = await import("./desk.mjs");

const bar = (i, o, h, l, c) => ({ t: 1.75e9 + i * 86400, date: new Date((1.75e9 + i * 86400) * 1000).toISOString().slice(0, 10), o, h, l, c, v: 1e6 });
const falling = Array.from({ length: 30 }, (_, i) => bar(i, 130 - i, 130.5 - i, 128.5 - i, 129 - i));

test("hammer needs a prior decline and carries the right date", () => {
  const b = [...falling, bar(30, 99.4, 100.2, 96, 100)];
  const p = candleLens(b, null).patterns.filter((x) => x.date === b[30].date);
  assert.ok(p.some((x) => x.pattern === "Hammer" && x.bias === "BULLISH"));
  assert.ok(!p.some((x) => x.pattern === "Hanging Man"));
});
test("bullish engulfing", () => {
  const b = [...falling, bar(30, 99.9, 102.2, 99.8, 102)];
  assert.ok(candleLens(b, null).patterns.some((x) => x.pattern === "Bullish Engulfing"));
});
test("location rule: calls wait at height, puts wait at depth", () => {
  const near = (last) => { const b = Array.from({ length: 40 }, (_, i) => bar(i, 100 + (i % 10), 101 + (i % 10), 99 + (i % 10), 100 + (i % 10))); b.push(bar(40, last, last + 0.5, last - 0.5, last)); const t = technicalLens(b, {}, null); return locationPlan(b, {}, t, t.atr, last); };
  const hi = near(109.5), lo = near(99.6);
  assert.equal(hi.bull.flag, "CHASING HEIGHT - WAIT FOR PULLBACK"); assert.equal(hi.bear.inZone, true);
  assert.equal(lo.bear.flag, "CHASING DEPTH - WAIT FOR BOUNCE"); assert.equal(lo.bull.inZone, true);
  assert.ok(lo.bull.stop < lo.rangeLow && hi.bear.stop > hi.rangeHigh);
});
test("strategy dollars add up", () => {
  const now = Date.parse("2026-12-23T17:00:00Z"), contracts = [];
  for (let k = 30; k <= 44; k++) { const c = Math.max(37 - k, 0) + 1.2 * Math.exp(-Math.abs(37 - k) / 3), p = Math.max(k - 37, 0) + 1.2 * Math.exp(-Math.abs(37 - k) / 3); for (const [type, m] of [["call", c], ["put", p]]) contracts.push({ expiration: "2027-01-22", strike: k, type, bid: m - 0.01, ask: m + 0.01, openInterest: 10, volume: 1 }); }
  const shaped = shapeChain({ contracts }, 37, now), em = expectedMove(shaped, 37, 40, now);
  const m = strategyMatrix({ shaped, spot: 37, em, earnings: null, now, plan: { bull: { target: 40, stop: 35, entryLimit: 37 }, supportStop: 35 }, stockQuote: { ask: 37.01 } });
  assert.equal(m.length, 9);
  for (const s of m.filter((x) => /debit/.test(x.id))) { const w = Math.abs(s.legs[0].strike - s.legs[1].strike) * 100; assert.ok(Math.abs(s.maxLoss + s.maxGain - w) < 0.02); assert.equal(s.maxLoss, s.entryDollars); assert.equal(s.legs[0].action, "BUY"); }
  for (const s of m.filter((x) => /credit/.test(x.id))) { const w = Math.abs(s.legs[0].strike - s.legs[1].strike) * 100; assert.ok(Math.abs(s.maxLoss + s.maxGain - w) < 0.02); assert.equal(s.maxGain, s.entryDollars); }
  assert.match(m.find((x) => x.id === "covered_call").requirement, /100 SHARES/);
  assert.match(m.find((x) => x.id === "cash_secured_put").requirement, /FULL COLLATERAL/);
});
test("no chain means MISSING, never invented", () => {
  const m = strategyMatrix({ shaped: null, spot: 50, em: null, earnings: null, now: Date.now(), chainNote: "none", plan: { bull: { target: 55, stop: 48, entryLimit: 50 }, supportStop: 48 }, stockQuote: {} });
  assert.equal(m.filter((x) => x.status === "MISSING").length, 8);
});
test("exit dates skip holidays and weekends", () => assert.equal(addSessions("2026-12-24", 1), "2026-12-28"));
test("implied volatility rejects impossible prices", () => assert.equal(impliedVol("call", 100, 90, 0.1, 5), null));
test("Greeks match a price bump", () => {
  for (const type of ["call", "put"]) {
    const at = (S, T, v) => bs(type, S, 105, T, v).price, g = bs(type, 100, 105, 0.25, 0.3);
    const close = (a, b) => assert.ok(Math.abs(a - b) < 2e-3, type + " " + a + " vs " + b);
    close(g.delta, (at(100.5, 0.25, 0.3) - at(99.5, 0.25, 0.3)) / 1);
    close(g.gamma, (at(102, 0.25, 0.3) - 2 * at(100, 0.25, 0.3) + at(98, 0.25, 0.3)) / 4);
    close(g.theta, at(100, 0.25 - 1 / 365, 0.3) - at(100, 0.25, 0.3));
    close(g.vega, (at(100, 0.25, 0.305) - at(100, 0.25, 0.295)));
  }
});
