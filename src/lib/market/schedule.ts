// Official US macro event schedule (replaces the hardcoded December-only list).
// Sources, all government, verified Dec 20 2026:
//  CPI   https://www.bls.gov/schedule/news_release/cpi.htm
//  Jobs  https://www.bls.gov/schedule/news_release/empsit.htm
//  FOMC  https://www.federalreserve.gov/newsevents/pressreleases/monetary20261112a.htm (revised 2027 schedule)
// Re-verify each January. calendarCoverage() tells the desk when the table is running out.
import type { CalendarEvent } from "../sophia/types";

export const CPI_DATES = ["2027-01-13", "2027-02-11", "2027-03-10", "2027-04-13", "2027-05-12", "2027-06-10", "2027-07-14", "2027-08-11", "2027-09-14", "2027-10-14", "2027-11-10", "2027-12-10"];
export const JOBS_DATES = ["2027-01-08", "2027-02-05", "2027-03-05", "2027-04-02", "2027-05-07", "2027-06-04", "2027-07-02", "2027-12-03"];
/** FOMC statement day (day two, 2:00 PM ET). Oct 26-27 is a strategy meeting with no policy decision, so it is excluded. */
export const FOMC_DECISION_DATES = ["2027-01-27", "2027-03-17", "2027-04-28", "2027-06-09", "2027-07-28", "2027-09-15", "2027-11-17"];

export const SOURCE_URLS = {
  cpi: "https://www.bls.gov/schedule/news_release/cpi.htm",
  jobs: "https://www.bls.gov/schedule/news_release/empsit.htm",
  fomc: "https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm",
};

function nthSunday(y: number, month0: number, n: number): number {
  const dow = new Date(Date.UTC(y, month0, 1)).getUTCDay();
  return 1 + ((7 - dow) % 7) + (n - 1) * 7;
}

/** US Eastern DST: second Sunday of March to first Sunday of November (changes at 2 AM; releases are later in the day). */
export function isEasternDst(y: number, m: number, d: number): boolean {
  const key = m * 100 + d;
  return key >= 300 + nthSunday(y, 2, 2) && key < 1100 + nthSunday(y, 10, 1);
}

export function etToUtcIso(date: string, hour: number, minute: number): string {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const off = isEasternDst(y, m, d) ? 4 : 5;
  return new Date(Date.UTC(y, m - 1, d, hour + off, minute)).toISOString();
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
function refMonth(date: string): string {
  const [y, m] = date.split("-").map(Number) as [number, number];
  const prev = m === 1 ? 12 : m - 1;
  return `${MONTHS[prev - 1]} ${m === 1 ? y - 1 : y}`;
}

export function allEvents(): CalendarEvent[] {
  const out: CalendarEvent[] = [];
  for (const d of CPI_DATES) {
    out.push({ id: `cpi-${d}`, name: `CPI (${refMonth(d)} data)`, at: etToUtcIso(d, 8, 30), impact: "high", previous: "n/a", consensus: `Official BLS schedule, 8:30 ET. No consensus figure (not licensed). ${SOURCE_URLS.cpi}`, note: "CPI 8:30 ET. LIVE locked until 10:30 ET. Do not chase the first spike." });
  }
  for (const d of JOBS_DATES) {
    out.push({ id: `nfp-${d}`, name: `Jobs report / NFP (${refMonth(d)} data)`, at: etToUtcIso(d, 8, 30), impact: "high", previous: "n/a", consensus: `Official BLS schedule, 8:30 ET. No consensus figure (not licensed). ${SOURCE_URLS.jobs}`, note: "Jobs report 8:30 ET. LIVE locked through the print." });
  }
  for (const d of FOMC_DECISION_DATES) {
    out.push({ id: `fomc-${d}`, name: "FOMC decision (statement 2:00 PM ET)", at: etToUtcIso(d, 14, 0), impact: "high", previous: "n/a", consensus: `Official Fed calendar. ${SOURCE_URLS.fomc}`, note: "FOMC decision day. LIVE locked through the press conference." });
  }
  return out.sort((a, b) => a.at.localeCompare(b.at));
}

export function upcoming(now: Date, horizonDays = 45, events = allEvents()): CalendarEvent[] {
  const lo = now.getTime() - 86_400_000;
  const hi = now.getTime() + horizonDays * 86_400_000;
  return events.filter((e) => {
    const t = Date.parse(e.at);
    return t >= lo && t <= hi;
  });
}

/** Last date every one of the three series is covered. Jobs dates after July are not yet verified, so coverage ends there. */
export function calendarCoverage(now: Date) {
  const endsAt = [CPI_DATES, [...JOBS_DATES.filter((d) => d <= "2027-07-02")], FOMC_DECISION_DATES].map((a) => a[a.length - 1]!).sort()[0]!;
  const daysLeft = Math.floor((Date.parse(`${endsAt}T00:00:00Z`) - now.getTime()) / 86_400_000);
  return { endsAt, daysLeft, ok: daysLeft > 14 };
}
