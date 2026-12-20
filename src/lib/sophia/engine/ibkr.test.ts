import { test } from "node:test";
import assert from "node:assert/strict";
import { IbkrBroker, type Fetcher } from "./ibkr.server.ts";
import type { OrderIntent } from "./execution.ts";

type Route = (method: string, path: string, body: unknown) => unknown;
function fake(route: Route) {
  const calls: string[] = [];
  const f: Fetcher = async (url, init) => {
    const path = url.replace("http://gw/v1/api", "");
    const method = init?.method ?? "GET";
    calls.push(`${method} ${path}`);
    const out = route(method, path, init?.body ? JSON.parse(init.body) : undefined);
    return { ok: out !== undefined, status: out === undefined ? 404 : 200, json: async () => out };
  };
  return { f, calls };
}

const intent: OrderIntent = {
  id: "t1",
  mode: "PAPER",
  symbol: "SPY",
  legs: [{ instrument: "SPY 2027-01-15 600C", side: "BUY", ratio: 1, bid: 10, ask: 10.2, multiplier: 100 }],
  qty: 1,
  limit: 10.15,
  quoteTime: new Date().toISOString(),
  card: { maxLossPerUnit: 1015.65 } as never,
};

const base: Route = (m, p) => {
  if (p === "/iserver/auth/status") return { authenticated: true, connected: true };
  if (p === "/iserver/accounts") return { accounts: ["DU123"] };
  if (p.startsWith("/iserver/secdef/search")) return [{ symbol: "SPY", conid: 756733 }];
  if (p.startsWith("/iserver/secdef/info")) return [{ conid: 999, maturityDate: "20270115", strike: 600, right: "C", multiplier: "100" }, { conid: 998, maturityDate: "20270115", strike: 600, right: "P" }];
  if (p.endsWith("/orders/whatif")) return { amount: { commission: "0.65" } };
  return undefined;
};
const opts = (f: Fetcher) => ({ baseUrl: "http://gw/v1/api", accountId: "DU123", mode: "PAPER" as const, expectPaper: true, fetcher: f, sleep: async () => {}, pollMs: 0 });

test("refuses a live account id while expecting paper", () => {
  assert.throws(() => new IbkrBroker({ ...opts(fake(base).f), accountId: "U999" }), /not a paper account/);
});

test("resolves the exact call contract (not the put) and fills", async () => {
  let placed: unknown;
  const { f } = fake((m, p, b) => {
    if (p === "/iserver/account/DU123/orders" && m === "POST") return (placed = b), [{ order_id: "555" }];
    if (p === "/iserver/account/order/status/555") return { order_status: "Filled", cum_fill: 1, average_price: 10.12, commission: 0.65, order_id: "555" };
    return base(m, p, b);
  });
  const fill = await new IbkrBroker(opts(f)).submit(intent);
  assert.equal((placed as { orders: { conid: number; orderType: string }[] }).orders[0].conid, 999);
  assert.equal((placed as { orders: { orderType: string }[] }).orders[0].orderType, "LMT");
  assert.equal(fill.netPrice, 10.12);
  assert.equal(fill.cashOut, 1012.65);
});

test("never auto-confirms an IBKR prompt", async () => {
  const { f, calls } = fake((m, p, b) => {
    if (p === "/iserver/account/DU123/orders") return [{ id: "r1", message: ["Price exceeds 3% of last"] }];
    if (p === "/iserver/reply/r1") return {};
    return base(m, p, b);
  });
  await assert.rejects(new IbkrBroker(opts(f)).submit(intent), /NOT placed/);
  assert.ok(calls.includes("POST /iserver/reply/r1"));
});

test("unfilled order is cancelled and reported", async () => {
  let t = 0;
  const { f, calls } = fake((m, p, b) => {
    if (p === "/iserver/account/DU123/orders") return [{ order_id: "777" }];
    if (p === "/iserver/account/order/status/777") return { order_status: m === "GET" && calls.some((c) => c.startsWith("DELETE")) ? "Cancelled" : "Submitted", cum_fill: 0 };
    if (m === "DELETE") return {};
    return base(m, p, b);
  });
  const b = new IbkrBroker({ ...opts(f), fillTimeoutMs: 3, clock: () => new Date(t++) });
  await assert.rejects(b.submit(intent), /cancelled/);
  assert.ok(calls.some((c) => c === "DELETE /iserver/account/DU123/order/777"));
});

test("contract mismatch (no exact expiry) is refused", async () => {
  const { f } = fake((m, p, b) => (p.startsWith("/iserver/secdef/info") ? [{ conid: 1, maturityDate: "20270122", strike: 600, right: "C" }] : base(m, p, b)));
  await assert.rejects(new IbkrBroker(opts(f)).submit(intent), /no exact contract/);
});
