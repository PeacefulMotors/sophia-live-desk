import type { Bar, MarketWave, WaveLeg, WavePhase } from "./types";

function hl(bars: Bar[], n: number) {
  const slice = bars.slice(-Math.max(1, n));
  let hi = -Infinity;
  let lo = Infinity;
  for (const b of slice) {
    if (b.h > hi) hi = b.h;
    if (b.l < lo) lo = b.l;
  }
  return { hi, lo };
}

function loc(last: number, hi: number, lo: number) {
  const r = hi - lo;
  if (!(r > 0) || !Number.isFinite(last)) return 0.5;
  return Math.max(0, Math.min(1, (last - lo) / r));
}

function px(n: number) {
  if (!Number.isFinite(n)) return 0;
  return n >= 100 ? Math.round(n * 100) / 100 : Math.round(n * 1000) / 1000;
}

export function readWave(bars: Bar[], last: number, leg: WaveLeg): MarketWave {
  const day = bars[bars.length - 1]!;
  const week = hl(bars, 5);
  const month = hl(bars, 21);
  const year = hl(bars, Math.min(252, bars.length));
  const locDay = loc(last, day.h, day.l);
  const locWeek = loc(last, week.hi, week.lo);
  const locMonth = loc(last, month.hi, month.lo);
  const locYear = loc(last, year.hi, year.lo);

  let phase: WavePhase = "mid";
  if (last > week.hi * 1.001 && locWeek >= 0.99) phase = "breakout";
  else if (last < week.lo * 0.999 && locWeek <= 0.01) phase = "breakdown";
  else if (locWeek >= 0.9) phase = "testing_high";
  else if (locWeek <= 0.1) phase = "testing_low";

  const nextTest: "high" | "low" =
    phase === "testing_high" || phase === "breakout"
      ? "low"
      : phase === "testing_low" || phase === "breakdown"
        ? "high"
        : locWeek >= 0.55
          ? "high"
          : "low";

  const note = waveNote({
    last,
    phase,
    leg,
    locWeek,
    locMonth,
    locYear,
    week,
    month,
    nextTest,
  });

  return {
    dayHi: px(day.h),
    dayLo: px(day.l),
    locDay: round2(locDay),
    weekHi: px(week.hi),
    weekLo: px(week.lo),
    locWeek: round2(locWeek),
    monthHi: px(month.hi),
    monthLo: px(month.lo),
    locMonth: round2(locMonth),
    yearHi: px(year.hi),
    yearLo: px(year.lo),
    locYear: round2(locYear),
    phase,
    leg,
    nextTest,
    note,
  };
}

function round2(n: number) {
  return Math.round(n * 100) / 100;
}

function waveNote(args: {
  last: number;
  phase: WavePhase;
  leg: WaveLeg;
  locWeek: number;
  locMonth: number;
  locYear: number;
  week: { hi: number; lo: number };
  month: { hi: number; lo: number };
  nextTest: "high" | "low";
}) {
  const wHi = px(args.week.hi);
  const wLo = px(args.week.lo);
  const mHi = px(args.month.hi);
  const mLo = px(args.month.lo);
  const pctW = Math.round(args.locWeek * 100);
  if (args.phase === "testing_high" || args.phase === "breakout") {
    return `Testing week high ${wHi} (${pctW}% of the week). Markets always test both sides. This high either holds or we go test week low ${wLo}. Do not chase the high.`;
  }
  if (args.phase === "testing_low" || args.phase === "breakdown") {
    return args.leg === "up"
      ? `Testing week low ${wLo} on an up-leg (${pctW}% of the week). The wavelength buy lives on the test of the low — not at the high.`
      : `Testing week low ${wLo} on a down-leg. Next test is the high only after this low holds. Paper waits for MACD to recross.`;
  }
  return `Mid-range, ${args.leg}-leg. Week loc ${pctW}% (${wLo}–${wHi}). Month ${mLo}–${mHi}. Next test is the week ${args.nextTest}. It always has to test both.`;
}
