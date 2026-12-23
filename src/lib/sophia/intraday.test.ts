import assert from "node:assert/strict";
import { test } from "node:test";
import { aggregateBars, bollinger, coverage, lastSessions, mergeBars, packBars, trendLine, unpackBars, volumeProfile } from "./intraday.ts";
import { LIMITS, loadIntraday, saveIntraday, type Store } from "./intraday-store.ts";
import type { Bar } from "./types.ts";

const OPEN = Date.parse("2026-12-22T14:30:00Z");
const bar = (i: number, l: number, h: number, v = 100, start = OPEN): Bar => ({ t: start + i * 60_000, o: l, h, l, c: h, v });
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-6 * Math.max(1, Math.abs(b)), `${a} vs ${b}`);

test("1m bars roll up into clock-aligned 3m bars", () => {
  const out = aggregateBars([bar(0, 10, 11), bar(1, 9, 12), bar(2, 10, 10.5), bar(3, 20, 21), bar(7, 30, 31)], 3);
  assert.deepEqual(out.map((b) => (b.t - OPEN) / 60_000), [0, 3, 6]);
  assert.deepEqual(out[0], { t: OPEN, o: 10, h: 12, l: 9, c: 10.5, v: 300 });
  assert.deepEqual(aggregateBars([], 3), []);
});
test("volume bins add up to the volume traded and spread each bar by price", () => {
  const p = volumeProfile([bar(0, 100, 110, 1000), bar(1, 100, 105, 500)], 10, 2);
  assert.equal(p.status, "OK");
  if (p.status !== "OK") return;
  near(p.bins.reduce((s, b) => s + b.volume, 0), 1500);
  near(p.bins[0]!.volume, 200);
  near(p.bins[9]!.volume, 100);
});
test("point of control, node and value area sit where the volume is", () => {
  const p = volumeProfile([bar(0, 100, 110, 1000), ...Array.from({ length: 40 }, (_, i) => bar(i + 1, 106.1, 106.4, 1000))], 10);
  assert.equal(p.status, "OK");
  if (p.status !== "OK") return;
  near(p.poc, 106.5);
  near(p.highVolumeNodes[0]!, 106.5);
  assert.ok(p.val <= p.poc && p.vah >= p.poc);
});
test("empty, short, flat or volume-free bars are MISSING", () => {
  assert.equal(volumeProfile([]).status, "MISSING");
  assert.match((volumeProfile([bar(0, 1, 2)]) as { reason: string }).reason, /have 1/);
  assert.equal(volumeProfile(Array.from({ length: 40 }, (_, i) => bar(i, 5, 5))).status, "MISSING");
  assert.equal(volumeProfile(Array.from({ length: 40 }, (_, i) => bar(i, 5, 6, 0))).status, "MISSING");
});
test("Bollinger is 20 bars and 2 deviations", () => {
  const b = bollinger(Array.from({ length: 21 }, (_, i) => bar(i, 1, i % 2 ? 11 : 9)));
  assert.equal(b[18], null);
  assert.deepEqual(b[19], { mid: 10, upper: 12, lower: 8 });
});
test("trend line follows a straight climb and needs 10 bars", () => {
  const t = trendLine(Array.from({ length: 12 }, (_, i) => bar(i, 1, 10 + i)))!;
  near(t.slope, 1);
  near(t.sigma, 0);
  assert.equal(trendLine([bar(0, 1, 2)]), null);
});
test("coverage names the part of two years that is missing", () => {
  const now = OPEN + 86_400_000;
  assert.equal(coverage("1m", [], now).status, "MISSING");
  const c = coverage("1m", [bar(0, 1, 2)], now);
  assert.equal(c.status, "PARTIAL");
  assert.equal(c.missing, "2024-12-23 to 2026-12-22");
  assert.equal(coverage("1d", [bar(0, 1, 2, 1, now - 729 * 86_400_000)], now).status, "OK");
});
test("newer bars replace the same minute and bad rows are dropped", () => {
  const m = mergeBars([bar(0, 1, 2), bar(1, 1, 2)], [bar(1, 1, 3), { ...bar(2, 1, 2), c: NaN }]);
  assert.deepEqual(m.map((b) => b.h), [2, 3]);
  assert.deepEqual(unpackBars(packBars(m)), m);
  assert.deepEqual(unpackBars([[1], "x", null]), []);
});

function memory(maxBytes = Infinity): Store & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    get length() { return map.size; },
    key: (i) => [...map.keys()][i] ?? null,
    getItem: (k) => map.get(k) ?? null,
    removeItem: (k) => void map.delete(k),
    setItem: (k, v) => {
      const used = [...map].reduce((s, [a, b]) => s + (a === k ? 0 : b.length), 0);
      if (used + v.length > maxBytes) throw new Error("QuotaExceededError");
      map.set(k, v);
    },
  };
}
test("browser cache keeps 8 symbols and 20 sessions, and drops stale ones", () => {
  const s = memory();
  for (let i = 0; i < 12; i++) saveIntraday(s, "S" + i, [bar(0, 1, 2)], OPEN + i);
  assert.equal(s.map.size, LIMITS.symbols);
  assert.equal(loadIntraday(s, "S0", OPEN + 20).length, 0);
  const days = Array.from({ length: 30 }, (_, i) => bar(0, 1, 2, 1, OPEN - i * 86_400_000));
  assert.equal(lastSessions(saveIntraday(s, "S11", days, OPEN + 20), 99).length, LIMITS.sessions);
  assert.equal(loadIntraday(s, "S11", OPEN + 21 + LIMITS.ttlMs).length, 0);
});
test("a full browser drops the oldest symbol and never throws", () => {
  const s = memory(100);
  saveIntraday(s, "A", [bar(0, 1, 2), bar(1, 1, 2)], 1);
  saveIntraday(s, "B", [bar(0, 1, 2), bar(1, 1, 2)], 2);
  assert.equal(s.map.size, 1);
  assert.equal(loadIntraday(s, "B", 3).length, 2);
  assert.equal(saveIntraday(memory(5), "C", [bar(0, 1, 2)], 3).length, 1);
});
