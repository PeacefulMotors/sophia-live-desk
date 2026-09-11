import type { PaperSlot } from "./types";

export type SessionState = {
  phase: "preopen" | "open" | "closed" | "weekend";
  label: string;
  etClock: string;
  eventLock: boolean;
  paperAllowed: boolean;
  paperSlot: PaperSlot;
  eventName?: string;
  eventNote?: string;
};

const CPI_DAY = "2026-09-11";
const FOMC_DAYS = new Set(["2026-09-15", "2026-09-16"]);

function nyParts(d = new Date()) {
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  const parts = Object.fromEntries(
    fmt.formatToParts(d).map((p) => [p.type, p.value]),
  );
  return {
    ymd: `${parts.year}-${parts.month}-${parts.day}`,
    weekday: parts.weekday ?? "",
    hour: Number(parts.hour),
    minute: Number(parts.minute),
    clock: `${parts.hour}:${parts.minute} ET`,
  };
}

export function sessionState(now = new Date()): SessionState {
  const p = nyParts(now);
  const mins = p.hour * 60 + p.minute;
  const weekend = p.weekday === "Sat" || p.weekday === "Sun";

  let eventLock = false;
  let eventName: string | undefined;
  let eventNote: string | undefined;

  if (p.ymd === CPI_DAY) {
    eventLock = mins < 10 * 60 + 30;
    eventName = "CPI 8:30 ET";
    eventNote = eventLock
      ? "August CPI printed 8:30 ET: headline +0.4% MoM / +3.4% YoY (in line); core +0.3% MoM (hot vs 0.2%) / +2.4% YoY. Gasoline +3.9%. LIVE locked until 10:30 ET. Paper may size liquid ETFs — that is not a CPI bet."
      : "CPI printed hot on core (+0.3% MoM). FOMC Wed 16 Sep, hike odds ~80–90%. Size stays at sleeve caps. Do not chase the first spike.";
  }
  if (FOMC_DAYS.has(p.ymd)) {
    eventLock = true;
    eventName = "FOMC";
    eventNote = "Fed decision window. SOPHIA event circuit is on — no new live risk.";
  }

  const paperAllowed = !weekend && mins >= 4 * 60 && mins < 16 * 60;
  const slot = paperSlotFromMins(weekend, mins);

  if (weekend) {
    return {
      phase: "weekend",
      label: "Weekend — paper school reviews, no new fills",
      etClock: p.clock,
      eventLock,
      paperAllowed: false,
      paperSlot: "closed",
      eventName,
      eventNote,
    };
  }
  if (mins < 9 * 60 + 30) {
    return {
      phase: "preopen",
      label: "Pre-open · paper school",
      etClock: p.clock,
      eventLock,
      paperAllowed,
      paperSlot: slot,
      eventName,
      eventNote,
    };
  }
  if (mins < 16 * 60) {
    return {
      phase: "open",
      label: slot === "open" ? "Open drive · paper school" : slot === "midday" ? "Midday · paper school" : "Afternoon · paper school",
      etClock: p.clock,
      eventLock,
      paperAllowed,
      paperSlot: slot,
      eventName,
      eventNote,
    };
  }
  return {
    phase: "closed",
    label: "Regular session closed · school reviews",
    etClock: p.clock,
    eventLock,
    paperAllowed: false,
    paperSlot: "closed",
    eventName,
    eventNote,
  };
}

export function paperSlotFromMins(weekend: boolean, mins: number): PaperSlot {
  if (weekend || mins < 4 * 60 || mins >= 16 * 60) return "closed";
  if (mins < 9 * 60 + 30) return "preopen";
  if (mins < 11 * 60) return "open";
  if (mins < 13 * 60 + 30) return "midday";
  return "afternoon";
}

export function paperSlot(now = new Date()): PaperSlot {
  const p = nyParts(now);
  const mins = p.hour * 60 + p.minute;
  const weekend = p.weekday === "Sat" || p.weekday === "Sun";
  return paperSlotFromMins(weekend, mins);
}

export function nyDate() {
  return new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" });
}

/** Paper autopilot: pre-open and RTH. LIVE still waits on the event lock. */
export function autopilotOpen(now = new Date()): boolean {
  const s = sessionState(now);
  return s.paperAllowed;
}

export function liveWindowOpen(now = new Date()): boolean {
  const s = sessionState(now);
  return s.phase === "open" && !s.eventLock;
}
