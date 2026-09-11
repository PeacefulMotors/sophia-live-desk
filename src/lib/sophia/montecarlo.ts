export type McPoint = { i: number; p05: number; p50: number; p95: number };

export type McResult = {
  paths: number;
  start: number;
  pRuin: number;
  medianFinal: number;
  p05Final: number;
  p95Final: number;
  series: McPoint[];
  note: string;
};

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

export function monteCarlo(opts: {
  start: number;
  expectancy: number;
  sigma: number;
  trades: number;
  paths?: number;
  ruinLevel?: number;
}): McResult {
  const paths = opts.paths ?? 400;
  const ruin = opts.ruinLevel ?? opts.start * 0.6;
  const rand = mulberry(20260911);
  const finals: number[] = [];
  const ruinCount: number[] = [];
  const buckets: number[][] = Array.from({ length: opts.trades + 1 }, () => []);

  for (let p = 0; p < paths; p++) {
    let eq = opts.start;
    let ruined = false;
    buckets[0]!.push(eq);
    for (let t = 1; t <= opts.trades; t++) {
      const u = rand();
      const v = rand();
      const z = Math.sqrt(-2 * Math.log(Math.max(u, 1e-12))) * Math.cos(2 * Math.PI * v);
      eq = Math.max(0, eq + opts.expectancy + opts.sigma * z);
      if (eq <= ruin) ruined = true;
      buckets[t]!.push(eq);
    }
    finals.push(eq);
    if (ruined) ruinCount.push(1);
  }

  const q = (arr: number[], p: number) => {
    const s = [...arr].sort((a, b) => a - b);
    const i = Math.min(s.length - 1, Math.max(0, Math.floor(p * (s.length - 1))));
    return s[i] ?? 0;
  };

  const step = Math.max(1, Math.floor(opts.trades / 24));
  const series: McPoint[] = [];
  for (let i = 0; i <= opts.trades; i += step) {
    const b = buckets[i] ?? [];
    series.push({ i, p05: q(b, 0.05), p50: q(b, 0.5), p95: q(b, 0.95) });
  }

  return {
    paths,
    start: opts.start,
    pRuin: ruinCount.length / paths,
    medianFinal: q(finals, 0.5),
    p05Final: q(finals, 0.05),
    p95Final: q(finals, 0.95),
    series,
    note: "Classical Monte Carlo. Quantum Lab has no broker authority and does not claim quantum advantage.",
  };
}
