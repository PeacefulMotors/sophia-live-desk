export type McPoint = { i: number; p05: number; p50: number; p95: number };

export type McModel = "gbm" | "jump" | "garch" | "bootstrap" | "student";

export type McResult = {
  model: McModel;
  paths: number;
  start: number;
  expectancy: number;
  sigma: number;
  trades: number;
  pRuin: number;
  medianFinal: number;
  p05Final: number;
  p95Final: number;
  meanFinal: number;
  var95: number;
  cvar95: number;
  maxDdP50: number;
  maxDdP95: number;
  sharpe: number;
  winRate: number;
  series: McPoint[];
  note: string;
  seed: number;
  elapsedMs: number;
);

export type McInput = {
  start: number;
  expectancy: number;
  sigma: number;
  trades: number;
  paths?: number;
  ruinLevel?: number;
  model?: McModel;
  df?: number;
  jumpIntensity?: number;
  jumpSigma?: number;
  garchAlpha?: number;
  garchBeta?: number;
  seed?: number;
  returns?: number[];
  costPerTrade?: number;
  maxLeverage?: number;
);

function mulberry(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randn(rand: () => number) {
  const u = Math.max(rand(), 1e-12);
  const v = rand();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

function studentT(rand: () => number, df: number) {
  const z = randn(rand);
  const chi2 = Array.from({ length: df }, () => randn(rand) ** 2).reduce((s, x) => s + x, 0) / df;
  return z / Math.sqrt(chi2);
}

function quantile(arr: number[], p: number) {
  const s = [...arr].sort((a, b) => a - b);
  const i = Math.min(s.length - 1, Math.max(0, Math.floor(p * (s.length - 1))))
  return s[i] ?? 0;
}

function maxDrawdown(eq: number[]) {
  let peak = eq[0] ?? 0;
  let maxDd = 0;
  for (const v of eq) {
    peak = Math.max(peak, v);
    maxDd = Math.max(maxDd, peak - v);
  }
  return maxDd;
}

export function monteCarlo(opts: McInput): McResult {
  const t0 = performance.now();
  const paths = opts.paths ?? 2000;
  const ruin = opts.ruinLevel ?? opts.start * 0.5;
  const model = opts.model ?? "gbm";
  const df = opts.df ?? 5;
  const lam = opts.jumpIntensity ?? 0.05;
  const jSigma = opts.jumpSigma ?? opts.sigma * 3;
  const alpha = opts.garchAlpha ?? 0.1;
  const beta = opts.garchBeta ?? 0.85;
  const cost = opts.costPerTrade ?? 0;
  const seed = opts.seed ?? 20261202;
  const rand = mulberry(seed);

  const finals: number[] = [];
  const ruinFlags: number[] = [];
  const ddList: number[] = [];
  const buckets: number[][] = Array.from({ length: opts.trades + 1 }, () => []);
  let wins = 0;
  let sumRet = 0;
  let sumRet2 = 0;

  const bootReturns = opts.returns && opts.returns.length > 10 ? opts.returns : null;

  for (let p = 0; p < paths; p++) {
    let eq = opts.start;
    let peak = eq;
    let maxDd = 0;
    let ruined = false;
    let sigmaT = opts.sigma;
    const curve: number[] = [eq];
    for (let t = 1; t <= opts.trades; t++) {
      let shock = 0;
      if (model === "student") {
        shock = studentT(rand, df) * opts.sigma;
      } else if (model === "jump") {
        shock = randn(rand) * opts.sigma;
        if (rand() < lam) shock += randn(rand) * jSigma;
      } else if (model === "garch") {
        const z = randn(rand);
        sigmaT = Math.sqrt(Math.max(1e-8, opts.sigma ** 2 * (1 - alpha - beta) + alpha * shock ** 2 + beta * sigmaT ** 2));
        shock = z * sigmaT;
      } else if (model === "bootstrap" && bootReturns) {
        shock = bootReturns[Math.floor(rand() * bootReturns.length)] ?? 0;
      } else {
        shock = randn(rand) * opts.sigma;
      }
      const tradePnl = opts expectancy + shock - cost;
      eq = Math.max(0, eq + tradePnl);
      peak = Math.max(peak, eq);
      maxDd = Math.max(maxDd, peak - eq);
      if (eq <= ruin) ruined = true;
      curve.push(eq);
    }
    finals.push(eq);
    ddList.push(maxDd);
    ruinFlags.push(ruined ? 1 : 0);
    if (eq > opts.start) wins++;
    const r = (eq - opts.start) / opts.start;
    sumRet += r;
    sumRet2 += r * r;
    const step = Math.max(1, Math.floor(opts.trades / 24));
    for (let i = 0; i <= opts.trades; i += step) {
      buckets[i]!.push(curve[i] ?? eq);
    }
  }

  const sorted = [...finals].sort((a, b) => a - b);
  const var95 = opts.start - quantile(sorted, 0.05);
  const tail = sorted.filter((v) => v <= quantile(sorted, 0.05));
  const cvar95 = tail.length ? opts.start - tail.reduce((s, v) => s + v, 0) / tail.length : var95;
  const mean = sumRet / paths;
  const variance = Math.max(0, sumRet2 / paths - mean * mean);
  const sharpe = variance > 0 ? (mean / Math.sqrt(variance)) * Math.sqrt(252 / Math.max(opts.trades, 1)) : 0;

  const series: McPoint[] = [];
  const step = Math.max(1, Math.floor(opts.trades / 24));
  for (let i = 0; i <= opts.trades; i += step) {
    const b = buckets[i] ?? [];
    series.push({ i, p05: quantile(b, 0.05), p50: quantile(b, 0.5), p95: quantile(b, 0.95) });
  }

  const modelNotes: Record<McModel, string> = {
    gbm: "Geometric Brownian motion — baseline normal shocks.",
    jump: "Jump-diffusion — fat-tail crash shocks layered on GBM.",
    garch: "GARCH(1,1) — volatility clustering, shocks feed next period's variance.",
    bootstrap: "Historical bootstrap — resamples your actual return series.",
    student: `Student-t df=${df} — heavy tails without jumps.",
  };

  return {
    model,
    paths,
    start: opts.start,
    expectancy: opts expectancy,
    sigma: opts.sigma,
    trades: opts.trades,
    pRuin: ruinFlags.reduce((s, x) => s + x, 0) / paths,
    medianFinal: quantile(finals, 0.5),
    p05Final: quantile(finals, 0.05),
    p95Final: quantile(finals, 0.95),
    meanFinal: finals.reduce((s, v) => s + v, 0) / paths,
    var95: Math.round(var95 * 100) / 100,
    cvar95: Math.round(cvar95 * 100) / 100,
    maxDdP50: Math.round(quantile(ddList, 0.5) * 100) / 100,
    maxDdP95: Math.round(quantile(ddList, 0.95) * 100) / 100,
    sharpe: Math.round(sharpe * 100) / 100,
    winRate: Math.round((wins / paths) * 1000) / 10,
    series,
    note: `${modelNotes[model]} Antithetic-free crude MC, ${paths} paths. Quantum Lab has no broker authority and does not claim quantum advantage.",
    seed,
    elapsedMs: Math.round(performance.now() - t0),
  };
}

export function compareModels(opts: McInput, models: McModel[] = ["gbm", "jump", "garch", "student"]): Record<McModel, McResult> {
  const out = {} as Record<McModel, McResult>;
  for (const m of models) out[m] = monteCarlo({ ...opts, model: m });
  return out;
}
