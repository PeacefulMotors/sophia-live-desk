import type { ConfluenceLatest, EntryContext, Lesson, PaperFill, PaperSlot, SchoolState } from "./types";

export function emptySchool(): SchoolState {
  return {
    lessons: [
      {
        id: "L-doctrine",
        at: new Date().toISOString(),
        symbol: "SPY",
        kind: "wait",
        tag: "doctrine",
        text: "The market always goes up and always goes down. It always tests the high and the low — day, week, month, year. Momentum is a wavelength. Paper buys the test of the low on an up-leg. Paper refuses the chase of a stretched high. Live stays locked until that is automatic.",
      },
    ],
    mistakeCount: 0,
    correctCount: 0,
    waitCount: 1,
    slots: {},
  };
}

export function entryContext(c: ConfluenceLatest): EntryContext {
  const w = c.wave;
  return {
    locDay: w?.locDay ?? 0.5,
    locWeek: w?.locWeek ?? 0.5,
    locMonth: w?.locMonth ?? 0.5,
    locYear: w?.locYear ?? 0.5,
    phase: w?.phase ?? "mid",
    leg: w?.leg ?? (c.mas.fastVsSlow === "bull" ? "up" : "down"),
    macdHist: c.ind.macd.hist,
    rsi: c.ind.rsi,
    score: c.score,
  };
}

export function slotKey(ymd: string, slot: PaperSlot) {
  return `${ymd}:${slot}`;
}

export function mistakeRate(s: SchoolState) {
  const n = s.mistakeCount + s.correctCount;
  return n ? s.mistakeCount / n : 0;
}

export function liveReadyHint(s: SchoolState) {
  const n = s.mistakeCount + s.correctCount;
  if (n < 12) return `Paper school: ${n} graded fills. Need 12 before we even talk live. Live stays locked.`;
  const rate = mistakeRate(s);
  if (rate > 0.25) return `Paper mistake rate ${(rate * 100).toFixed(0)}%. Live would still be worse. Keep papering the wavelength.`;
  return `Paper is cleaner (${(rate * 100).toFixed(0)}% mistakes over ${n}). Live still needs HUMAN_CONFIRM — and should be stricter than paper.`;
}

export function gradeFill(fill: PaperFill): Lesson {
  const ctx = fill.context;
  const pnl = fill.pnl ?? 0;
  const locW = ctx?.locWeek ?? 0.5;
  const locM = ctx?.locMonth ?? 0.5;
  const phase = ctx?.phase ?? "mid";
  const leg = ctx?.leg ?? "up";
  const why = (fill.note ?? "").toLowerCase();
  const stopped = why.includes("stop");
  const target = why.includes("target");

  let kind: Lesson["kind"] = pnl > 0.02 ? "correct" : pnl < -0.02 ? "mistake" : "wait";
  let tag = "scratch";
  let text = `${fill.symbol} ${pnl >= 0 ? "+" : ""}${pnl.toFixed(2)} · ${fill.note}`;

  if (stopped && locW >= 0.85) {
    kind = "mistake";
    tag = "chase_high";
    text = `${fill.symbol} stop after buying ${Math.round(locW * 100)}% of the week (${phase}). That is chasing the high. Next time wait for the test of the low.`;
  } else if (stopped && locM >= 0.9 && (ctx?.rsi ?? 0) >= 68) {
    kind = "mistake";
    tag = "chase_month";
    text = `${fill.symbol} stop into a month-high test with RSI ${ctx?.rsi}. Stretched highs fail. Sit on hands.`;
  } else if (stopped && locW <= 0.18 && leg === "up") {
    kind = "mistake";
    tag = "sold_the_test";
    text = `${fill.symbol} stopped out on a test of the week low during an up-leg. The wavelength buy is the test of the low — stop was probably the shake.`;
  } else if (stopped && leg === "down") {
    kind = "mistake";
    tag = "faded_the_wave";
    text = `${fill.symbol} long into a down-leg. Do not fade the wavelength. Wait for MACD recross and the low to hold.`;
  } else if (target && locW <= 0.3) {
    kind = "correct";
    tag = "bought_the_test";
    text = `${fill.symbol} target from a low-test (${Math.round(locW * 100)}% of the week). This is the trade. Repeat it.`;
  } else if (target && locW >= 0.7 && (ctx?.rsi ?? 100) < 68) {
    kind = "correct";
    tag = "held_the_wave";
    text = `${fill.symbol} let the up-leg test the high and got paid. That is the wavelength.`;
  } else if (target) {
    kind = "correct";
    tag = "target";
    text = `${fill.symbol} target hit +${pnl.toFixed(2)}. Keep the same MACD + MA gate.`;
  } else if (Math.abs(pnl) < 0.15) {
    kind = "wait";
    tag = "no_follow";
    text = `${fill.symbol} no follow-through (${fill.note}). Wave did not finish the test. Scratch is not a crime.`;
  } else if (pnl > 0) {
    kind = "correct";
    tag = "green";
    text = `${fill.symbol} +${pnl.toFixed(2)} · ${fill.note}. Bank it and look for the next test of the low.`;
  } else {
    kind = "mistake";
    tag = "red";
    text = `${fill.symbol} ${pnl.toFixed(2)} · ${fill.note}. Write it down. Do not repeat the location.`;
  }

  return {
    id: `L-${fill.id}`,
    at: fill.at,
    symbol: fill.symbol,
    kind,
    tag,
    text,
    pnl,
  };
}

export function applyLesson(school: SchoolState, lesson: Lesson, ymd: string, slot: PaperSlot): SchoolState {
  const key = slotKey(ymd, slot);
  const prev = school.slots[key] ?? { slot, probes: 0, waits: 0 };
  const slots = {
    ...school.slots,
    [key]: {
      ...prev,
      probes: lesson.kind === "wait" ? prev.probes : prev.probes + (lesson.tag === "wait_slot" ? 0 : 0),
      waits: lesson.kind === "wait" ? prev.waits + 1 : prev.waits,
    },
  };
  return {
    lessons: [lesson, ...school.lessons].slice(0, 80),
    mistakeCount: school.mistakeCount + (lesson.kind === "mistake" ? 1 : 0),
    correctCount: school.correctCount + (lesson.kind === "correct" ? 1 : 0),
    waitCount: school.waitCount + (lesson.kind === "wait" ? 1 : 0),
    slots,
  };
}

export function recordProbe(school: SchoolState, ymd: string, slot: PaperSlot): SchoolState {
  const key = slotKey(ymd, slot);
  const prev = school.slots[key] ?? { slot, probes: 0, waits: 0 };
  return {
    ...school,
    slots: { ...school.slots, [key]: { ...prev, probes: prev.probes + 1 } },
  };
}

export function alreadyWaited(school: SchoolState, ymd: string, slot: PaperSlot) {
  const row = school.slots[slotKey(ymd, slot)];
  return Boolean(row?.waits);
}
