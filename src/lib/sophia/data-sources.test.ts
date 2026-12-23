import assert from "node:assert/strict";
import { test } from "node:test";
import { DATA_SOURCES, makeBudget, runChain, sourceRegistry } from "./data-sources.ts";

const boom = async () => {
  throw new Error("HTTP 429");
};

test("no primary or backup source needs a key or a sign-up", () => {
  assert.deepEqual(DATA_SOURCES.filter((s) => s.tier === "primary").map((s) => s.id), ["yahoo", "sec", "iex"]);
  for (const s of DATA_SOURCES) assert.equal(s.auth === "key", s.tier === "fallback", s.id);
  const tiers = DATA_SOURCES.map((s) => ["primary", "backup", "fallback"].indexOf(s.tier));
  assert.deepEqual(tiers, [...tiers].sort());
  assert.ok(DATA_SOURCES.find((s) => s.id === "iex")?.attribution?.text.includes("IEX"));
});
test("a working primary means no keyed vendor is called, even with a key set", async () => {
  let called = 0;
  const r = await runChain<number>("quote", { yahoo: async () => 1, finnhub: async () => (called++, 2) }, { env: { FINNHUB_API_KEY: "k" } });
  assert.equal(r.source, "yahoo");
  assert.equal(called, 0);
});
test("a keyed vendor fires only after primary and backup fail, and only with its key", async () => {
  const a = { yahoo: boom, cnbc: async () => null, finnhub: async () => 2, fmp: async (k: string) => (k === "k" ? 3 : null) };
  const r = await runChain<number>("quote", a, { env: { FMP_API_KEY: "k" } });
  assert.equal(r.source, "fmp");
  assert.deepEqual(r.attempts.map((x) => [x.id, x.status]), [["yahoo", "ERROR"], ["cnbc", "EMPTY"], ["finnhub", "SKIPPED"], ["fmp", "OK"]]);
});
test("nothing left means MISSING with the reasons", async () => {
  const r = await runChain<number>("quote", { yahoo: boom, tiingo: async () => 1 }, { env: {} });
  assert.equal(r.status, "MISSING");
  assert.equal(r.data, null);
  assert.match(r.status === "MISSING" ? r.reason : "", /TIINGO_API_KEY is not set/);
});
test("a key never shows up in an error or in the registry", async () => {
  const env = { FINNHUB_API_KEY: "SEKRET" };
  const r = await runChain<number>("quote", { finnhub: async (k) => { throw new Error("GET /q?token=" + k); } }, { env });
  assert.ok(!JSON.stringify([r, sourceRegistry(env)]).includes("SEKRET"));
  assert.equal(sourceRegistry(env).find((s) => s.id === "finnhub")?.ready, true);
});
test("free plan limits hold, and a vendor that refuses is rested", () => {
  let t = 0;
  const b = makeBudget(() => t);
  const s = DATA_SOURCES.find((x) => x.id === "massive")!;
  for (let i = 0; i < 5; i++) assert.equal(b.take(s), null);
  assert.match(b.take(s)!, /free plan limit/);
  t = 61_000;
  assert.equal(b.take(s), null);
  b.fail(s, "HTTP 429");
  assert.match(b.take(s)!, /resting/);
});
