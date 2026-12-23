import { useMemo, useState } from "react";
import { aggregateBars, bollinger, lastSessions, trendLine, volumeProfile } from "@/lib/sophia/intraday";
import type { Bar } from "@/lib/sophia/types";

export type ChartZone = { low: number; high: number; label: string; tone: "up" | "down" };
export type ChartMark = { price: number; label: string };
type Frame = "1D" | "3m" | "1m";

const W = 960;
const H = 430;
const LEFT = 8;
const PLOT = 760; // candles end here; volume at price sits between PLOT and AXIS
const AXIS = 890;
const SHOW: Record<Frame, number> = { "1D": 120, "3m": 130, "1m": 200 };
const SMAS: [number, string][] = [[5, "#8fb7d9"], [10, "#a99be0"], [20, "#d7dce4"], [30, "#c4a56a"], [50, "#6fad91"], [200, "#c57464"]];

const sma = (bars: Bar[], n: number) => bars.map((_, i) => (i < n - 1 ? null : bars.slice(i - n + 1, i + 1).reduce((s, b) => s + b.c, 0) / n));
const when = (t: number, frame: Frame) =>
  new Date(t).toLocaleString("en-US", { timeZone: "America/Chicago", ...(frame === "1D" ? { month: "short", day: "numeric" } : { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) });

export function DeskChart({ minute, daily, zones, marks }: { minute: Bar[]; daily: Bar[]; zones: ChartZone[]; marks: ChartMark[] }) {
  const [frame, setFrame] = useState<Frame>("1D");
  const all = useMemo(() => (frame === "1D" ? daily : frame === "3m" ? aggregateBars(minute, 3) : minute), [frame, daily, minute]);
  const view = useMemo(() => {
    const from = Math.max(0, all.length - SHOW[frame]);
    return {
      bars: all.slice(from),
      bands: bollinger(all).slice(from),
      smas: SMAS.map(([n, color]) => ({ n, color, points: sma(all, n).slice(from) })),
    };
  }, [all, frame]);
  const { bars, bands, smas } = view;
  // The daily chart uses every recent session; the intraday charts use only the minutes on screen.
  const from = frame === "1D" ? 0 : (bars[0]?.t ?? 0);
  const profile = useMemo(() => volumeProfile(from ? minute.filter((b) => b.t >= from) : lastSessions(minute, 7)), [minute, from]);
  const trend = useMemo(() => trendLine(bars), [bars]);

  const tabs = (
    <div className="flex flex-wrap items-center gap-1">
      {(["1D", "3m", "1m"] as Frame[]).map((f) => (
        <button key={f} type="button" aria-pressed={frame === f} onClick={() => setFrame(f)} className={`h-9 rounded-md px-3 text-xs ${frame === f ? "bg-accent text-accent-fg" : "bg-surface-2 text-muted"}`}>
          {f}
        </button>
      ))}
    </div>
  );
  if (bars.length < 2) {
    return (
      <div className="space-y-3">
        {tabs}
        <p className="py-16 text-center text-sm text-muted">{frame} bars MISSING for this symbol.</p>
      </div>
    );
  }

  const lows = bars.map((b, i) => Math.min(b.l, bands[i]?.lower ?? b.l));
  const highs = bars.map((b, i) => Math.max(b.h, bands[i]?.upper ?? b.h));
  const lo0 = Math.min(...lows);
  const hi0 = Math.max(...highs);
  const pad = (hi0 - lo0) * 0.04 || 1;
  const lo = lo0 - pad;
  const hi = hi0 + pad;
  const y = (p: number) => 10 + ((hi - p) / (hi - lo)) * (H - 40);
  const step = (PLOT - LEFT) / bars.length;
  const x = (i: number) => LEFT + (i + 0.5) * step;
  const inView = (p: number) => p >= lo && p <= hi;
  const path = (pts: (number | null | undefined)[]) => {
    let d = "";
    let pen = false;
    pts.forEach((p, i) => {
      if (p == null) pen = false;
      else {
        d += `${pen ? "L" : "M"}${x(i).toFixed(1)} ${y(p).toFixed(1)}`;
        pen = true;
      }
    });
    return d;
  };
  const banded = bands.flatMap((b, i) => (b ? [{ i, ...b }] : []));
  const area = banded.length > 1 ? `M${banded.map((b) => `${x(b.i)} ${y(b.upper)}`).join("L")}L${[...banded].reverse().map((b) => `${x(b.i)} ${y(b.lower)}`).join("L")}Z` : "";
  const top = profile.status === "OK" ? Math.max(...profile.bins.map((b) => b.volume)) : 1;
  const ticks = Array.from({ length: 6 }, (_, i) => lo + ((hi - lo) * (i + 0.5)) / 6);
  const last = bars[bars.length - 1]!;
  const n = bars.length - 1;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        {tabs}
        <p className="flex flex-wrap gap-x-3 font-mono text-xs text-muted">
          {smas.map((s) => (
            <span key={s.n} style={{ color: s.color }}>
              SMA{s.n}
            </span>
          ))}
          <span>Bollinger 20/2</span>
          <span className="text-warn">Trend ±1σ</span>
        </p>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label={`${frame} candles with Bollinger Bands, trend line and volume at price. Last ${last.c.toFixed(2)}.`}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={LEFT} x2={AXIS} y1={y(t)} y2={y(t)} stroke="#2a2d33" strokeWidth="0.6" />
            <text x={AXIS + 6} y={y(t) + 4} fill="#8b909a" fontSize="12" fontFamily="monospace">
              {t.toFixed(2)}
            </text>
          </g>
        ))}
        {frame === "1D"
          ? zones.map((z) => {
              const a = y(Math.min(hi, z.high));
              const b = y(Math.max(lo, z.low));
              return b > a ? (
                <g key={z.label}>
                  <rect x={LEFT} width={PLOT - LEFT} y={a} height={b - a} fill={z.tone === "up" ? "#6fad91" : "#c57464"} opacity="0.09" />
                  <text x={LEFT + 6} y={a + 14} fill={z.tone === "up" ? "#6fad91" : "#c57464"} fontSize="12">
                    {z.label}
                  </text>
                </g>
              ) : null;
            })
          : null}
        {area ? <path d={area} fill="#8fb7d9" opacity="0.08" /> : null}
        <path d={path(bands.map((b) => b?.upper))} fill="none" stroke="#8fb7d9" strokeWidth="1" strokeDasharray="4 3" />
        <path d={path(bands.map((b) => b?.lower))} fill="none" stroke="#8fb7d9" strokeWidth="1" strokeDasharray="4 3" />
        {smas.map((s) => (
          <path key={s.n} d={path(s.points)} fill="none" stroke={s.color} strokeWidth="1.1" opacity="0.85" />
        ))}
        {trend
          ? [0, 1, -1].map((k) => (
              <line key={k} x1={x(0)} x2={x(n)} y1={y(trend.start + k * trend.sigma)} y2={y(trend.end + k * trend.sigma)} stroke="#c4a56a" strokeWidth={k ? 0.8 : 1.6} strokeDasharray={k ? "6 4" : undefined} />
            ))
          : null}
        {bars.map((b, i) => {
          const up = b.c >= b.o;
          const c = up ? "#6fad91" : "#c57464";
          return (
            <g key={b.t}>
              <line x1={x(i)} x2={x(i)} y1={y(b.h)} y2={y(b.l)} stroke={c} strokeWidth="1" />
              <rect x={x(i) - step * 0.34} width={Math.max(1, step * 0.68)} y={y(Math.max(b.o, b.c))} height={Math.max(1, Math.abs(y(b.o) - y(b.c)))} fill={c} />
            </g>
          );
        })}
        {profile.status === "OK" ? (
          <g>
            {profile.bins.map((b) =>
              inView(b.mid) ? (
                <rect key={b.low} x={AXIS - (b.volume / top) * (AXIS - PLOT - 8)} width={(b.volume / top) * (AXIS - PLOT - 8)} y={y(Math.min(hi, b.high))} height={Math.max(1, y(b.low) - y(b.high) - 0.6)} fill={b.mid === profile.poc ? "#c4a56a" : b.mid >= profile.val && b.mid <= profile.vah ? "#8fb7d9" : "#4b515c"} opacity="0.8" />
              ) : null,
            )}
            {inView(profile.poc) ? <line x1={LEFT} x2={AXIS} y1={y(profile.poc)} y2={y(profile.poc)} stroke="#c4a56a" strokeWidth="1" strokeDasharray="2 4" /> : null}
          </g>
        ) : null}
        {frame === "1D"
          ? marks.filter((m) => inView(m.price)).map((m) => (
              <text key={m.label} x={PLOT - 6} y={y(m.price) + 4} textAnchor="end" fill="#d7dce4" fontSize="11">
                {m.label} ◂
              </text>
            ))
          : null}
        <line x1={LEFT} x2={AXIS} y1={y(last.c)} y2={y(last.c)} stroke="#f0f1f3" strokeWidth="0.7" />
        <rect x={AXIS + 1} width={W - AXIS - 1} y={y(last.c) - 9} height="18" fill="#d7dce4" />
        <text x={AXIS + 6} y={y(last.c) + 4} fill="#0a0b0c" fontSize="12" fontFamily="monospace">
          {last.c.toFixed(2)}
        </text>
        <text x={LEFT} y={H - 8} fill="#8b909a" fontSize="12">
          {when(bars[0]!.t, frame)}
        </text>
        <text x={PLOT} y={H - 8} textAnchor="end" fill="#8b909a" fontSize="12">
          {when(last.t, frame)}
          {frame === "1D" ? "" : " CT"}
        </text>
      </svg>
      {profile.status === "OK" ? (
        <p className="text-xs text-muted">
          Volume at price, from {profile.bars.toLocaleString()} one-minute bars ({when(profile.from, "1D")} to {when(profile.to, "1D")}). Most volume near{" "}
          <span className="font-mono text-warn">{profile.poc.toFixed(2)}</span>. 70% of volume between <span className="font-mono text-fg">{profile.val.toFixed(2)}</span> and{" "}
          <span className="font-mono text-fg">{profile.vah.toFixed(2)}</span>.
          {profile.highVolumeNodes.length > 1 ? ` Other busy prices: ${profile.highVolumeNodes.filter((p) => p !== profile.poc).map((p) => p.toFixed(2)).join(", ")}.` : ""}
        </p>
      ) : (
        <p className="text-xs text-warn">Volume at price MISSING. {profile.reason}</p>
      )}
    </div>
  );
}
