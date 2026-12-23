/** The parts of the TALOS v3 payload the desk renders. The engine writes "MISSING" where it has no real value. */
import type { Research } from "@/lib/market/chain.server";
import type { MetricStatus } from "./options-metrics";

export type Missing = "MISSING";
export type Maybe<T> = T | Missing | null;
export type Zone = { low: number; high: number; label: string };
export type Level = { price: number; source: string };
export type Side = {
  side: string; entryZone: Zone; exitZone: Zone; entryLimit: number; target: number; stop: number;
  inZone: boolean; flag: string; trigger: string; levels: Level[]; exitLevels: Level[];
};
export type Leg = { action: string; type: string; strike: number; expiration: string; bid: number; ask: number; mid: number; delta: number };
export type Strategy = {
  id: string; name: string; bias: string; explain: string; status: string; reason?: string;
  expiration?: string; dte?: number; legs?: Leg[]; entryKind?: string; entryDollars?: number;
  maxLoss?: Maybe<number | string>; maxGain?: Maybe<number | string>; breakeven?: Maybe<number>; riskReward?: Maybe<number>;
  liveFit?: string; liveFitReason?: string; requirement?: string; exitBy?: { label: string };
  locationFlag?: string; locationReady?: boolean; entryTrigger?: string; quoteQuality?: string; earningsRisk?: string;
};
export type Contract = {
  expiration: string; strike: number; type: "call" | "put"; bid: number | null; ask: number | null; mark: number | null;
  volume: number | null; openInterest: number | null; iv: number | null; delta: number | null;
};
export type Clause = { topic: string; text: string };
export type TalosDesk = {
  meta: { symbol: string; name: string; asOfCT: string; quoteAgeSec: number; marketOpen: boolean; pollIntervalSec: number; source: string; isFund: boolean };
  quote: { price: number; changePct: number; previousClose: number; dayHigh: Maybe<number>; dayLow: Maybe<number>; volume: Maybe<number>; crossCheck: { source: string; price: Maybe<number> }[] };
  ohlc: { date: string; t: number; o: number; h: number; l: number; c: number; v: number }[];
  smas: { latest: Record<string, number | null> };
  options: {
    available: boolean; source: string; pulledAtCT: string | null; nearestExpiration?: string; nearestDte?: number; contracts: Contract[];
    maxPain: { expiration: string; strike: number; distancePct: number } | null;
    gex: { expiration: string; netGexDollars: number; regime: string; callWallStrike: number | null; putWallStrike: number | null; zeroGammaStrike: number | null } | null;
    ivMetrics: { atmIvPct: number | null; hv20Pct: number | null; ivRank: Maybe<number>; ivPercentile: Maybe<number>; ivRankStatus: string; ivRankGap: string };
    metricStatus: MetricStatus[];
  };
  strikeRecommendations: { picks: { tier: string; side: string; expiration: string; strike: number; bid: number | null; ask: number | null; mark: number | null; delta: number | null; ivPct: number | null }[] };
  earnings: { date: Maybe<string>; daysToEvent: Maybe<number>; source: string; conflict: boolean };
  lenses: {
    qualitative: { summary: string; headlines: Maybe<{ title: string; url: string; publisher: string; date: string }[]>; wind: { verdict: string; layers: { layer: string; status: string; detail: string }[] } };
    quantitative: { zScore20: Maybe<number>; hv20Pct: Maybe<number>; atmIvPct: Maybe<number>; expectedMove: Maybe<{ expiration: string; low: number; high: number; oneSigmaPct: number }> };
    fundamental: { strengths?: string[]; weaknesses?: string[] };
    technical: { trend: { label: string }; atr14: Maybe<number>; oscillators: { rsi14: Maybe<number>; macd: Maybe<{ histogram: number; slope: string }>; adx14: Maybe<number> }; support: Level[]; resistance: Level[] };
    wick: { rule: string; latest: { rejection: boolean; absorption: boolean; upperWickPct: number; lowerWickPct: number; sweep: string | null; provisional: boolean }; counts20d: { rejections: number; absorptions: number }; averageClv5d: number };
    candlestick: { netBias3d: Maybe<number | string>; patterns: { date: string; pattern: string; bias: string; provisional: boolean }[] };
  };
  location: Maybe<{ rangePositionPct: number; zone: string; rangeLow: number; rangeHigh: number; basis: string; bull: Side; bear: Side }>;
  strategyMatrix: Strategy[];
  sevenGates: { overallStatus: string; passCount: number; failedCount: number; cautionCount: number; bannerText: string; authorityNote: string; gates: { id: number; name: string; status: string; actualValue: string; threshold: string; detail: string }[] };
  recommendation: { verdict: string; reason: string; bias: { direction: string; score: number; maxScore: number }; ticket: Strategy | null; supportingClauses: Clause[]; counterRisks: Clause[]; cardStatus: string };
  freeCharts: { label: string; url: string }[];
  sources: { source: string; use: string; status: string; detail: string }[];
};
export type TalosResult = { ok: true; desk: TalosDesk; research: Research } | { ok: false; symbol: string; error: string };
