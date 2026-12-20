import assert from "node:assert/strict";
import { test } from "node:test";
import { _resetRateState, licensedFetch, ruleFor, UnlicensedSourceError } from "./licensed.ts";
import { buildChain, parseBars, parseSnapshots, pickExpiry } from "./alpaca.parse.ts";
import { lastEarningsRelease, parseRecentFilings, parseTickerMap } from "./sec.parse.ts";

const ok = (body: unknown) => async () => ({ ok: true, status: 200, json: async () => body }) as unknown as Response;

test("compliance guard refuses unlicensed and unknown hosts", async () => {
  for (const url of ["https://query1.finance.yahoo.com/v8/finance/chart/SPY", "https://api.nasdaq.com/api/screener/stocks", "https://quote.cnbc.com/x", "https://www.barchart.com/x", "https://random.example.com/x"]) {
    await assert.rejects(licensedFetch(url, {}, { fetcher: ok({}), env: {} }), UnlicensedSourceError);
  }
  assert.equal(ruleFor("https://data.alpaca.markets/v2/stocks/bars").id, "alpaca");
});

test("SEC calls require a contact email and send an honest user agent", async () => {
  _resetRateState();
  await assert.rejects(licensedFetch("https://data.sec.gov/submissions/CIK0000320193.json", {}, { fetcher: ok({}), env: {} }), /SOPHIA_CONTACT_EMAIL/);
  let ua = "";
  await licensedFetch("https://data.sec.gov/x", {}, { fetcher: async (_u, i) => { ua = (i?.headers as Record<string, string>)["User-Agent"]!; return ok({})(); }, env: { SOPHIA_CONTACT_EMAIL: "me@example.com" }, sleep: async () => {} });
  assert.match(ua, /SOPHIA-Live-Desk.*me@example\.com/);
  assert.doesNotMatch(ua, /Mozilla/);
});

test("rate limiter spaces calls to the provider cap", async () => {
  _resetRateState();
  let t = 1_000_000;
  const waits: number[] = [];
  const deps = { fetcher: ok({}), env: { SOPHIA_CONTACT_EMAIL: "a@b.co" }, now: () => t, sleep: async (ms: number) => { waits.push(ms); t += ms; } };
  for (let i = 0; i < 3; i++) await licensedFetch("https://data.sec.gov/x", {}, deps); // 8 rps => 125ms apart
  assert.equal(waits.length, 2);
  assert.ok(waits.every((w) => w >= 120 && w <= 125));
});

test("alpaca snapshots parse to quotes and skip empties", () => {
  const body = { SPY: { latestTrade: { p: 600.5, t: "2026-12-18T20:59:00Z" }, latestQuote: { bp: 600.4, ap: 600.6 }, prevDailyBar: { c: 598 } }, DEAD: {} };
  const q = parseSnapshots(body, "rth", "2026-12-18T21:00:00Z");
  assert.equal(q.length, 1);
  assert.equal(q[0]!.source, "alpaca");
  assert.equal(q[0]!.bid, 600.4);
  assert.ok(Math.abs(q[0]!.changePct - 0.4181) < 0.001);
});

test("alpaca bars parse and drop malformed rows", () => {
  const bars = parseBars({ bars: { SPY: [{ t: "2026-12-17T05:00:00Z", o: 1, h: 2, l: 0.5, c: 1.5, v: 10 }, { t: "bad", o: 1, h: 1, l: 1, c: 1, v: 1 }, { t: "2026-12-18T05:00:00Z", o: 0, h: 1, l: 1, c: 1, v: 1 }] } }, "SPY");
  assert.equal(bars.length, 1);
});

test("option chain: picks 21-45 DTE, keeps OI, drops crossed or empty quotes", () => {
  const now = Date.parse("2026-12-20T16:00:00Z");
  const mk = (exp: string, strike: number, type: "call" | "put") => ({ symbol: `SPY${exp}${type[0]}${strike}`, expiration_date: exp, strike_price: String(strike), type, open_interest: "500" });
  const exps = ["2027-01-02", "2027-01-22", "2027-03-19"];
  const contracts = exps.flatMap((e) => [590, 600, 610, 620].flatMap((k) => [mk(e, k, "call"), mk(e, k, "put")]));
  assert.equal(pickExpiry(contracts, now), "2027-01-22");
  const snaps = { snapshots: Object.fromEntries(contracts.map((c, i) => [c.symbol, { latestQuote: { bp: i === 0 ? 0 : 1.1, ap: 1.2 }, impliedVolatility: 0.2 }])) };
  const chain = buildChain("2027-01-22", contracts, snaps, now)!;
  assert.equal(chain.dte, 33);
  assert.equal(chain.calls.length, 4);
  assert.equal(chain.calls[0]!.oi, 500);
  assert.equal(buildChain("2027-01-22", contracts, {}, now), undefined);
});

test("SEC parsers: ticker map and last earnings release (8-K item 2.02)", () => {
  const map = parseTickerMap({ "0": { cik_str: 320193, ticker: "AAPL", title: "Apple" } });
  assert.equal(map.get("AAPL"), 320193);
  const filings = parseRecentFilings({ filings: { recent: { form: ["8-K", "10-Q", "8-K"], filingDate: ["2026-10-30", "2026-10-31", "2026-12-01"], accessionNumber: ["a", "b", "c"], items: ["2.02,9.01", "", "5.02"] } } });
  assert.equal(lastEarningsRelease(filings), "2026-10-30");
});

test("snapshot volumes feed the liquidity ranking", async () => {
  const { snapshotVolumes } = await import("./alpaca.parse.ts");
  const v = snapshotVolumes({ SPY: { dailyBar: { v: 123456 } }, XYZ: { prevDailyBar: { v: 99 } }, NONE: {} });
  assert.equal(v.get("SPY"), 123456);
  assert.equal(v.get("XYZ"), 99);
  assert.equal(v.has("NONE"), false);
});

test("chain merge: union strikes, tighter spread wins, OI filled, disagreeing strikes dropped", async () => {
  const { mergeChains } = await import("./chain.merge.ts");
  const mk = (q: { strike: number; bid: number; ask: number; oi?: number }[]) => ({ expiry: "2027-01-22", dte: 33, calls: q, puts: q });
  const a = mk([{ strike: 100, bid: 2, ask: 2.4 }, { strike: 105, bid: 1, ask: 1.2 }, { strike: 110, bid: 0.5, ask: 0.6 }]);
  const b = mk([{ strike: 100, bid: 2.05, ask: 2.2, oi: 900 }, { strike: 105, bid: 3, ask: 3.1, oi: 50 }, { strike: 115, bid: 0.2, ask: 0.3, oi: 10 }]);
  const m = mergeChains(a, b)!;
  const k = new Map(m.calls.map((c) => [c.strike, c]));
  assert.equal(k.get(100)!.ask, 2.2);
  assert.equal(k.get(100)!.oi, 900);
  assert.equal(k.has(105), false);
  assert.ok(k.has(110) && k.has(115));
  assert.equal(mergeChains(a, undefined), a);
});

test("unusual whales: parse flow alerts and compute bias", async () => {
  const { parseFlowAlerts, flowBias } = await import("./uw.parse.ts");
  const a = parseFlowAlerts({ data: [
    { ticker: "nvda", type: "call", strike: "200", expiry: "2027-01-15", total_premium: "500000", total_ask_side_prem: 400000, total_bid_side_prem: 100000, has_sweep: true },
    { ticker: "NVDA", type: "put", strike: "180", expiry: "2027-01-15", total_premium: 100000, total_ask_side_prem: 90000, total_bid_side_prem: 10000 },
    { ticker: "", total_premium: 5 },
  ] });
  assert.equal(a.length, 2);
  const b = flowBias(a).get("NVDA")!;
  assert.equal(b.count, 2);
  assert.ok(Math.abs(b.bias - (500000 - 100000) / 600000) < 1e-9);
  await assert.doesNotReject(async () => (await import("./licensed.ts")).ruleFor("https://api.unusualwhales.com/api/x"));
});
