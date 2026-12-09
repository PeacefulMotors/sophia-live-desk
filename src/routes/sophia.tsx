import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { sophiaReview, RAILS, type MarketContext, type TradeCard } from "@/lib/sophia/engine/gates";
import { closePosition, execute, newLedger, PaperBroker, realisticNet, reconcile, unlockStatus, type Leg, type Ledger } from "@/lib/sophia/engine/execution";

export const Route = createFileRoute("/sophia")({ component: SophiaDesk });

const LEDGER_KEY = "sophia.paper.ledger.v1";

const FIX_HINT: Record<string, string> = {
  G1: "Needs SPY close ≥ 750 AND volume ≥ its 20-day average.",
  G2: "No FOMC / CPI / NFP / jobless claims in the 72h after entry (claims are every Thursday).",
  G3: "Ticker ASCII sum mod 4 = 0, or SPY/QQQ/IWM/DIA/VIX.",
  G4: "Must be a debit spread.",
  G5: "Debit × 100 × qty must be $30 or less.",
  G6: "Fewer than 3 paper positions open.",
  G7: "Enter 2+ price sources within 0.5% of each other.",
  Sizing: `Max loss incl. fees ≤ $${RAILS.maxRisk.toFixed(2)} and notional ≤ $${RAILS.maxNotional}. Two-leg fees alone are $1.30.`,
  Timing: "Write a limit and fill at or under it on a live quote.",
  ExitPlan: "Write both a target and a stop.",
};

function loadLedger(): Ledger {
  try {
    const raw = localStorage.getItem(LEDGER_KEY);
    if (raw) return JSON.parse(raw) as Ledger;
  } catch {
    /* storage unavailable */
  }
  return newLedger(new Date().toISOString().slice(0, 10));
}

function num(v: string) {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

function Field({ label, value, onChange, type = "text", hint }: { label: string; value: string; onChange: (v: string) => void; type?: string; hint?: string }) {
  return (
    <label className="flex flex-col gap-1 text-xs">
      <span className="text-fg/70">{label}</span>
      <input
        className="rounded-md border border-fg/20 bg-transparent px-2 py-2 text-sm text-fg"
        type={type}
        inputMode={type === "number" ? "decimal" : undefined}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
      {hint && <span className="text-[11px] text-fg/50">{hint}</span>}
    </label>
  );
}

function Verdict({ v }: { v: string }) {
  const c = v === "PASS" ? "bg-emerald-600" : v === "FAIL" ? "bg-red-600" : "bg-amber-500";
  return <span className={`rounded px-2 py-0.5 text-xs font-semibold text-white ${c}`}>{v}</span>;
}

function SophiaDesk() {
  const [ledger, setLedger] = useState<Ledger>(() => newLedger(new Date().toISOString().slice(0, 10)));
  useEffect(() => setLedger(loadLedger()), []);
  useEffect(() => {
    try {
      localStorage.setItem(LEDGER_KEY, JSON.stringify(ledger));
    } catch {
      /* ignore */
    }
  }, [ledger]);

  const [f, setF] = useState({
    symbol: "SPY",
    longStrike: "SPY 760C",
    longBid: "0.10",
    longAsk: "0.12",
    shortStrike: "SPY 765C",
    shortBid: "0.09",
    shortAsk: "0.11",
    qty: "1",
    limit: "0.02",
    target: "0.05",
    stop: "0.01",
    src1: "",
    src2: "",
    spyClose: "",
    spyVol: "",
    spyAvg: "",
    events: "",
    cpiVerified: false,
  });
  const set = (k: keyof typeof f) => (v: string) => setF((s) => ({ ...s, [k]: v }));
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const legs: Leg[] = useMemo(
    () => [
      { instrument: f.longStrike, side: "BUY", ratio: 1, bid: num(f.longBid), ask: num(f.longAsk), multiplier: 100 },
      { instrument: f.shortStrike, side: "SELL", ratio: 1, bid: num(f.shortBid), ask: num(f.shortAsk), multiplier: 100 },
    ],
    [f],
  );

  const ctx: MarketContext = useMemo(
    () => ({
      spyClose: f.spyClose ? num(f.spyClose) : undefined,
      spyVolume: f.spyVol ? num(f.spyVol) : undefined,
      spyVolumeAvg20: f.spyAvg ? num(f.spyAvg) : undefined,
      openPositions: ledger.positions.length,
      cpiVerified: f.cpiVerified,
      events: f.events
        .split(/\n|,/)
        .map((s) => s.trim())
        .filter(Boolean)
        .map((line) => {
          const [kind, time] = line.split(/\s+/);
          return { kind: (kind?.toUpperCase() ?? "CLAIMS") as "FOMC" | "CPI" | "NFP" | "CLAIMS", time: time ?? "" };
        }),
    }),
    [f, ledger.positions.length],
  );

  let net: ReturnType<typeof realisticNet> | null = null;
  try {
    net = realisticNet(legs);
  } catch {
    net = null;
  }

  const entryTime = new Date().toISOString();
  const card: TradeCard = {
    symbol: f.symbol,
    entryTime,
    structure: "debit_spread",
    debit: net?.expected ?? 0,
    qty: Math.max(1, Math.floor(num(f.qty))),
    maxLossPerUnit: net ? net.expected * 100 + 1.3 : undefined,
    limitPrice: num(f.limit),
    fillPrice: net?.expected,
    liveQuote: true,
    target: f.target ? num(f.target) : undefined,
    stop: f.stop ? num(f.stop) : undefined,
    sources: [f.src1, f.src2].filter(Boolean).map((p, i) => ({ source: `src${i + 1}`, price: num(p) })),
  };
  const packet = sophiaReview(card, ctx);
  const unlock = unlockStatus(ledger);

  async function paperTrade() {
    setMsg(null);
    const r = await execute(
      {
        id: `p-${Date.now()}`,
        mode: "PAPER",
        symbol: f.symbol.toUpperCase(),
        legs,
        qty: card.qty,
        limit: num(f.limit),
        quoteTime: new Date().toISOString(),
        card,
      },
      { ledger, ctx, paper: new PaperBroker() },
    );
    if (r.ok) {
      setLedger(r.ledger);
      setMsg({ ok: true, text: `Paper fill: ${r.fill.qty} @ ${r.fill.netPrice.toFixed(2)} · fees $${r.fill.fees} · cost $${r.fill.cashOut} · score ${r.packet.execution.score}/10` });
    } else {
      setMsg({ ok: false, text: `Blocked at ${r.stage}: ${r.reasons.join("; ")}` });
    }
  }

  function closeAt(intentId: string) {
    const exitLegs: Leg[] = legs.map((l) => ({ ...l, side: l.side === "BUY" ? "SELL" : "BUY" }));
    try {
      setLedger(closePosition(ledger, intentId, exitLegs));
      setMsg({ ok: true, text: "Closed at current quotes (realistic exit)." });
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    }
  }

  return (
    <div className="min-h-dvh bg-bg text-fg">
      <div className="mx-auto flex max-w-5xl flex-col gap-4 px-4 py-4 sm:px-6">
        <header className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-lg font-semibold">SOPHIA Engine</h1>
          <div className="flex gap-2 text-xs">
            <span className="rounded bg-sky-700 px-2 py-0.5 font-semibold text-white">PAPER</span>
            <span className="rounded bg-red-700 px-2 py-0.5 font-semibold text-white">LIVE LOCKED</span>
          </div>
        </header>

        <section className="grid gap-3 rounded-lg border border-fg/15 p-3 sm:grid-cols-4">
          <Field label="Symbol" value={f.symbol} onChange={set("symbol")} />
          <Field label="Qty" value={f.qty} onChange={set("qty")} type="number" />
          <Field label="Limit (net debit)" value={f.limit} onChange={set("limit")} type="number" />
          <div className="text-xs text-fg/70">
            Realistic fill
            <div className="text-lg font-semibold text-fg">{net ? net.expected.toFixed(2) : "—"}</div>
            <div>mid {net?.mid.toFixed(3) ?? "—"} · worst {net?.worst.toFixed(2) ?? "—"}</div>
          </div>
          <Field label="Buy leg" value={f.longStrike} onChange={set("longStrike")} />
          <Field label="Buy bid" value={f.longBid} onChange={set("longBid")} type="number" />
          <Field label="Buy ask" value={f.longAsk} onChange={set("longAsk")} type="number" />
          <div />
          <Field label="Sell leg" value={f.shortStrike} onChange={set("shortStrike")} />
          <Field label="Sell bid" value={f.shortBid} onChange={set("shortBid")} type="number" />
          <Field label="Sell ask" value={f.shortAsk} onChange={set("shortAsk")} type="number" />
          <div />
          <Field label="Target" value={f.target} onChange={set("target")} type="number" />
          <Field label="Stop" value={f.stop} onChange={set("stop")} type="number" />
          <Field label="Underlying price, source 1" value={f.src1} onChange={set("src1")} type="number" />
          <Field label="Underlying price, source 2" value={f.src2} onChange={set("src2")} type="number" />
          <Field label="SPY last close" value={f.spyClose} onChange={set("spyClose")} type="number" />
          <Field label="SPY volume" value={f.spyVol} onChange={set("spyVol")} type="number" />
          <Field label="SPY 20-day avg volume" value={f.spyAvg} onChange={set("spyAvg")} type="number" />
          <label className="flex items-center gap-2 text-xs">
            <input type="checkbox" checked={f.cpiVerified} onChange={(e) => setF((s) => ({ ...s, cpiVerified: e.target.checked }))} />
            CPI dates verified
          </label>
          <label className="flex flex-col gap-1 text-xs sm:col-span-4">
            <span className="text-fg/70">Events (one per line: KIND ISO-time, e.g. CLAIMS 2026-12-10T07:30:00-06:00)</span>
            <textarea
              className="min-h-16 rounded-md border border-fg/20 bg-transparent px-2 py-2 text-sm"
              value={f.events}
              onChange={(e) => setF((s) => ({ ...s, events: e.target.value }))}
            />
          </label>
        </section>

        <section className="rounded-lg border border-fg/15 p-3">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-semibold">
              Verdict: {packet.verdict} · Score {packet.execution.score}/10
            </h2>
            <button className="rounded-md bg-sky-700 px-4 py-2 text-sm font-semibold text-white" onClick={paperTrade}>
              Paper trade
            </button>
          </div>
          {msg && <p className={`mb-2 text-sm ${msg.ok ? "text-emerald-500" : "text-red-500"}`}>{msg.text}</p>}
          <ul className="divide-y divide-fg/10 text-sm">
            {Object.entries(packet.execution.components).map(([k, v]) => (
              <li key={k} className="flex flex-col gap-0.5 py-2 sm:flex-row sm:items-center sm:gap-3">
                <span className="w-16 font-mono">{k}</span>
                <Verdict v={packet.gates.find((g) => g.gate === k)?.verdict ?? (v.points ? "PASS" : "FAIL")} />
                <span className="flex-1 text-fg/80">{v.reason}</span>
                {!v.points && <span className="text-xs text-fg/50">{FIX_HINT[k]}</span>}
              </li>
            ))}
          </ul>
        </section>

        <section className="rounded-lg border border-fg/15 p-3 text-sm">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-semibold">Paper ledger</h2>
            <button className="text-xs text-fg/60 underline" onClick={() => setLedger(newLedger(new Date().toISOString().slice(0, 10)))}>
              Reset
            </button>
          </div>
          <p>
            Cash ${ledger.cash.toFixed(2)} · Realized today ${ledger.realizedToday.toFixed(2)} (limit −${RAILS.dailyLossLimit}) · Open {ledger.positions.length}/
            {RAILS.maxPositions}
          </p>
          <ul className="mt-2 divide-y divide-fg/10">
            {ledger.positions.map((p) => (
              <li key={p.intentId} className="flex items-center justify-between py-2">
                <span>
                  {p.symbol} ×{p.qty} · cost ${p.costBasis.toFixed(2)}
                </span>
                <button className="rounded border border-fg/20 px-2 py-1 text-xs" onClick={() => closeAt(p.intentId)}>
                  Close at current quotes
                </button>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-fg/60">
            Live unlock: {unlock.unlocked ? "criteria met" : unlock.reasons.join(" · ")}. Scores: {ledger.scoreHistory.join(", ") || "none yet"}. Broker check:{" "}
            {reconcile(ledger, []).drift.length} positions not yet matched to broker.
          </p>
        </section>
      </div>
    </div>
  );
}
