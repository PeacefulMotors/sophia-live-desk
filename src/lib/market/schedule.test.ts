import assert from "node:assert/strict";
import { test } from "node:test";
import { allEvents, calendarCoverage, etToUtcIso, isEasternDst, upcoming } from "./schedule.ts";

test("Eastern time converts correctly across DST", () => {
  assert.equal(etToUtcIso("2027-01-13", 8, 30), "2027-01-13T13:30:00.000Z"); // EST
  assert.equal(etToUtcIso("2027-03-10", 8, 30), "2027-03-10T13:30:00.000Z"); // before Mar 14
  assert.equal(etToUtcIso("2027-04-13", 8, 30), "2027-04-13T12:30:00.000Z"); // EDT
  assert.equal(etToUtcIso("2027-03-17", 14, 0), "2027-03-17T18:00:00.000Z"); // FOMC in EDT
  assert.equal(etToUtcIso("2027-11-17", 14, 0), "2027-11-17T19:00:00.000Z"); // EST again
  assert.equal(isEasternDst(2027, 11, 7), false);
  assert.equal(isEasternDst(2027, 11, 6), true);
});

test("the week after Dec 20 2026 contains the Jan 8 jobs report", () => {
  const ev = upcoming(new Date("2026-12-20T16:00:00Z"), 30);
  const jobs = ev.find((e) => e.id === "nfp-2027-01-08");
  assert.ok(jobs, "Jan 8 jobs report must be on the calendar");
  assert.equal(jobs!.at, "2027-01-08T13:30:00.000Z");
  assert.ok(ev.find((e) => e.id === "cpi-2027-01-13"));
  assert.ok(ev.find((e) => e.id === "fomc-2027-01-27") === undefined, "Jan 27 is beyond the 30-day horizon");
});

test("events are sorted, unique and flagged high impact", () => {
  const ev = allEvents();
  assert.equal(new Set(ev.map((e) => e.id)).size, ev.length);
  assert.deepEqual([...ev].sort((a, b) => a.at.localeCompare(b.at)), ev);
  assert.ok(ev.every((e) => e.impact === "high"));
});

test("coverage warns before the table runs out", () => {
  assert.equal(calendarCoverage(new Date("2026-12-20T00:00:00Z")).ok, true);
  assert.equal(calendarCoverage(new Date("2027-06-25T00:00:00Z")).ok, false);
});
