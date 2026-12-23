import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import "../../../scripts/test-alias.mjs";

const { fetchDailyBarsFrom, fetchQuote } = await import("./chain.server.ts");
const real = globalThis.fetch;
const hosts: string[] = [];
const serve = (answer: (u: URL) => Response) => {
  hosts.length = 0;
  globalThis.fetch = async (input) => {
    const u = new URL(input instanceof Request ? input.url : String(input));
    hosts.push(u.hostname);
    return answer(u);
  };
};
const down = () => new Response("down", { status: 503 });
afterEach(() => {
  globalThis.fetch = real;
  delete process.env.FINNHUB_API_KEY;
  delete process.env.TIINGO_API_KEY;
});

test("free sources down and no keys: MISSING, and no keyed vendor is contacted", async () => {
  serve(down);
  const r = await fetchQuote("AAPL");
  assert.equal(r.status, "MISSING");
  assert.ok(hosts.some((h) => h.includes("yahoo")));
  assert.ok(!hosts.some((h) => h.includes("finnhub") || h.includes("tiingo")));
});
test("free sources down and a key set: the keyed vendor answers last", async () => {
  process.env.FINNHUB_API_KEY = "test-only";
  serve((u) => (u.hostname.includes("finnhub") ? Response.json({ c: 110, pc: 100, t: 1_766_500_000 }) : down()));
  const r = await fetchQuote("AAPL");
  assert.equal(r.source, "finnhub");
  assert.equal(r.data?.last, 110);
  assert.equal(r.data?.changePct.toFixed(2), "10.00");
  assert.ok(hosts.findIndex((h) => h.includes("yahoo")) < hosts.findIndex((h) => h.includes("finnhub")));
});
test("Yahoo's batch reply is read as the primary quote", async () => {
  serve((u) => (u.hostname.includes("yahoo") ? Response.json({ spark: { result: [{ symbol: "MSFT", response: [{ meta: { previousClose: 100, regularMarketPrice: 104 }, timestamp: [1_766_500_000, 1_766_500_300], indicators: { quote: [{ close: [101, null] }] } }] }] } }) : down()));
  const r = await fetchQuote("MSFT");
  assert.equal(r.source, "yahoo");
  assert.equal(r.data?.last, 101);
  assert.equal(r.data?.changePct.toFixed(2), "1.00");
  assert.equal(hosts.length, 1);
});
test("an index is never sent to a keyed vendor", async () => {
  process.env.FINNHUB_API_KEY = "test-only";
  serve(down);
  await fetchQuote("SPX");
  assert.ok(!hosts.some((h) => h.includes("finnhub")));
});
test("daily bars fail with a named reason instead of made-up candles", async () => {
  serve(down);
  await assert.rejects(fetchDailyBarsFrom("ZZZT"), /MISSING for ZZZT.*TIINGO_API_KEY is not set/);
});
