import { test } from "node:test";
import assert from "node:assert/strict";
import {
  APPROVAL_TTL_MS,
  approvalPayload,
  closePosition,
  execute,
  newLedger,
  PaperBroker,
  realisticNet,
  reconcile,
  type BrokerAdapter,
  type Leg,
  type OrderIntent,
} from "./execution.ts";
import { signApproval, verifyApproval } from "./approval.server.ts";

const NOW = Date.parse("2026-12-14T15:05:00Z");
const now = () => NOW;
const SECRET = "x".repeat(40);

const ctx = { spyTrend: "up" as const, events: [], cpiVerified: true };

// tiny SPY debit spread: buy 0.10/0.12, sell 0.09/0.11 → mid 0.01
const legs: Leg[] = [
  { instrument: "SPY 2026-12-31 760C", side: "BUY", ratio: 1, bid: 0.1, ask: 0.12, multiplier: 100 },
  { instrument: "SPY 2026-12-31 765C", side: "SELL", ratio: 1, bid: 0.09, ask: 0.11, multiplier: 100 },
];

function intent(over: Partial<OrderIntent> = {}): OrderIntent {
  return {
    id: "t1",
    mode: "PAPER",
    symbol: "SPY",
    legs,
    qty: 1,
    limit: 0.02,
    quoteTime: new Date(NOW - 5_000).toISOString(),
    card: {
      symbol: "SPY",
      entryTime: "2026-12-14T09:05:00-06:00",
      structure: "debit_spread",
      direction: "bullish",
      debit: 0,
      qty: 1,
      maxLossPerUnit: 3.3,
      maxGainPerUnit: 3.7,
      pop: 0.5,
      legSpreadPct: 0.1,
      minOpenInterest: 500,
      fillPrice: 0.01,
      target: 0.03,
      stop: 0.005,
      sources: [
        { source: "yahoo", price: 760 },
        { source: "cnbc", price: 760.2 },
      ],
    },
    ...over,
  };
}

const paper = new PaperBroker(() => new Date(NOW));

test("realistic net crosses part of the spread, not mid", () => {
  const n = realisticNet(legs);
  assert.equal(n.mid.toFixed(2), "0.01");
  assert.equal(n.worst.toFixed(2), "0.03");
  assert.equal(n.expected, 0.02, "0.015 rounds against us to 0.02");
  assert.ok(n.expected > n.mid && n.expected <= n.worst);
});

test("E2E paper: card → gates → rails → fill → ledger → close → reconcile", async () => {
  const r = await execute(intent(), { ledger: newLedger("2026-12-14"), ctx, paper, now });
  assert.equal(r.ok, true, JSON.stringify(r));
  if (!r.ok) return;
  assert.equal(r.fill.mode, "PAPER");
  assert.ok(r.fill.fees > 0, "fees charged like a real broker");
  assert.equal(r.ledger.positions.length, 1);
  assert.equal(r.ledger.scoreHistory.length, 1);
  assert.ok(r.ledger.cash < 300);
  assert.deepEqual(reconcile(r.ledger, [{ symbol: "SPY", qty: 1 }]).inSync, true);
  assert.equal(reconcile(r.ledger, []).inSync, false);

  const exit: Leg[] = [
    { instrument: "SPY 2026-12-31 760C", side: "SELL", ratio: 1, bid: 0.3, ask: 0.32, multiplier: 100 },
    { instrument: "SPY 2026-12-31 765C", side: "BUY", ratio: 1, bid: 0.1, ask: 0.12, multiplier: 100 },
  ];
  const closed = closePosition(r.ledger, "t1", exit);
  assert.equal(closed.positions.length, 0);
  assert.ok(closed.realizedToday > 0);
});

test("duplicate intent id is rejected", async () => {
  const first = await execute(intent(), { ledger: newLedger("d"), ctx, paper, now });
  assert.ok(first.ok);
  if (!first.ok) return;
  const again = await execute(intent(), { ledger: first.ledger, ctx, paper, now });
  assert.equal(again.ok, false);
});

test("stale quote is rejected", async () => {
  const r = await execute(intent({ quoteTime: new Date(NOW - 120_000).toISOString() }), { ledger: newLedger("d"), ctx, paper, now });
  assert.equal(r.ok, false);
  if (!r.ok) assert.equal(r.stage, "quote");
});

test("limit below realistic price does not fill (like a real limit order)", async () => {
  const r = await execute(intent({ limit: 0.01 }), { ledger: newLedger("d"), ctx, paper, now });
  assert.equal(r.ok, false);
  if (!r.ok) assert.equal(r.stage, "broker");
});

test("daily loss limit blocks new entries", async () => {
  const l = { ...newLedger("d"), realizedToday: -30 };
  const r = await execute(intent(), { ledger: l, ctx, paper, now });
  assert.equal(r.ok, false);
  if (!r.ok) assert.equal(r.stage, "rails");
});

test("gate failure blocks before broker", async () => {
  const r = await execute(intent(), { ledger: newLedger("d"), ctx: { ...ctx, spyTrend: "down" as const }, paper, now });
  assert.equal(r.ok, false);
  if (!r.ok) assert.equal(r.stage, "gates");
});

// ---- LIVE slot ----
const ACC_OK = { ok: true, errors: [] as string[] };
class FakeLive implements BrokerAdapter {
  name = "fake-live";
  mode = "LIVE" as const;
  calls = 0;
  async submit(i: OrderIntent) {
    this.calls++;
    return { intentId: i.id, mode: "LIVE" as const, symbol: i.symbol, qty: i.qty, netPrice: 0.02, fees: 1.3, cashOut: 3.3, maxLoss: 3.3, time: new Date(NOW).toISOString(), broker: this.name };
  }
}

function unlockedLedger() {
  return { ...newLedger("d"), scoreHistory: Array(10).fill(8), humanMustApprove: true };
}

function approved(i: OrderIntent, secret = SECRET, exp = NOW + 60_000) {
  return { ...i, approval: `${exp}.${signApproval(approvalPayload(i, exp), secret)}` };
}

test("LIVE refused when env flag off, even with everything else", async () => {
  const live = new FakeLive();
  const i = approved(intent({ mode: "LIVE" }));
  const r = await execute(i, { ledger: unlockedLedger(), ctx, paper, live, verifyApproval, accuracy: ACC_OK, env: { SOPHIA_OWNER_SECRET: SECRET }, now });
  assert.equal(r.ok, false);
  if (!r.ok) assert.equal(r.stage, "live-lock");
  assert.equal(live.calls, 0);
});

test("LIVE refused when unlock criteria not met", async () => {
  const live = new FakeLive();
  const i = approved(intent({ mode: "LIVE" }));
  const r = await execute(i, { ledger: newLedger("d"), ctx, paper, live, verifyApproval, accuracy: ACC_OK, env: { SOPHIA_LIVE_ENABLED: "true", SOPHIA_OWNER_SECRET: SECRET }, now });
  assert.equal(r.ok, false);
  if (!r.ok) assert.ok(r.reasons.some((x) => x.includes("consecutive")));
  assert.equal(live.calls, 0);
});

test("LIVE refused without approval, with tampered qty, with expired token", async () => {
  const live = new FakeLive();
  const env = { SOPHIA_LIVE_ENABLED: "true", SOPHIA_OWNER_SECRET: SECRET };
  const base = intent({ mode: "LIVE" });
  const none = await execute(base, { ledger: unlockedLedger(), ctx, paper, live, verifyApproval, accuracy: ACC_OK, env, now });
  const tampered = await execute({ ...approved(base), qty: 2 }, { ledger: unlockedLedger(), ctx, paper, live, verifyApproval, accuracy: ACC_OK, env, now });
  const expired = await execute(approved(base, SECRET, NOW - 1), { ledger: unlockedLedger(), ctx, paper, live, verifyApproval, accuracy: ACC_OK, env, now });
  const tooLong = await execute(approved(base, SECRET, NOW + APPROVAL_TTL_MS + 1), { ledger: unlockedLedger(), ctx, paper, live, verifyApproval, accuracy: ACC_OK, env, now });
  for (const r of [none, tampered, expired, tooLong]) {
    assert.equal(r.ok, false);
    if (!r.ok) assert.equal(r.stage, "approval");
  }
  assert.equal(live.calls, 0);
});

test("LIVE goes to the live adapter only when every lock is satisfied", async () => {
  const live = new FakeLive();
  const r = await execute(approved(intent({ mode: "LIVE" })), {
    ledger: unlockedLedger(),
    ctx,
    paper,
    live,
    verifyApproval, accuracy: ACC_OK,
    env: { SOPHIA_LIVE_ENABLED: "true", SOPHIA_OWNER_SECRET: SECRET },
    now,
  });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(live.calls, 1);
  if (r.ok) assert.equal(r.ledger.scoreHistory.length, 10, "live fills do not pad the paper streak");
});

test("accuracy layer: LIVE without a report is refused; a failed report blocks PAPER too", async () => {
  const live = new FakeLive();
  const r1 = await execute(approved(intent({ mode: "LIVE" })), { ledger: unlockedLedger(), ctx, paper, live, verifyApproval, env: { SOPHIA_LIVE_ENABLED: "true", SOPHIA_OWNER_SECRET: SECRET }, now });
  assert.equal(r1.ok, false);
  assert.equal((r1 as { stage: string }).stage, "accuracy");
  const r2 = await execute(intent(), { ledger: newLedger("d"), ctx, paper, now, accuracy: { ok: false, errors: ["SPY: crossed market"] } });
  assert.equal((r2 as { stage: string }).stage, "accuracy");
});
