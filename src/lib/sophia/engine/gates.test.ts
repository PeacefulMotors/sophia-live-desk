import { test } from "node:test";
import assert from "node:assert/strict";
import { checkGates, executionScore, sophiaReview } from "./gates.ts";

const ctxOk = {
  spyClose: 760,
  spyVolume: 2,
  spyVolumeAvg20: 1,
  openPositions: 0,
  events: [],
  cpiVerified: true,
};

const goodCard = {
  symbol: "SPY",
  entryTime: "2026-12-14T09:05:00-06:00",
  structure: "debit_spread" as const,
  debit: 0.01,
  qty: 1,
  limitPrice: 0.01,
  fillPrice: 0.01,
  liveQuote: true,
  target: 0.03,
  stop: 0.005,
  sources: [
    { source: "yahoo", price: 760 },
    { source: "cnbc", price: 760.5 },
  ],
};

test("all-pass card is READY with score 10", () => {
  const p = sophiaReview(goodCard, ctxOk);
  assert.equal(p.verdict, "READY FOR TALOS REVIEW");
  assert.equal(p.execution.score, 10);
  assert.equal(p.live, "LOCKED");
});

test("G2 fails on FOMC inside 72h", () => {
  const g = checkGates(goodCard, { ...ctxOk, events: [{ kind: "FOMC", time: "2026-12-15T13:00:00-06:00" }] });
  assert.equal(g.find((x) => x.gate === "G2")?.verdict, "FAIL");
});

test("G2 rejects naive timestamp", () => {
  const g = checkGates({ ...goodCard, entryTime: "2026-12-14T09:05:00" }, ctxOk);
  assert.equal(g.find((x) => x.gate === "G2")?.verdict, "FAIL");
});

test("missing data is never scored upward", () => {
  const p = sophiaReview({ ...goodCard, sources: [] }, {});
  assert.equal(p.verdict, "NO TRADE");
  assert.ok(p.flagged.includes("G1") && p.flagged.includes("G6") && p.flagged.includes("G7"));
});

test("G5 and sizing fail on big debit", () => {
  const card = { ...goodCard, debit: 1.2, qty: 2 };
  const g = checkGates(card, ctxOk);
  assert.equal(g.find((x) => x.gate === "G5")?.verdict, "FAIL");
  assert.equal(executionScore(card, g).components.Sizing.points, 0);
});

test("G6 fails at 3 open positions", () => {
  const g = checkGates(goodCard, { ...ctxOk, openPositions: 3 });
  assert.equal(g.find((x) => x.gate === "G6")?.verdict, "FAIL");
});
