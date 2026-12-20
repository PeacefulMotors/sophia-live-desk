import { LIQUID_ETFS as LIQUID_ETF_SET, WATCHLIST as UNIVERSE } from "./universe";

export type Bar = {
  t: number;
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
};

export type Regime = "HIGH VOL" | "NORMAL" | "LOW VOL";

export type Signal = "LONG_SETUP" | "SHORT_SETUP" | "NO_SETUP";

export type Decision = "TRADE_ELIGIBLE" | "WATCH" | "ABSTAIN";

export type RuntimeMode = "PAPER" | "LIVE_READ_ONLY" | "PAUSED";

export type DeskTab = "desk" | "scan" | "paper" | "quantum" | "ops";

export type QuoteSource = "alpaca" | "ibkr" | "fred" | "snapshot" | "robinhood" | "yahoo" | "cnbc" | "nasdaq";

export type MaStack = "bull" | "mixed" | "bear";

export type WavePhase = "testing_high" | "testing_low" | "mid" | "breakout" | "breakdown";
export type WaveLeg = "up" | "down";
export type PaperSlot = "preopen" | "open" | "midday" | "afternoon" | "closed";

export type MarketWave = {
  dayHi: number;
  dayLo: number;
  locDay: number;
  weekHi: number;
  weekLo: number;
  locWeek: number;
  monthHi: number;
  monthLo: number;
  locMonth: number;
  yearHi: number;
  yearLo: number;
  locYear: number;
  phase: WavePhase;
  leg: WaveLeg;
  nextTest: "high" | "low";
  note: string;
};

export type EntryContext = {
  locDay: number;
  locWeek: number;
  locMonth: number;
  locYear: number;
  phase: WavePhase;
  leg: WaveLeg;
  macdHist: number;
  rsi: number;
  score: number;
};

export type LessonKind = "mistake" | "correct" | "wait";

export type Lesson = {
  id: string;
  at: string;
  symbol: string;
  kind: LessonKind;
  tag: string;
  text: string;
  pnl?: number;
};

export type SchoolState = {
  lessons: Lesson[];
  mistakeCount: number;
  correctCount: number;
  waitCount: number;
  slots: Record<string, { slot: PaperSlot; probes: number; waits: number }>;
};

export type SourcePrint = {
  source: QuoteSource;
  last: number;
  asOf: string;
};

export type MovingAverages = {
  ema20: number;
  ema50: number;
  ema200: number;
  sma20: number;
  sma50: number;
  sma200: number;
  ema9_5m: number;
  ema21_5m: number;
  ema9_1h: number;
  ema21_1h: number;
  stack: MaStack;
  liveVsEma20Pct: number;
  fastVsSlow: "bull" | "bear";
  intraFastVsSlow: "bull" | "bear";
  hourFastVsSlow: "bull" | "bear";
};

export type MacdRead = {
  line: number;
  signal: number;
  hist: number;
  slope: "up" | "down";
};

export type IndicatorPack = {
  rsi: number;
  macd: MacdRead;
  stochK: number;
  stochD: number;
  stochCross: "bull" | "bear";
  stochZone: "oversold" | "overbought" | "mid";
  stochRsi: number;
  willR: number;
  cci: number;
  vwap: number;
  vwapVsPct: number;
  obv: "up" | "down";
  pivotS1: number;
  pivotPp: number;
  pivotR1: number;
  adx: number;
  bbPct: number;
  atrPct: number;
};

export type LiveQuote = {
  symbol: string;
  last: number;
  rthClose: number;
  changePct: number;
  bid?: number;
  ask?: number;
  asOf: string;
  session: "pre" | "rth" | "post" | "closed";
  source: QuoteSource;
  sources?: SourcePrint[];
  disagree?: boolean;
  kind?: "index" | "yield" | "fx" | "etf" | "equity";
  volume?: number;
  name?: string;
  sector?: string;
  listed?: boolean;
};

export type SourceHealth = {
  /** Alpaca market data (free, licensed). */
  alpaca: boolean;
  /** Legacy public-page sources: terms-risk fallback, switch off with SOPHIA_LEGACY_SOURCES=off. */
  yahoo: boolean;
  cnbc: boolean;
  nasdaq: boolean;
  /** FRED (10Y yield). */
  fred: boolean;
  /** Barchart and other terms-restricted sites are never called. */
  barchart: "blocked";
  at: string;
};

export type OptionsIdea = {
  structure: string;
  bias: "call" | "put" | "none";
  contracts: number;
  widthHint: string;
  maxLossHint: string;
  note: string;
  liveBlocked: true;
};

export type ConfluenceLatest = {
  symbol: string;
  asOf: string;
  score: number;
  regime: Regime;
  volRank: number;
  atr: number;
  last: number;
  changePct: number;
  components: {
    trend: number;
    momentum: number;
    location: number;
    volume: number;
    rvol: number;
  };
  signal: Signal;
  playbookHint: string;
  mas: MovingAverages;
  ind: IndicatorPack;
  wave: MarketWave;
};

export type DecisionTicket = {
  id: string;
  symbol: string;
  decision: Decision;
  reasons: string[];
  gaps: string[];
  confluence: ConfluenceLatest;
  size: {
    riskBudget: number;
    stop: number;
    target: number;
    shares: number;
    notional: number;
    blocked: boolean;
    blockReason?: string;
  };
  options: OptionsIdea;
  paperProbeAllowed: boolean;
  liveBlocked: boolean;
  createdAt: string;
};

export type PaperFill = {
  id: string;
  ticketId: string;
  symbol: string;
  side: "buy" | "sell";
  shares: number;
  price: number;
  notional: number;
  stop: number;
  target: number;
  at: string;
  note: string;
  pnl?: number;
  context?: EntryContext;
};

export type PaperPosition = {
  symbol: string;
  shares: number;
  avg: number;
  stop: number;
  target: number;
  openedAt: string;
  ticketId: string;
  context?: EntryContext;
};

export type JournalLine = {
  id: string;
  at: string;
  kind: "ticket" | "fill" | "exit" | "mode" | "note" | "auto" | "lesson";
  text: string;
};

export type CalendarEvent = {
  id: string;
  name: string;
  at: string;
  impact: "high" | "medium";
  previous: string;
  consensus: string;
  note: string;
};

export type ReplayTrade = {
  symbol: string;
  entry: number;
  exit: number;
  shares: number;
  pnl: number;
  barsHeld: number;
  why: string;
};

export type ReplayBook = {
  start: number;
  end: number;
  trades: number;
  wins: number;
  pnl: number;
  maxDd: number;
  symbols: string[];
  lines: ReplayTrade[];
  asOf: string;
};

export const WATCHLIST = UNIVERSE;
export const LIQUID_ETFS = LIQUID_ETF_SET;

export const RISK = {
  sleeve: 300,
  riskPct: 0.005,
  maxRiskDollars: 2,
  maxNotional: 50,
  maxDailyLoss: 8,
  maxPositions: 3,
  atrStopMult: 2,
  atrTargetMult: 3,
  minNotional: 8,
  liveMinCash: 100,
  recommendedCash: 300,
  ceilingCash: 500,
} as const;

export const LOOP = {
  tapeMs: 20_000,
  decideMs: 90_000,
  paperMs: 40_000,
  cryptoMs: 30_000,
} as const;

export type ParentTape = {
  symbol: string;
  last: number;
  macdHist: number;
  macdSlope: "up" | "down";
  fastVsSlow: "bull" | "bear";
};
