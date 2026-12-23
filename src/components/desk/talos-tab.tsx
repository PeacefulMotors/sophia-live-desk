import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { toast } from "sonner";
import { DeskChart } from "@/components/desk/desk-chart";
import { Card } from "@/components/ui/card";
import { pullIntraday, pullTalosDesk } from "@/lib/sophia/actions";
import { IEX_ATTRIBUTION } from "@/lib/sophia/data-sources";
import { aggregateBars, coverage, unpackBars } from "@/lib/sophia/intraday";
import { loadIntraday, saveIntraday } from "@/lib/sophia/intraday-store";
import { replaySymbol } from "@/lib/sophia/replay";
import type { Side, Strategy, TalosResult } from "@/lib/sophia/talos/types";
import type { Bar } from "@/lib/sophia/types";
import { usd } from "@/lib/utils";

type Loaded = Extract<TalosResult, { ok: true }>;

const TONE: Record<string, string> = {
  PASS: "text-up", OK: "text-up", TAILWIND: "text-up", BULLISH: "text-up", FRESH: "text-up", "PAPER CANDIDATE": "text-up",
  FAIL: "text-down", MISSING: "text-down", HEADWIND: "text-down", BEARISH: "text-down", ERROR: "text-down", EMPTY: "text-down", "NO TRADE": "text-down",
};
const tone = (s: string) => TONE[s] ?? "text-warn";
const show = (v: unknown, suffix = "") => (v == null || v === "MISSING" ? "MISSING" : `${typeof v === "number" ? v.toLocaleString("en-US", { maximumFractionDigits: 2 }) : String(v)}${suffix}`);
const cash = (v: unknown) => (typeof v === "number" ? usd(v) : v == null ? "MISSING" : String(v));
const big = (v: number | null) => (v == null ? "MISSING" : `${v < 0 ? "-" : ""}$${(Math.abs(v) / 1e9).toFixed(2)}B`);

function Panel({ title, children, className }: { title: string; children: ReactNode; className?: string }) {
  return (
    <Card className={`min-w-0 ${className ?? ""}`}>
      <h2 className="text-sm font-medium">{title}</h2>
      <div className="mt-3 text-sm">{children}</div>
    </Card>
  );
}

function Rows({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="space-y-1">
      {rows.map(([k, v]) => (
        <div key={k} className="flex justify-between gap-3">
          <dt className="text-muted">{k}</dt>
          <dd className="text-right font-mono tabular-nums">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

function SideCard({ s, name }: { s: Side; name: string }) {
  return (
    <div className="rounded-lg border border-border p-3">
      <p className="text-xs text-muted">{name}</p>
      <p className={`mt-1 text-sm font-medium ${s.inZone ? "text-up" : "text-warn"}`}>{s.flag}</p>
      <div className="mt-2 text-xs">
        <Rows
          rows={[
            ["Entry zone", `${usd(s.entryZone.low)} to ${usd(s.entryZone.high)}`],
            ["Exit zone", `${usd(s.exitZone.low)} to ${usd(s.exitZone.high)}`],
            ["Wrong if daily close past", usd(s.stop)],
          ]}
        />
      </div>
    </div>
  );
}

function StrategyRow({ s }: { s: Strategy }) {
  const live = s.status === "AVAILABLE";
  return (
    <tr className="border-t border-border align-top">
      <td className="py-2 pr-3">
        <p>{s.name}</p>
        <p className={`text-xs ${tone(s.bias)}`}>{s.bias}</p>
      </td>
      <td className="py-2 pr-3 font-mono text-xs">
        {live ? (s.legs?.length ? s.legs.map((l) => <p key={`${l.action}${l.type}${l.strike}`}>{`${l.action} ${l.strike} ${l.type}`}</p>) : "Shares") : <span className="text-down">MISSING: {s.reason}</span>}
        {live && s.expiration !== "NONE" ? <p className="text-muted">{s.expiration}</p> : null}
      </td>
      <td className="py-2 pr-3 text-right font-mono text-xs">{live ? cash(s.maxLoss) : ""}</td>
      <td className="py-2 pr-3 text-right font-mono text-xs">{live ? cash(s.maxGain) : ""}</td>
      <td className="py-2 pr-3 text-right font-mono text-xs">{live ? cash(s.breakeven) : ""}</td>
      <td className={`py-2 text-xs ${s.locationReady ? "text-up" : "text-warn"}`}>
        {live ? s.locationFlag : ""}
        {live && s.exitBy ? <p className="text-muted">Exit by {s.exitBy.label}</p> : null}
      </td>
    </tr>
  );
}

export function TalosTab() {
  const [symbol, setSymbol] = useState("SPY");
  const [draft, setDraft] = useState("");
  const [data, setData] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [minute, setMinute] = useState<Bar[]>([]);
  const [daily, setDaily] = useState<Bar[]>([]);
  const [note, setNote] = useState("");
  const want = useRef(symbol);
  const seen = useRef<{ symbol: string; price: number } | null>(null);

  const load = useCallback(async (s: string) => {
    setBusy(true);
    const [desk, bars] = await Promise.allSettled([pullTalosDesk({ data: { symbol: s } }), pullIntraday({ data: { symbol: s } })]);
    // A slower answer for a symbol the user already left must not overwrite the new one.
    if (want.current !== s) return;
    setBusy(false);
    if (bars.status === "fulfilled") {
      const fresh = unpackBars(bars.value.minute);
      let kept = fresh;
      try {
        kept = saveIntraday(window.localStorage, s, fresh);
      } catch {
        /* storage blocked: use what was just pulled */
      }
      setMinute(kept);
      setDaily(unpackBars(bars.value.daily));
      setNote(bars.value.note);
    }
    if (desk.status === "rejected") return setError("The TALOS read could not be reached. It will try again.");
    if (!desk.value.ok) {
      setData(null);
      return setError(desk.value.error);
    }
    setError(null);
    setData(desk.value);
    const { quote, location } = desk.value.desk;
    const prev = seen.current;
    seen.current = { symbol: s, price: quote.price };
    if (prev?.symbol === s && location && location !== "MISSING") {
      const levels: [string, number][] = [["call entry limit", location.bull.entryLimit], ["put entry limit", location.bear.entryLimit], ["call target", location.bull.target], ["put target", location.bear.target]];
      for (const [label, level] of levels) {
        if ((prev.price - level) * (quote.price - level) < 0) toast(`${s} crossed the ${label}`, { description: `${usd(level)}, now ${usd(quote.price)}. Paper only.` });
      }
    }
  }, []);

  useEffect(() => {
    want.current = symbol;
    setData(null);
    setError(null);
    setDaily([]);
    try {
      setMinute(loadIntraday(window.localStorage, symbol));
    } catch {
      setMinute([]);
    }
    void load(symbol);
  }, [symbol, load]);

  const every = (data?.desk.meta.pollIntervalSec ?? 60) * 1000;
  useEffect(() => {
    const id = window.setInterval(() => void load(symbol), Math.max(60_000, every));
    return () => window.clearInterval(id);
  }, [symbol, every, load]);

  const depth = useMemo(() => {
    const three = aggregateBars(minute, 3);
    return {
      rows: [coverage("1m", minute), coverage("3m", three), coverage("1d", daily)],
      threeMin: three.length >= 80 ? replaySymbol(symbol, three.slice(-400)) : null,
      twoYear: daily.length >= 80 ? replaySymbol(symbol, daily) : null,
    };
  }, [minute, daily, symbol]);

  function submit(e: FormEvent) {
    e.preventDefault();
    const s = draft.trim().toUpperCase();
    if (!/^[A-Z][A-Z0-9.-]{0,9}$/.test(s)) return toast.error("That does not look like a ticker symbol.");
    setDraft("");
    setSymbol(s);
  }

  const d = data?.desk;
  const loc = d?.location && d.location !== "MISSING" ? d.location : null;
  const chartDaily = daily.length ? daily : (d?.ohlc ?? []).map((b) => ({ ...b, t: b.t * 1000 }));
  const near = d ? d.options.contracts.filter((c) => c.expiration === d.options.nearestExpiration && Math.abs(c.strike / d.quote.price - 1) < 0.08) : [];
  const strikes = [...new Set(near.map((c) => c.strike))].sort((a, b) => a - b);
  const iv = d?.options.ivMetrics;

  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <Card className="lg:col-span-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold">
              {symbol} {d ? <span className="font-normal text-muted">{d.meta.name}</span> : null}
            </h2>
            {d ? (
              <p className="mt-1 font-mono text-sm tabular-nums">
                {usd(d.quote.price)} <span className={d.quote.changePct >= 0 ? "text-up" : "text-down"}>{d.quote.changePct >= 0 ? "+" : ""}{d.quote.changePct}%</span>
                <span className="ml-3 text-xs text-muted">{d.meta.asOfCT}</span>
              </p>
            ) : (
              <p className="mt-1 text-sm text-muted">{error ?? "Reading the six lenses…"}</p>
            )}
          </div>
          <form onSubmit={submit} className="flex gap-2">
            <input aria-label="Ticker" placeholder="Ticker" maxLength={10} value={draft} onChange={(e) => setDraft(e.target.value)} className="h-11 w-28 rounded-md border border-border bg-surface-2 px-3 text-sm uppercase" />
            <button type="submit" className="h-11 rounded-md bg-accent px-4 text-sm text-accent-fg">Load</button>
            <button type="button" disabled={busy} onClick={() => void load(symbol)} className="h-11 rounded-md bg-surface-2 px-4 text-sm text-muted disabled:opacity-60">
              {busy ? "Loading…" : "Refresh"}
            </button>
          </form>
        </div>
        {d ? (
          <div className={`mt-4 rounded-lg border p-3 ${d.sevenGates.failedCount ? "border-down bg-down/10" : "border-border"}`}>
            <p className={`text-sm font-semibold ${tone(d.recommendation.verdict)}`}>
              {d.recommendation.verdict}: <span className="font-normal text-fg">{d.recommendation.reason}</span>
            </p>
            <p className="mt-1 text-xs text-muted">
              Lean {d.recommendation.bias.direction.toLowerCase()} ({d.recommendation.bias.score} of {d.recommendation.bias.maxScore}). Paper only, live locked. SOPHIA computes the gates; TALOS holds risk authority.
            </p>
          </div>
        ) : null}
        {d && error ? <p className="mt-2 text-xs text-warn">{error}</p> : null}
      </Card>

      <Card className="min-w-0 lg:col-span-3">
        <DeskChart
          minute={minute}
          daily={chartDaily}
          zones={loc ? [{ ...loc.bull.entryZone, label: "Call entry zone (depth)", tone: "up" }, { ...loc.bear.entryZone, label: "Put entry zone (height)", tone: "down" }] : []}
          marks={d ? d.strikeRecommendations.picks.map((p) => ({ price: p.strike, label: `${p.tier} ${p.strike} ${p.side}` })) : []}
        />
        {note ? <p className="mt-2 text-xs text-warn">{note}</p> : null}
      </Card>

      {d && data && iv ? (
        <>
          <Panel title="Where price sits in its 20 day range" className="lg:col-span-2">
            {loc ? (
              <>
                <div className="relative h-3 rounded bg-gradient-to-r from-up/50 via-surface-2 to-down/50">
                  <span className="absolute -top-1 h-5 w-1 rounded bg-fg" style={{ left: `${Math.min(99, Math.max(0, loc.rangePositionPct))}%` }} />
                </div>
                <p className="mt-2 flex justify-between font-mono text-xs text-muted">
                  <span>Depth {usd(loc.rangeLow)}</span>
                  <span className="text-fg">{loc.rangePositionPct}% ({loc.zone.toLowerCase()})</span>
                  <span>Height {usd(loc.rangeHigh)}</span>
                </p>
                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  <SideCard name="Calls and long stock" s={loc.bull} />
                  <SideCard name="Puts and bear put spreads" s={loc.bear} />
                </div>
              </>
            ) : (
              <p className="text-down">MISSING</p>
            )}
          </Panel>
          <Panel title={`Seven gates: ${d.sevenGates.passCount} pass, ${d.sevenGates.cautionCount} flag, ${d.sevenGates.failedCount} fail`}>
            <ul className="space-y-2">
              {d.sevenGates.gates.map((g) => (
                <li key={g.id} className={g.status === "FAIL" ? "rounded-md bg-down/15 p-2" : ""}>
                  <p className="flex justify-between gap-2 text-xs">
                    <span>G{g.id} {g.name}</span>
                    <span className={`font-mono font-semibold ${tone(g.status)}`}>{g.status}</span>
                  </p>
                  <p className="text-xs text-muted">{g.actualValue}</p>
                </li>
              ))}
            </ul>
          </Panel>

          <Panel title="Technical lens">
            <p className="mb-2 text-xs text-muted">{d.lenses.technical.trend.label}</p>
            <Rows
              rows={[
                ["RSI 14", show(d.lenses.technical.oscillators.rsi14)],
                ["MACD histogram", d.lenses.technical.oscillators.macd && d.lenses.technical.oscillators.macd !== "MISSING" ? `${d.lenses.technical.oscillators.macd.histogram} ${d.lenses.technical.oscillators.macd.slope.toLowerCase()}` : "MISSING"],
                ["ADX 14", show(d.lenses.technical.oscillators.adx14)],
                ["ATR 14", show(d.lenses.technical.atr14)],
                ["Nearest support", d.lenses.technical.support[0] ? usd(d.lenses.technical.support[0].price) : "MISSING"],
                ["Nearest resistance", d.lenses.technical.resistance[0] ? usd(d.lenses.technical.resistance[0].price) : "MISSING"],
              ]}
            />
          </Panel>
          <Panel title="Wick lens">
            <Rows
              rows={[
                ["Latest bar", d.lenses.wick.latest.rejection ? "Upper-wick rejection" : d.lenses.wick.latest.absorption ? "Lower-wick absorption" : "No signal"],
                ["Upper / lower wick", `${d.lenses.wick.latest.upperWickPct}% / ${d.lenses.wick.latest.lowerWickPct}%`],
                ["Rejections, 20 days", d.lenses.wick.counts20d.rejections],
                ["Absorptions, 20 days", d.lenses.wick.counts20d.absorptions],
              ]}
            />
            {d.lenses.wick.latest.sweep ? <p className="mt-2 text-xs text-warn">{d.lenses.wick.latest.sweep}</p> : null}
            {d.lenses.wick.latest.provisional ? <p className="mt-2 text-xs text-muted">Today's bar is still forming.</p> : null}
          </Panel>
          <Panel title="Candlestick lens">
            <ul className="space-y-1 text-xs">
              {d.lenses.candlestick.patterns.slice(0, 7).map((p) => (
                <li key={p.date + p.pattern} className="flex justify-between gap-2">
                  <span>{p.pattern}{p.provisional ? " (forming)" : ""}</span>
                  <span className={`font-mono ${tone(p.bias)}`}>{p.date}</span>
                </li>
              ))}
            </ul>
            {d.lenses.candlestick.patterns.length ? null : <p className="text-xs text-muted">No pattern in the last 10 bars.</p>}
          </Panel>
          <Panel title="Quantitative lens">
            <Rows
              rows={[
                ["20 day Z-score", show(d.lenses.quantitative.zScore20)],
                ["Realized volatility, 20 days", show(d.lenses.quantitative.hv20Pct, "%")],
                ["ATM implied volatility", show(d.lenses.quantitative.atmIvPct, "%")],
                ["Expected range", d.lenses.quantitative.expectedMove && d.lenses.quantitative.expectedMove !== "MISSING" ? `${usd(d.lenses.quantitative.expectedMove.low)} to ${usd(d.lenses.quantitative.expectedMove.high)}` : "MISSING"],
              ]}
            />
          </Panel>
          <Panel title="Fundamental lens">
            {d.meta.isFund ? <p className="text-xs text-muted">This is a fund, so company fundamentals do not apply.</p> : null}
            {d.lenses.fundamental.strengths?.length ? <p className="text-xs text-up">{d.lenses.fundamental.strengths.join(", ")}</p> : null}
            {d.lenses.fundamental.weaknesses?.length ? <p className="mt-1 text-xs text-down">{d.lenses.fundamental.weaknesses.join(", ")}</p> : null}
            {data.research.fundamentals ? (
              <div className="mt-2 text-xs">
                <Rows
                  rows={[
                    ["Fiscal year ended", data.research.fundamentals.period],
                    ["Revenue", big(data.research.fundamentals.revenue)],
                    ["Net income", big(data.research.fundamentals.netIncome)],
                    ["Diluted EPS", show(data.research.fundamentals.epsDiluted)],
                  ]}
                />
              </div>
            ) : d.meta.isFund ? null : (
              <p className="mt-2 text-xs text-down">Annual report figures MISSING</p>
            )}
            <p className="mt-2 text-xs text-muted">Earnings {show(d.earnings.date)}{d.earnings.date && d.earnings.date !== "MISSING" ? `, in ${d.earnings.daysToEvent} days` : ""}{d.earnings.conflict ? " (sources disagree, earliest shown)" : ""}</p>
          </Panel>
          <Panel title={`Qualitative lens: winds ${d.lenses.qualitative.wind.verdict.toLowerCase()}`}>
            <ul className="space-y-1 text-xs">
              {d.lenses.qualitative.wind.layers.map((l) => (
                <li key={l.layer} className="flex justify-between gap-2" title={l.detail}>
                  <span className="text-muted">{l.layer}</span>
                  <span className={`font-mono ${tone(l.status)}`}>{l.status}</span>
                </li>
              ))}
            </ul>
            <ul className="mt-3 space-y-1 text-xs">
              {(Array.isArray(d.lenses.qualitative.headlines) ? d.lenses.qualitative.headlines : []).slice(0, 4).map((h) => (
                <li key={h.url}>
                  <a className="underline-offset-4 hover:underline" href={h.url} target="_blank" rel="noreferrer">{h.title}</a>
                </li>
              ))}
            </ul>
          </Panel>

          <Panel title="Options" className="lg:col-span-1">
            <Rows
              rows={[
                ["ATM IV", show(iv.atmIvPct, "%")],
                ["IV rank", <span key="r">{show(iv.ivRank)} <span className={tone(iv.ivRankStatus)}>{iv.ivRankStatus === "PARTIAL" ? "PARTIAL" : ""}</span></span>],
                ["IV percentile", <span key="p">{show(iv.ivPercentile)} <span className={tone(iv.ivRankStatus)}>{iv.ivRankStatus === "PARTIAL" ? "PARTIAL" : ""}</span></span>],
                ["Max pain", d.options.maxPain ? `${usd(d.options.maxPain.strike)} (${d.options.maxPain.expiration})` : "MISSING"],
                ["Net gamma per 1% move", d.options.gex ? <span key="g">{`$${(d.options.gex.netGexDollars / 1e6).toFixed(1)}M`} <span className="text-warn">PARTIAL</span></span> : "MISSING"],
                ["Call wall / put wall", d.options.gex ? `${show(d.options.gex.callWallStrike)} / ${show(d.options.gex.putWallStrike)}` : "MISSING"],
              ]}
            />
            <ul className="mt-3 space-y-2 border-t border-border pt-3 text-xs">
              {d.options.metricStatus.map((m) => (
                <li key={m.metric}>
                  <span className={`font-mono ${tone(m.status)}`}>{m.status}</span> {m.metric}
                  {m.gap ? <p className="text-muted">{m.gap}</p> : null}
                </li>
              ))}
            </ul>
          </Panel>
          <Panel title={`Option chain ${d.options.nearestExpiration ?? ""}`} className="lg:col-span-2">
            {strikes.length ? (
              <div className="max-h-96 overflow-auto">
                <table className="w-full font-mono text-xs tabular-nums">
                  <thead className="sticky top-0 bg-surface text-muted">
                    <tr>
                      {["Call bid", "Ask", "Mark", "Vol", "OI", "IV", "Delta", "Strike", "Put bid", "Ask", "Mark", "Vol", "OI", "IV", "Delta"].map((h, i) => (
                        <th key={i} className="px-2 py-1 text-right font-normal">{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {strikes.map((k) => {
                      const cells = (type: "call" | "put") => {
                        const c = near.find((x) => x.strike === k && x.type === type);
                        return [c?.bid, c?.ask, c?.mark, c?.volume, c?.openInterest, c?.iv == null ? null : `${(c.iv * 100).toFixed(1)}%`, c?.delta].map((v, i) => <td key={type + i} className="px-2 py-1 text-right">{v ?? "·"}</td>);
                      };
                      const pick = d.strikeRecommendations.picks.find((p) => p.strike === k);
                      return (
                        <tr key={k} className="border-t border-border">
                          {cells("call")}
                          <td className="bg-surface-2 px-2 py-1 text-right font-semibold">{k}{pick ? <span className="ml-1 font-normal text-warn">{pick.tier}</span> : null}</td>
                          {cells("put")}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="text-down">MISSING. {d.options.source}</p>
            )}
            <p className="mt-2 text-xs text-muted">{d.options.available ? `${d.options.source}, pulled ${d.options.pulledAtCT}. Free quotes can be delayed.` : ""}</p>
          </Panel>

          <Panel title="Nine strategies, one contract each" className="lg:col-span-3">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[720px] text-sm">
                <thead className="text-left text-xs text-muted">
                  <tr>
                    <th className="pb-2 font-normal">Strategy</th>
                    <th className="pb-2 font-normal">Legs</th>
                    <th className="pb-2 pr-3 text-right font-normal">Max loss</th>
                    <th className="pb-2 pr-3 text-right font-normal">Max gain</th>
                    <th className="pb-2 pr-3 text-right font-normal">Breakeven</th>
                    <th className="pb-2 font-normal">Location</th>
                  </tr>
                </thead>
                <tbody>{d.strategyMatrix.map((s) => <StrategyRow key={s.id} s={s} />)}</tbody>
              </table>
            </div>
          </Panel>

          <Panel title="Backtest depth, two years wanted" className="lg:col-span-2">
            <table className="w-full text-xs">
              <thead className="text-left text-muted">
                <tr><th className="pb-1 font-normal">Bars</th><th className="pb-1 font-normal">Have</th><th className="pb-1 font-normal">Missing</th></tr>
              </thead>
              <tbody className="font-mono">
                {depth.rows.map((r) => (
                  <tr key={r.timeframe} className="border-t border-border">
                    <td className="py-1.5">{r.timeframe} <span className={tone(r.status)}>{r.status}</span></td>
                    <td className="py-1.5">{r.sessions ? `${r.sessions} sessions, ${r.from} to ${r.to}` : "none"}</td>
                    <td className="py-1.5 text-warn">{r.missing ? `MISSING ${r.missing}` : ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mt-3 text-xs text-muted">
              {depth.twoYear ? `Daily replay: ${depth.twoYear.trades} trades, ${depth.twoYear.wins} wins, ${usd(depth.twoYear.pnl)} on ${usd(depth.twoYear.start)}. ` : "Daily replay MISSING. "}
              {depth.threeMin ? `3 minute replay over the bars held: ${depth.threeMin.trades} trades, ${depth.threeMin.wins} wins, ${usd(depth.threeMin.pnl)}. Too short to trust.` : "3 minute replay MISSING: needs 80 bars."}
            </p>
            <p className="mt-1 text-xs text-muted">Yahoo gives about 7 days of 1 minute bars and no 3 minute bars, so 3 minute bars are built from the 1 minute ones. Bars already pulled are kept in this browser, up to 20 sessions for 8 symbols.</p>
          </Panel>
          <Panel title="SEC filings">
            <ul className="space-y-1 text-xs">
              {data.research.filings.map((f) => (
                <li key={f.url} className="flex justify-between gap-2">
                  <a className="underline-offset-4 hover:underline" href={f.url} target="_blank" rel="noreferrer">{f.form}</a>
                  <span className="font-mono text-muted">{f.filed}</span>
                </li>
              ))}
            </ul>
            {data.research.filings.length ? null : <p className="text-xs text-down">MISSING</p>}
            {data.research.iex.length ? (
              <div className="mt-3 border-t border-border pt-3 text-xs">
                <p>IEX exchange volume {data.research.iex[0]!.date}: <span className="font-mono">{(data.research.iex[0]!.volume / 1e6).toFixed(0)}M shares, {data.research.iex[0]!.marketSharePct.toFixed(2)}% of the market</span></p>
                <a className="mt-1 block text-muted underline underline-offset-4" href={IEX_ATTRIBUTION.url} target="_blank" rel="noreferrer">{IEX_ATTRIBUTION.text}</a>
              </div>
            ) : null}
          </Panel>

          <Panel title="Why" className="lg:col-span-2">
            <ul className="space-y-1 text-xs">
              {[...d.recommendation.supportingClauses, ...d.recommendation.counterRisks].map((c) => (
                <li key={c.topic + c.text}><span className="text-muted">{c.topic}:</span> {c.text}</li>
              ))}
            </ul>
          </Panel>
          <Panel title="Where the numbers came from">
            <ul className="max-h-72 space-y-1 overflow-auto text-xs">
              {[...d.sources, ...data.research.attempts.map((a) => ({ source: a.name, use: "research", status: a.status, detail: a.detail }))].map((s, i) => (
                <li key={i}><span className={`font-mono ${tone(s.status)}`}>{s.status}</span> {s.source}, {s.use}{s.detail ? <span className="text-muted">: {s.detail}</span> : null}</li>
              ))}
            </ul>
          </Panel>
        </>
      ) : null}
    </div>
  );
}
