import type { CalendarEvent } from "@/lib/sophia/types";

const WEEK: CalendarEvent[] = [
  {
    id: "cpi",
    name: "CPI (Aug)",
    at: "2026-09-11T12:30:00.000Z",
    impact: "high",
    previous: "July 3.4% YoY · core 2.5%",
    consensus: "Printed: 3.4% YoY / +0.4% MoM · core 2.4% / +0.3% MoM (hot vs 0.2%)",
    note: "Core hot. Gasoline +3.9%. FOMC Wed 16 Sep. LIVE locked until 10:30 ET. Hike odds ~80–90%. Paper only.",
  },
  {
    id: "fomc",
    name: "FOMC decision",
    at: "2026-09-16T18:00:00.000Z",
    impact: "high",
    previous: "Hold (3.50–3.75%)",
    consensus: "Hike 25 bp ~80–90% after hot core CPI",
    note: "Event circuit stays on for the decision window. Paper only. Do not size new LIVE risk.",
  },
];

export async function loadCalendar(): Promise<CalendarEvent[]> {
  return WEEK;
}

export function cpiStatus(now = new Date()) {
  const print = new Date("2026-09-11T12:30:00.000Z").getTime();
  const ms = print - now.getTime();
  const printed = ms <= 0;
  const mins = Math.max(0, Math.round(ms / 60000));
  return {
    printed,
    countdown: printed ? "Printed" : mins >= 60 ? `${Math.floor(mins / 60)}h ${mins % 60}m` : `${mins}m`,
    headline: WEEK[0]!,
  };
}
