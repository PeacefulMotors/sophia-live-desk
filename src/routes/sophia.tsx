import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { LoginGate } from "@/components/auth/login-gate";
import type { Finding } from "@/lib/sophia/engine/finder";
import { railsFor, type MarketContext, type Rails } from "@/lib/sophia/engine/gates";
import { closePosition, execute, newLedger, PaperBroker, unlockStatus, type Ledger } from "@/lib/sophia/engine/execution";
import type { Candidate } from "@/lib/sophia/engine/strategies";

export const Route = createFileRoute("/sophia")({
  component: () => (
    <LoginGate>
      <SophiaFinder />
    </LoginGate>
  ),
});

const LEDGER_KEY = "sophia.paper.ledger.v2";
const SETTINGS_KEY = "sophia.settings.v1";
const NAMES: Record<Candidate["strategy"], string> = {
  long_call: "Long call",
  long_put: "Long put",
  bull_call_debit: "Bull call spread",
  bear_put_debit: "Bear put spread",
  bull_put_credit: "Bull put credit spread",
  bear_call_credit: "Bear call credit spread",
  shares: "Shares",
};

type FunnelStats = { mode: "list" | "market"; listed: number; liquid: number; deepScanned: number; trending: number; withChains: number; setups: number };
type FindResponse = { rails: Rails; ctx: MarketContext; findings: Finding[]; skipped: string[]; dataErrors: string[]; at: string; funnel?: FunnelStats; ms?: number };

const money = (n: number | null | undefined) => (n != null && Number.isFinite(n) ? `$${n.toLocaleString(undefined, { maximumFractionDigits: 2 })}` : "unlimited");

function load<T>(k: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(k);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}
function save(k: string, v: unknown) {
  try {
    localStorage.setItem(k, JSON.stringify(v));
  } catch {
    /* ignore */
  }
}

function Chip({ v, label }: { v: string; label: string }) {
  const c = v === "PASS" ? "bg-emerald-600" : v === "FAIL" ? "bg-red-600" : "bg-amber-500";
  return <span className={`rounded px-1.5 py-0.5 text-[11px] font-semibold text-white ${c}`}>{label}</span>;
}

function CandidateRow({ c }: { c: Candidate }) {
  return (
    <div className="text-xs text-fg/80">
      <b className="text-fg">{NAMES[c.strategy]}</b> ×{c.qty} · risk {money(c.maxLossPerUnit * c.qty)} · max gain {money(c.maxGainPerUnit == null ? null : c.maxGainPerUnit * c.qty)} · win{" "}
      {(c.pop * 100).toFixed(0)}% · edge {c.edge.toFixed(2)}
    </div>
  );
}

function SophiaFinder() {
  const [account, setAccount] = useState("300");
  const [riskPct, setRiskPct] = useState("5");
  const [symbols, setSymbols] = useState("ALL");
  const [ledger, setLedger] = useState<Ledger>(() => newLedger(new Date().toISOString().slice(0, 10), 300));
  const [data, setData] = useState<FindResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    const s = load(SETTINGS_KEY, { account: "300", riskPct: "5", symbols });
    setAccount(s.account);
    setRiskPct(s.riskPct);
    setSymbols(s.symbols);
    setLedger(load(LEDGER_KEY, newLedger(new Date().toISOString().slice(0, 10), Number(s.account) || 300)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => save(LEDGER_KEY, ledger), [ledger]);
  useEffect(() => save(SETTINGS_KEY, { account, riskPct, symbols }), [account, riskPct, symbols]);

  const acct = Math.max(1, Number(account) || 0);
  // a fresh ledger follows the account size; once trades exist, only Reset changes it
  useEffect(() => {
    setLedger((l) => (l.fills.length === 0 && l.positions.length === 0 && l.cash !== acct ? newLedger(l.day, acct) : l));
  }, [acct]);
  const rails = railsFor(acct, Math.max(0.1, Number(riskPct) || 5) / 100);

  async function find() {
    setBusy(true);
    setMsg(null);
    try {
      const q = new URLSearchParams({ symbols, account: String(acct), risk: String(rails.riskPct), positions: String(ledger.positions.length) });
      const r = await fetch(`/api/sophia/find?${q}`);
      if (!r.ok) throw new Error(`scan failed (${r.status})`);
      setData((await r.json()) as FindResponse);
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  }

  async function paper(f: Finding) {
    const now = Date.now();
    const r = await execute(
      { id: `${f.symbol}-${now}`, mode: "PAPER", symbol: f.symbol, legs: f.best.legs, qty: f.best.qty, limit: f.best.limit, quoteTime: new Date(now).toISOString(), card: f.card },
      { ledger, ctx: data?.ctx ?? {}, paper: new PaperBroker(), rails },
    );
    if (r.ok) {
      setLedger(r.ledger);
      setMsg({ ok: true, text: `Paper fill ${f.symbol} ${NAMES[f.best.strategy]} ×${r.fill.qty} @ ${r.fill.netPrice.toFixed(2)} · fees $${r.fill.fees} · score ${r.packet.execution.score}/10` });
    } else setMsg({ ok: false, text: `${f.symbol} blocked at ${r.stage}: ${r.reasons.join("; ")}` });
  }

  function closeAtEntry(intentId: string) {
    const fill = ledger.fills.find((x) => x.intentId === intentId);
    const f = data?.findings.find((x) => intentId.startsWith(`${x.symbol}-`));
    if (!fill || !f) return setMsg({ ok: false, text: "Re-scan to get current quotes before closing." });
    try {
      setLedger(closePosition(ledger, intentId, f.best.legs.map((l) => ({ ...l, side: l.side === "BUY" ? "SELL" : "BUY" }))));
      setMsg({ ok: true, text: "Closed at current quotes." });
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    }
  }

  const unlock = unlockStatus(ledger, rails);

  return (
    <div className="min-h-dvh bg-bg text-fg">
      <div className="mx-auto flex max-w-5xl flex-col gap-4 px-4 py-4 sm:px-6">
        <header className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-lg font-semibold">SOPHIA Trade Finder</h1>
          <div className="flex gap-2 text-xs">
            <span className="rounded bg-sky-700 px-2 py-0.5 font-semibold text-white">PAPER</span>
            <span className="rounded bg-red-700 px-2 py-0.5 font-semibold text-white">LIVE LOCKED</span>
          </div>
        </header>

        <section className="grid gap-3 rounded-lg border border-fg/15 p-3 sm:grid-cols-3">
          <label className="flex flex-col gap-1 text-xs">
            <span className="text-fg/70">Account size ($)</span>
            <input className="rounded-md border border-fg/20 bg-transparent px-2 py-2 text-sm" inputMode="decimal" value={account} onChange={(e) => setAccount(e.target.value)} />
          </label>
          <label className="flex flex-col gap-1 text-xs">
            <span className="text-fg/70">Risk per trade (%)</span>
            <input className="rounded-md border border-fg/20 bg-transparent px-2 py-2 text-sm" inputMode="decimal" value={riskPct} onChange={(e) => setRiskPct(e.target.value)} />
          </label>
          <div className="text-xs text-fg/70">
            Per trade: risk up to <b className="text-fg">{money(rails.maxRisk)}</b>, capital up to <b className="text-fg">{money(rails.maxNotional)}</b>. Daily stop{" "}
            {money(rails.dailyLossLimit)}.
          </div>
          <label className="flex flex-col gap-1 text-xs sm:col-span-3">
            <span className="text-fg/70">Scan: ALL = every listed stock + ETF, or type symbols (SPY,QQQ,…)</span>
            <input className="rounded-md border border-fg/20 bg-transparent px-2 py-2 text-sm" value={symbols} onChange={(e) => setSymbols(e.target.value.toUpperCase())} />
          </label>
          <button className="rounded-md bg-sky-700 px-4 py-3 text-sm font-semibold text-white disabled:opacity-60 sm:col-span-3" onClick={find} disabled={busy}>
            {busy ? (symbols.trim().toUpperCase() === "ALL" ? "Scanning the whole market…" : "Scanning…") : "Find trades"}
          </button>
        </section>

        {msg && <p className={`text-sm ${msg.ok ? "text-emerald-500" : "text-red-500"}`}>{msg.text}</p>}

        {data && (
          <section className="flex flex-col gap-3">
            {data.funnel?.mode === "market" && (
              <p className="rounded-lg border border-fg/15 p-2 text-xs text-fg/80">
                Whole market: {data.funnel.listed.toLocaleString()} listed → {data.funnel.liquid.toLocaleString()} liquid → {data.funnel.deepScanned} deep-scanned →{" "}
                {data.funnel.trending} clean trends → {data.funnel.withChains} with live options → <b>{data.funnel.setups} setups</b>
                {data.ms ? ` · ${(data.ms / 1000).toFixed(1)}s` : ""}
              </p>
            )}
            <p className="text-xs text-fg/60">
              SPY trend: {data.ctx.spyTrend} · {data.findings.length} setups shown · {data.skipped.length} skipped · {new Date(data.at).toLocaleTimeString()}
            </p>
            {data.findings.length === 0 && <p className="rounded-lg border border-fg/15 p-3 text-sm">No trade right now. Nothing passed. That is the engine working, not failing.</p>}
            {data.findings.map((f) => {
              const ready = f.packet.verdict === "READY FOR TALOS REVIEW";
              return (
                <article key={f.symbol} className={`rounded-lg border p-3 ${ready ? "border-emerald-600" : "border-fg/15"}`}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="font-semibold">
                      {f.symbol} · {f.signal.direction === "bullish" ? "Bullish" : "Bearish"} · {NAMES[f.best.strategy]}
                    </h2>
                    <span className={`text-xs font-semibold ${ready ? "text-emerald-500" : "text-amber-500"}`}>
                      {ready ? "READY" : "NOT READY"} · score {f.packet.execution.score}/10
                    </span>
                  </div>
                  <p className="mt-1 text-sm">
                    {f.best.legs.map((l) => `${l.side} ${l.instrument}`).join(" / ")} · qty {f.best.qty} · limit {f.best.limit.toFixed(2)}
                    {f.best.expiry ? ` · exp ${f.best.expiry}` : ""}
                  </p>
                  <p className="text-sm text-fg/80">
                    Risk {money(f.best.maxLossPerUnit * f.best.qty)} · Max gain {money(f.best.maxGainPerUnit == null ? null : f.best.maxGainPerUnit * f.best.qty)} · Win prob {(f.best.pop * 100).toFixed(0)}% · Edge{" "}
                    {f.best.edge.toFixed(2)} per $1 · Breakeven {f.best.breakeven.toFixed(2)} · Target {f.best.target} · Stop {f.best.stop}
                  </p>
                  {f.best.modeled && <p className="text-xs text-amber-500">Option prices are modeled (no live chain). Refresh real bid/ask before trading.</p>}
                  <div className="mt-2 flex flex-wrap gap-1">
                    {f.packet.gates.map((g) => (
                      <Chip key={g.gate} v={g.verdict} label={g.gate} />
                    ))}
                    <Chip v={f.packet.execution.components.Sizing.points ? "PASS" : "FAIL"} label="Size" />
                  </div>
                  <details className="mt-2 text-xs">
                    <summary className="cursor-pointer text-fg/70">Why · other strategies</summary>
                    <ul className="mt-1 list-disc pl-4 text-fg/70">
                      {f.packet.gates.map((g) => (
                        <li key={g.gate}>
                          {g.gate} {g.verdict}: {g.reason}
                        </li>
                      ))}
                      <li>Sizing: {f.packet.execution.components.Sizing.reason}</li>
                    </ul>
                    <div className="mt-2 flex flex-col gap-1">
                      {f.alternatives.map((a) => (
                        <CandidateRow key={a.strategy} c={a} />
                      ))}
                      {f.rejected.map((r) => (
                        <div key={r} className="text-fg/50">
                          {r}
                        </div>
                      ))}
                    </div>
                  </details>
                  <button className="mt-3 rounded-md bg-sky-700 px-4 py-2 text-sm font-semibold text-white" onClick={() => paper(f)}>
                    Paper trade
                  </button>
                </article>
              );
            })}
            {data.skipped.length > 0 && (
              <details className="text-xs text-fg/60">
                <summary className="cursor-pointer">Skipped ({data.skipped.length})</summary>
                <ul className="mt-1 list-disc pl-4">
                  {[...data.skipped, ...data.dataErrors].map((s) => (
                    <li key={s}>{s}</li>
                  ))}
                </ul>
              </details>
            )}
          </section>
        )}

        <section className="rounded-lg border border-fg/15 p-3 text-sm">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-semibold">Paper ledger</h2>
            <button className="text-xs text-fg/60 underline" onClick={() => setLedger(newLedger(new Date().toISOString().slice(0, 10), acct))}>
              Reset to {money(acct)}
            </button>
          </div>
          <p>
            Cash {money(ledger.cash)} · Realized today {money(ledger.realizedToday)} · Open {ledger.positions.length}/{rails.maxPositions}
          </p>
          <ul className="mt-2 divide-y divide-fg/10">
            {ledger.positions.map((p) => (
              <li key={p.intentId} className="flex items-center justify-between gap-2 py-2">
                <span>
                  {p.symbol} ×{p.qty} · max loss {money(p.maxLoss)}
                </span>
                <button className="rounded border border-fg/20 px-2 py-1 text-xs" onClick={() => closeAtEntry(p.intentId)}>
                  Close
                </button>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-fg/60">Live unlock: {unlock.unlocked ? "criteria met" : unlock.reasons.join(" · ")}</p>
        </section>
      </div>
    </div>
  );
}
