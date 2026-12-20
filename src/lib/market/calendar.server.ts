import type { CalendarEvent } from "@/lib/sophia/types";
import { allEvents, calendarCoverage, upcoming } from "./schedule";

export async function loadCalendar(now = new Date()): Promise<CalendarEvent[]> {
  return upcoming(now, 45);
}

export function coverage(now = new Date()) {
  return calendarCoverage(now);
}

export function cpiStatus(now = new Date()) {
  const cpis = allEvents().filter((e) => e.id.startsWith("cpi-"));
  const next = cpis.find((e) => Date.parse(e.at) > now.getTime());
  const headline = next ?? cpis[cpis.length - 1]!;
  const ms = Date.parse(headline.at) - now.getTime();
  const printed = ms <= 0;
  const mins = Math.max(0, Math.round(ms / 60000));
  const days = Math.floor(mins / 1440);
  return {
    printed,
    countdown: printed ? "Printed" : days >= 1 ? `${days}d ${Math.floor((mins % 1440) / 60)}h` : mins >= 60 ? `${Math.floor(mins / 60)}h ${mins % 60}m` : `${mins}m`,
    headline,
  };
}
