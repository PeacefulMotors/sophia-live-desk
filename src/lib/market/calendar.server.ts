import type { CalendarEvent } from "@/lib/sophia/types";

const WEEK: CalendarEvent[] = [
  {
    id: "nfp-dec4",
    name: "November jobs report (NFP)",
    at: "2026-12-04T13:30:00.000Z",
    impact: "high",
    previous: "October +165k vs 48k/mo avg prior year",
    consensus: "BLS 8:30 ET Friday Dec 4. LIVE locked through the print. Paper may still size liquid ETFs.",
    note: "NFP Friday 8:30 ET. LIVE locked through the print. Paper may still size liquid ETFs — that is not an NFP bet.",
  },
  {
    id: "fomc-dec8-9",
    name: "FOMC Dec 8–9 (statement 2pm ET Dec 9)",
    at: "2026-12-09T19:00:00.000Z",
    impact: "high",
    previous: "Prior: hold range 3.50–3.75%",
    consensus: "Two-day meeting Dec 8–9. Statement 2:00 PM ET Wednesday Dec 9 with new SEP projections. LIVE locked.",
    note: "Fed decision window Dec 8–9. Statement 2:00 PM ET Wednesday Dec 9 with new SEP projections. LIVE locked. Paper stays at sleeve caps.",
  },
  {
    id: "cpi-dec10",
    name: "November CPI",
    at: "2026-12-10T13:30:00.000Z",
    impact: "high",
    previous: "October print pending annual rate question",
    consensus: "BLS 8:30 ET Thursday Dec 10. LIVE locked until 10:30 ET. Do not chase the first spike.",
    note: "CPI Thursday 8:30 ET. LIVE locked until 10:30 ET. Paper may size liquid ETFs — not a CPI bet. Do not chase the first spike.",
  },
];

export async function loadCalendar(): Promise<CalendarEvent[]> {
  return WEEK;
}

export function cpiStatus(now = new Date()) {
  const print = new Date("2026-12-10T13:30:00.000Z").getTime();
  const ms = print - now.getTime();
  const printed = ms <= 0;
  const mins = Math.max(0, Math.round(ms / 60000));
  return {
    printed,
    countdown: printed ? "Printed" : mins >= 60 ? `${Math.floor(mins / 60)}h ${mins % 60}m` : `${mins}m`,
    headline: WEEK[2]!,
  };
}
