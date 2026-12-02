import type { PaperSlot } from "./	ypes";

export type SessionState = {
  phase: "preopen" | "open" | "closed" | "weekend";
  label: string;
  etClock: string;
  eventLock: boolean;
  paperAllowed: boolean;
  paperSlot: PaperSlot;
  eventName?: string;
  eventNote?: string;
  nextEvent?: { name: string; at: string };
};

/** December 2026 economic calendar (BLS / Fed official schedules). */
const EVENTS: { id: string; ymd: string; name: string; atEt: string; note: string }[] = [
  {
    id: "nfp-dec4",
    ymd: "2026-12-04",
    name: "November jobs report (NFP)",
    atEt: "08:30",
    note: "NFP Friday 8:30 ET. LIVE locked through the print. Paper may still size liquid ETFs — that is not an NFP bet.",
  },
  {
    id: "fomc-dec8-9",
    ymd: "2026-12-08",
    name: "FOMC Dec 8–9 (statement 2pm ET Dec 9)",
    atEt: "14:00",
    note: "Fed decision window Dec 8–9. Statement 2:00 PM ET Wednesday Dec 9 with new SEP projections. LIVE locked. Paper stays at sleeve caps.",
  },
  {
    id: "cpi-dec10",
    ymd: "2026-12-10",
    name: "November CPI",
    atEt: "08:30",
    note: "CPI Thursday 8:30 ET. LIVE locked until 10:30 ET. Paper may size liquid ETFs — not a CPI bet. Do not chase the first spike.",
  },
];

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
    clock: `${parts.hour ?? "00"}:${parts.minute ?? "00"} ET`,
  };
}

function minsOf(ymd: string, atEt: string) {
  const [hh, mm] = atEt.split(":").map(Number);
  return { ymd, mins: hh * 60 + mm };
}

export function sessionState(now = new Date()): SessionState {
  const p = nyParts(now);
  const mins = p.hour * 60 + p.minute;
  const weekend = p.weekday === "Sat" || p.weekday === "Sun";

  let eventLock = false;
  let eventName: string | undefined;
  let eventNote: string | undefined;

  // FOMC: lock all of Dec 8 and Dec 9 until the 2pm ET statement.
  if (p.ymd === "2026-12-08") {
    eventLock = true;
    eventName = "FOMC";
    eventNote = EVENTS.find((e) => e.id === "fomc-dec8-9")?.note;
  }
  if (p.ymd === "2026-12-09" && mins < 14 * 60) {
    eventLock = true;
    eventName = "FOMC";
    eventNote = EVENTS.find((e) => e.id === "fomc-dec8-9")?.note;
  }
  // NFP Dec 4: lock 8:30–10:30 ET.
  if (p.ymd === "2026-12-04" && mins >= 8 * 60 + 30 && mins < 10 * 60 + 30) {
    eventLock = true;
    eventName = "NFP";
    eventNote = EVENTS.find((e) => e.id === "nfp-dec4")?.note;
  }
  // CPI Dec 10: lock 8:30–10:30 ET.
  if (p.ymd === "2026-12-10" && mins >= 8 * 60 + 30 && mins < 10 * 60 + 30) {
    eventLock = true;
    eventName = "CPI";
    eventNote = EVENTS.find((e) => e.id === "cpi-dec10")?.note;
  }

  const paperAllowed = !weekend && mins >= 4 * 60 && mins < 16 * 60;
  const slot = paperSlotFromMins(weekend, mins);

  const nextEvent = EVENTS.map((e) => {
    const t = minsOf(e.ymd, e.atEt);
    const eventMins = t.mins;
    const eventDate = new Date(`${t.ymd}T${String(Math.floor(eventMins / 60)).padStart(2, "0")}:00:00-05:00`);
    return { name: e.name, at: eventDate.toISOString(), sort: eventDate.getTime() };
  })
    .filter((e) => e.sort > now.getTime())
    .sort((a, b) => a.sort - b.sort)[0];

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
      nextEvent: nextEvent ? { name: nextEvent.name, at: nextEvent.at } : undefined,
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
      nextEvent: nextEvent ? { name: nextEvent.name, at: nextEvent.at } : undefined,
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
      nextEvent: nextEvent ? { name: nextEvent.name, at: nextEvent.at } : undefined,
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
    nextEvent: nextEvent ? { name: nextEvent.name, at: nextEvent.at } : undefined,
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
