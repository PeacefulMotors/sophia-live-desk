"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Activity, Pause, Play, Radio, RefreshCw, Shield } from "lucide-react";
import { toast } from "sonner";
import { TalosTab } from "@/components/desk/talos-tab";
import { RuleRegistryPanel } from "@/components/desk/rule-registry-panel";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { INDEX_META } from "@/lib/market/symbols";
import { lookupSymbol, pullQuotes, pullSources, runCryptoScan, runScan } from "@/lib/sophia/actions";
import type { SourceRow } from "@/lib/sophia/data-sources";
import { monteCarlo } from "@/lib/sophia/montecarlo";
import { sessionState } from "@/lib/sophia/session";
import { liveReadyHint, mistakeRate } from "@/lib/sophia/school";
import { BROKER_SNAPSHOT } from "@/lib/sophia/snapshot";
import { useDesk } from "@/lib/sophia/store";
import {
  CRYPTO_NAMES,
  CRYPTO_PARENT,
  CRYPTO_SPOT,
  GROUP_CHIPS,
  INDEX_CASH,
  LIQUID_ETFS,
  WATCHLIST,
  groupLabel,
  isBook,
  sleeveOf,
  type TapeGroup,
} from "@/lib/sophia/universe";
import {
  LOOP,
  RISK,
  type CalendarEvent,
  type Decision,
  type DecisionTicket,
  type DeskTab as TabId,
  type LiveQuote,
  type PaperSlot,
  type SourceHealth,
} from "@/lib/sophia/types";
import { compactTime, pct, usd } from "@/lib/utils";

const TABS: { id: TabId; label: string }[] = [
  { id: "desk", label: "Desk" },
  { id: "talos", label: "TALOS" },
  { id: "scan", label: "Scanner" },
  { id: "paper", label: "Paper" },
  { id: "quantum", label: "Quantum" },
  { id: "ops", label: "Ops" },
];

const FALLBACK_CAL: CalendarEvent[] = [
  {
    id: "cpi",
    name: "CPI (Aug)",
    at: "2026-09-11T12:30:00.000Z",
    impact: "high",
    previous: "July 3.4% YoY · core 2.5%",
    consensus: "Printed: 3.4% YoY / +0.4% MoM · core 2.4% / +0.3% MoM (hot vs 0.2%)",
    note: "Core hot. Gasoline +3.9%. FOMC Wed 16 Sep. LIVE locked until 10:30 ET. Hike odds ~80–90%. Paper only.",
  },
  {
    id: "fomc",
    name: "FOMC decision",
    at: "2026-09-16T18:00:00.000Z",
    impact: "high",
    previous: "Hold (3.50–3.75%)",
    consensus: "Hike 25 bp ~80–90% after hot core CPI",
    note: "Event circuit stays on for the decision window. Paper only.",
  },
];

function toneFor(d: Decision): "up" | "warn" | "neutral" {
  if (d === "TRADE_ELIGIBLE") return "up";
  if (d === "WATCH") return "warn";
  return "neutral";
}

function fmtIndex(symbol: string, last: number) {
  if (symbol === "TNX") return `${last.toFixed(3)}%`;
  if (symbol === "VIX" || symbol === "DXY") return last.toFixed(2);
  return last.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function fmtVol(n?: number) {
  if (!n) return "—";
  if (n >= 1e9) return `${(n / 1e9).toFixed(1)}B`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `${Math.round(n / 1e3)}k`;
  return String(Math.round(n));
}

function chipLabel(k: TapeGroup) {
  if (k === "listed") return "Listed";
  if (k === "book") return "Book";
  return groupLabel(k);
}

function eventWhen(iso: string) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("en-US", {
    timeZone: "America/New_York",
    weekday: "short",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  });
}

export function CommandCenter() {
  const mode = useDesk((s) => s.mode);
  const tab = useDesk((s) => s.tab);
  const paper = useDesk((s) => s.paper);
  const tickets = useDesk((s) => s.tickets);
  const quotes = useDesk((s) => s.quotes);
  const extraSymbols = useDesk((s) => s.extraSymbols);
  const autoDecide = useDesk((s) => s.autoDecide);
  const autoPaper = useDesk((s) => s.autoPaper);
  const lastScanAt = useDesk((s) => s.lastScanAt);
  const quotesAt = useDesk((s) => s.quotesAt);
  const health = useDesk((s) => s.health);
  const journal = useDesk((s) => s.journal);
  const replay = useDesk((s) => s.replay);
  const calendar = useDesk((s) => s.calendar);
  const cpiLabel = useDesk((s) => s.cpiLabel);
  const marketCount = useDesk((s) => s.marketCount);
  const school = useDesk((s) => s.school);

  const [scanning, setScanning] = useState(false);
  const [session, setSession] = useState(() => sessionState());
  const scanningRef = useRef(false);
  const extraRef = useRef(extraSymbols);
  extraRef.current = extraSymbols;

  useEffect(() => {
    const id = window.setInterval(() => setSession(sessionState()), 15_000);
    return () => window.clearInterval(id);
  }, []);

  const pull = useCallback(async () => {
    try {
      const res = await pullQuotes({ data: { symbols: extraRef.current } });
      if (res.ok) {
        useDesk.getState().setQuotes(res.quotes, res.at, res.health, res.marketCount);
        useDesk.getState().setCalendar(res.calendar, res.cpi.printed ? "Printed" : res.cpi.countdown);
      }
    } catch {
      /* keep last tape */
    }
  }, []);

  const scan = useCallback(async (announce = false) => {
    if (scanningRef.current) return;
    scanningRef.current = true;
    setScanning(true);
    try {
      const s = useDesk.getState();
      const res = await runScan({
        data: {
          symbols: [...WATCHLIST, ...s.extraSymbols],
          equity: s.paper.equity,
          cash: s.paper.cash,
          openCount: s.paper.positions.length,
          dailyPnl: s.paper.dailyPnl,
          mode: s.mode,
        },
      });
      if (res.ok) {
        s.setTickets(res.tickets, res.at);
        s.setQuotes(res.quotes, res.at, res.health, res.marketCount);
        s.setReplay(res.replay);
        s.setCalendar(res.calendar, res.cpi.printed ? "Printed" : res.cpi.countdown);
        if (s.autoPaper && s.mode === "PAPER") {
          let filled = 0;
          for (const t of res.tickets) {
            if (t.paperProbeAllowed && LIQUID_ETFS.has(t.symbol)) {
              if (useDesk.getState().probe(t, `Paper school ${sessionState().paperSlot}`)) filled++;
            }
          }
          if (filled === 0 && useDesk.getState().paper.positions.length === 0) {
            const spy = res.tickets.find((t) => t.symbol === "SPY");
            useDesk.getState().noteWait(
              spy?.confluence.wave?.note ??
                `${sessionState().paperSlot}: no paper fill. Sitting on hands is a trade. Waiting for MACD recross on a test of the low.`,
            );
          }
        }
        if (announce) {
          const market = res.tickets.filter((t) => !isBook(t.symbol)).length;
          toast(`Scan wrote ${res.tickets.length} tickets`, {
            description: `${res.marketCount.toLocaleString()} listed · ${res.marketScan} movers scored · ${market} not on your book`,
          });
        }
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Scan failed");
    } finally {
      scanningRef.current = false;
      setScanning(false);
    }
  }, []);

  useEffect(() => {
    void pull();
    const id = window.setInterval(() => void pull(), LOOP.tapeMs);
    return () => window.clearInterval(id);
  }, [pull]);

  useEffect(() => {
    if (!autoDecide) return;
    void scan();
    const id = window.setInterval(() => {
      if (useDesk.getState().autoDecide) void scan();
    }, LOOP.decideMs);
    return () => window.clearInterval(id);
  }, [autoDecide, scan]);

  const pulseCrypto = useCallback(async () => {
    try {
      const s = useDesk.getState();
      const res = await runCryptoScan({
        data: {
          equity: s.paper.equity,
          cash: s.paper.cash,
          openCount: s.paper.positions.length,
          dailyPnl: s.paper.dailyPnl,
          mode: s.mode,
        },
      });
      if (!res.ok) return;
      s.mergeTickets(res.tickets, res.at);
      if (res.quotes.length) s.setQuotes(res.quotes, res.at);
      if (s.autoPaper && s.mode === "PAPER") {
        for (const t of res.tickets) {
          if (t.paperProbeAllowed && t.symbol === CRYPTO_PARENT) {
            const filled = useDesk.getState().probe(t, "Autopilot IBIT — parent BTC ETF");
            if (filled) toast(`Paper buy ${t.symbol}`, { description: usd(t.size.notional) });
          }
        }
      }
    } catch {
      /* keep last crypto tickets */
    }
  }, []);

  useEffect(() => {
    if (!autoDecide) return;
    void pulseCrypto();
    const id = window.setInterval(() => {
      if (useDesk.getState().autoDecide) void pulseCrypto();
    }, LOOP.cryptoMs);
    return () => window.clearInterval(id);
  }, [autoDecide, pulseCrypto]);

  const paperPulse = useCallback(() => {
    const s = useDesk.getState();
    if (!s.autoPaper || s.mode !== "PAPER") return;
    const sess = sessionState();
    if (!sess.paperAllowed) return;
    let filled = 0;
    for (const t of s.tickets) {
      if (t.paperProbeAllowed && LIQUID_ETFS.has(t.symbol)) {
        if (s.probe(t, `Paper school ${sess.paperSlot}`)) filled++;
      }
    }
    if (filled === 0 && s.paper.positions.length === 0) {
      const spy = s.tickets.find((t) => t.symbol === "SPY");
      s.noteWait(
        spy?.confluence.wave?.note ??
          `${sess.paperSlot}: no paper fill this slot. The market still has to test both sides — waiting is the trade.`,
      );
    }
  }, []);

  useEffect(() => {
    if (!autoPaper) return;
    paperPulse();
    const id = window.setInterval(() => {
      if (useDesk.getState().autoPaper) paperPulse();
    }, LOOP.paperMs);
    return () => window.clearInterval(id);
  }, [autoPaper, paperPulse]);

  const paused = mode === "PAUSED";
  const listedLive = Object.values(quotes).filter((q) => q.listed && q.last > 0).length;
  const listedShown = marketCount || listedLive;
  const dailyTone = paper.dailyPnl > 0 ? "up" : paper.dailyPnl < 0 ? "down" : undefined;

  return (
    <div className="min-h-dvh bg-bg text-fg">
      <div className="mx-auto flex max-w-7xl flex-col gap-4 px-4 py-4 sm:px-6 sm:py-6">
        <header className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-lg font-semibold tracking-tight sm:text-xl">SOPHIA Live Desk</h1>
              <Badge tone={paused ? "warn" : "accent"}>{paused ? "PAUSED" : "PAPER"}</Badge>
            </div>
            <p className="mt-1 text-sm text-muted">
              Paper school {session.paperSlot === "closed" ? "reviewing" : `ON · ${session.paperSlot} slot`} ·{" "}
              {school.mistakeCount} mistakes / {school.correctCount} correct · live locked
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" variant="secondary" onClick={() => void scan(true)} disabled={scanning}>
              <RefreshCw className={`size-4 ${scanning ? "animate-spin" : ""}`} />
              {scanning ? "Scanning…" : "Scan"}
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={() => {
                const s = useDesk.getState();
                let n = 0;
                for (const t of s.tickets) {
                  if (t.paperProbeAllowed && LIQUID_ETFS.has(t.symbol)) {
                    if (s.probe(t, `One-tap paper ${session.paperSlot}`)) n++;
                  }
                }
                if (n) toast(`Paper filled ${n}`, { description: "Sleeve caps. Not live." });
                else toast.error("No armed ETF. Scan, then paper the oversold test of the low.");
              }}
            >
              Paper now
            </Button>
            <Button
              type="button"
              size="sm"
              variant={paused ? "default" : "ghost"}
              onClick={() => useDesk.getState().setMode(paused ? "PAPER" : "PAUSED")}
            >
              {paused ? <Play className="size-4" /> : <Pause className="size-4" />}
              {paused ? "Resume desk" : "Pause desk"}
            </Button>
          </div>
        </header>

        <nav className="flex flex-wrap gap-1" aria-label="Desk sections">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => useDesk.getState().setTab(t.id)}
              className={`h-11 rounded-md px-4 text-sm ${tab === t.id ? "bg-accent text-accent-fg" : "bg-surface-2 text-muted"}`}
            >
              {t.label}
            </button>
          ))}
        </nav>

        <ConnectionStrip
          health={health}
          quotesAt={quotesAt}
          listed={listedShown}
          book={WATCHLIST.length}
          cpi={cpiLabel}
          slot={session.paperSlot}
          paperOn={autoPaper && !paused}
        />

        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
          <Stat label="Listed tape" value={listedShown ? listedShown.toLocaleString() : "…"} />
          <Stat label="Book" value={String(WATCHLIST.length)} />
          <Stat label="CPI" value={cpiLabel || "—"} />
          <Stat label="Session" value={session.paperSlot === "closed" ? session.label.replace("Regular session ", "") : session.paperSlot} />
          <Stat label="Sleeve" value={usd(paper.equity)} />
          <Stat label="Paper open" value={String(paper.positions.length)} />
          <Stat label="Daily" value={usd(paper.dailyPnl)} tone={dailyTone} />
        </div>

        <PaperDock />

        {tab === "desk" ? (
          <>
            <IndexStrip quotes={quotes} />
            <CryptoWatch tickets={tickets} quotes={quotes} />
            <IndicatorWatch tickets={tickets} />
            <CpiBoard events={calendar.length ? calendar : FALLBACK_CAL} sessionNote={session.eventNote} />
          </>
        ) : null}

        {tab === "desk" ? (
          <DeskTab
            tickets={tickets}
            quotes={quotes}
            lastScanAt={lastScanAt}
            extraSymbols={extraSymbols}
            autoDecide={autoDecide}
            autoPaper={autoPaper}
            onAutoDecide={(on) => useDesk.getState().setAutoDecide(on)}
            onAutoPaper={(on) => useDesk.getState().setAutoPaper(on)}
            onAddSymbol={(s) => useDesk.getState().addSymbol(s)}
          />
        ) : null}
        {tab === "talos" ? <TalosTab /> : null}
        {tab === "scan" ? (
          <ScanTab
            tickets={tickets}
            quotes={quotes}
            scanning={scanning}
            lastScanAt={lastScanAt}
            modePaper={mode === "PAPER"}
            onProbe={(t) => {
              const ok = useDesk.getState().probe(t, LIQUID_ETFS.has(t.symbol) ? "Autopilot liquid ETF" : "Manual single-name paper probe");
              if (ok) toast(`Paper buy ${t.symbol}`, { description: usd(t.size.notional) });
              else toast.error(`${t.symbol} probe blocked`);
            }}
          />
        ) : null}
        {tab === "paper" ? (
          <PaperTab
            onFlatten={(sym, last, why) => useDesk.getState().flatten(sym, last, why)}
            onReset={() => useDesk.getState().resetPaper()}
          />
        ) : null}
        {tab === "quantum" ? <QuantumTab /> : null}
        {tab === "ops" ? <OpsTab journal={journal} health={health} /> : null}

        {/* Shared Trading Rule Registry: always visible on every desk tab, including TALOS. */}
        <RuleRegistryPanel />
      </div>
    </div>
  );
}

function Stat({
  label,
  value,
  tone,
}: {
  label: string;
  value: string;
  tone?: "up" | "down";
}) {
  return (
    <div className="min-w-0 rounded-lg border border-border bg-surface px-3 py-2">
      <p className="text-xs uppercase tracking-wide text-muted">{label}</p>
      <p
        className={`truncate font-mono text-sm tabular-nums ${
          tone === "up" ? "text-up" : tone === "down" ? "text-down" : "text-fg"
        }`}
      >
        {value}
      </p>
    </div>
  );
}

function ConnectionStrip({
  health,
  quotesAt,
  listed,
  book,
  cpi,
  slot,
  paperOn,
}: {
  health: SourceHealth | null;
  quotesAt: string | null;
  listed: number;
  book: number;
  cpi: string;
  slot: PaperSlot;
  paperOn: boolean;
}) {
  const pill = (ok: boolean | undefined, label: string) => (
    <span className={`font-mono text-xs ${ok ? "text-up" : ok === false ? "text-down" : "text-subtle"}`}>{label}</span>
  );
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-border bg-surface px-3 py-2 text-xs text-muted">
      <Activity className="size-3.5 text-muted" />
      {pill(health?.yahoo, "Yahoo")}
      {pill(health?.cnbc, "CNBC")}
      {pill(health?.nasdaq, "Nasdaq")}
      <span className="font-mono text-xs text-warn">Barchart blocked</span>
      <span className={`font-mono text-xs ${paperOn ? "text-up" : "text-warn"}`}>
        Paper school {paperOn ? "ON" : "off"} · {slot}
      </span>
      <span className="font-mono text-xs text-muted">CPI {cpi || "…"}</span>
      <span className="ml-auto font-mono text-xs text-subtle">
        {listed ? `${listed.toLocaleString()} listed` : "listed tape…"} · {book} book
        {quotesAt ? ` · ${compactTime(quotesAt)}` : ""}
      </span>
    </div>
  );
}

function PaperDock() {
  const paper = useDesk((s) => s.paper);
  const tickets = useDesk((s) => s.tickets);
  const quotes = useDesk((s) => s.quotes);
  const ready = tickets.filter((t) => t.paperProbeAllowed && LIQUID_ETFS.has(t.symbol)).slice(0, 5);
  return (
    <Card>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-medium">Paper dock</h2>
          <p className="mt-1 text-xs text-subtle">
            One tap fills liquid ETFs that pass the tape. Caps {usd(RISK.maxNotional)} · max {RISK.maxPositions} · not live.
          </p>
        </div>
        <Button
          type="button"
          size="sm"
          disabled={ready.length === 0 || paper.positions.length >= RISK.maxPositions}
          onClick={() => {
            let n = 0;
            for (const t of ready) {
              if (useDesk.getState().probe(t, `Dock paper ${sessionState().paperSlot}`)) n++;
            }
            if (n) toast(`Paper filled ${n}`);
            else toast.error("Nothing to fill");
          }}
        >
          Paper {Math.min(ready.length, RISK.maxPositions - paper.positions.length) || 0} now
        </Button>
      </div>
      <div className="mt-3 grid gap-2 lg:grid-cols-2">
        <div>
          <p className="mb-1 text-xs uppercase tracking-wide text-muted">Open</p>
          {paper.positions.length === 0 ? (
            <p className="text-sm text-muted">Flat. Armed names sit on the right — tap Paper now.</p>
          ) : (
            <ul className="space-y-1">
              {paper.positions.map((p) => {
                const last = quotes[p.symbol]?.last ?? p.avg;
                const u = (last - p.avg) * p.shares;
                return (
                  <li key={p.symbol} className="flex items-center justify-between gap-2 font-mono text-sm">
                    <span>
                      {p.symbol} {usd(last)}
                    </span>
                    <span className="flex items-center gap-2">
                      <span className={u >= 0 ? "text-up" : "text-down"}>{usd(u)}</span>
                      <Button type="button" size="sm" variant="ghost" onClick={() => useDesk.getState().flatten(p.symbol, last, "Dock flatten")}>
                        Out
                      </Button>
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
        <div>
          <p className="mb-1 text-xs uppercase tracking-wide text-muted">Armed this scan</p>
          {ready.length === 0 ? (
            <p className="text-sm text-muted">No ETF armed. Oversold + MACD slope up is the dip fill. Scan again.</p>
          ) : (
            <ul className="space-y-1">
              {ready.map((t) => (
                <li key={t.symbol} className="flex items-center justify-between gap-2 font-mono text-sm">
                  <span>
                    {t.symbol} sc {t.confluence.score} · stoch {t.confluence.ind.stochK}/{t.confluence.ind.stochD} · MACD{" "}
                    {t.confluence.ind.macd.hist > 0 ? "+" : ""}
                    {t.confluence.ind.macd.hist}
                  </span>
                  <Button type="button" size="sm" onClick={() => {
                    const ok = useDesk.getState().probe(t, "Dock single");
                    if (ok) toast(`Paper buy ${t.symbol}`, { description: usd(t.size.notional) });
                    else toast.error(`${t.symbol} blocked`);
                  }}>
                    Paper {usd(t.size.notional)}
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </Card>
  );
}

function IndexStrip({ quotes }: { quotes: Record<string, LiveQuote> }) {
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
      {INDEX_CASH.map((sym) => {
        const q = quotes[sym];
        const last = q?.last ?? 0;
        const chg = q?.changePct ?? 0;
        return (
          <div key={sym} className="rounded-lg border border-border bg-surface px-3 py-2">
            <p className="font-mono text-xs text-muted">
              {sym}
              <span className="ml-1 text-subtle">{INDEX_META[sym]?.name}</span>
            </p>
            <p className={`font-mono text-sm tabular-nums ${last ? (chg >= 0 ? "text-up" : "text-down") : "text-subtle"}`}>
              {last ? fmtIndex(sym, last) : "—"}{" "}
              <span className="text-xs">{last ? pct(chg) : ""}</span>
            </p>
          </div>
        );
      })}
    </div>
  );
}

const CRYPTO_BOARD = [...CRYPTO_SPOT, ...CRYPTO_NAMES] as const;

function CryptoWatch({
  tickets,
  quotes,
}: {
  tickets: DecisionTicket[];
  quotes: Record<string, LiveQuote>;
}) {
  const by = useMemo(() => new Map(tickets.map((t) => [t.symbol, t])), [tickets]);
  const parent = by.get(CRYPTO_PARENT);
  const parentOk = parent ? parent.confluence.ind.macd.hist > 0 && parent.confluence.mas.fastVsSlow === "bull" : false;
  return (
    <Card>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Radio className="size-4 text-accent" />
          <h2 className="text-sm font-medium">Crypto sleeve</h2>
        </div>
        <Badge tone={parentOk ? "up" : "warn"}>
          IBIT parent {parentOk ? "confirmed" : "blocked"}
          {parent ? ` · MACD ${parent.confluence.ind.macd.hist > 0 ? "+" : ""}${parent.confluence.ind.macd.hist}` : ""}
        </Badge>
      </div>
      <p className="mb-3 text-xs text-subtle">
        Autopilot may size IBIT only. MSTR/COIN/miners stay manual and need a confirmed IBIT recross — a bounce in MSTR
        while Bitcoin's ETF is still fading is not a trade. BTC-USD is context, never sized. Pulse every 30s.
      </p>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
        {CRYPTO_BOARD.map((sym) => {
          const q = quotes[sym];
          const t = by.get(sym);
          const last = q?.last ?? t?.confluence.last ?? 0;
          const chg = q?.changePct ?? t?.confluence.changePct ?? 0;
          const macd = t?.confluence.ind.macd;
          const probe = t?.paperProbeAllowed;
          return (
            <div key={sym} className="rounded-md bg-surface-2 px-3 py-2">
              <p className="font-mono text-xs text-muted">
                {sym}
                {sym === CRYPTO_PARENT ? <span className="ml-1 text-accent">autopilot</span> : null}
                {sym === "BTC-USD" ? <span className="ml-1 text-subtle">spot</span> : null}
              </p>
              <p className={`font-mono text-sm tabular-nums ${last ? (chg >= 0 ? "text-up" : "text-down") : "text-subtle"}`}>
                {last ? (sym === "BTC-USD" ? last.toLocaleString("en-US", { maximumFractionDigits: 0 }) : usd(last)) : "—"}{" "}
                <span className="text-xs">{last ? pct(chg) : ""}</span>
              </p>
              <p className="mt-1 font-mono text-[11px] text-muted">
                {t ? `sc ${t.confluence.score}` : "—"}
                {macd ? ` · MACD ${macd.hist > 0 ? "+" : ""}${macd.hist} ${macd.slope}` : ""}
                {t ? ` · RSI ${t.confluence.ind.rsi} · stoch ${t.confluence.ind.stochK}/${t.confluence.ind.stochD}` : ""}
              </p>
              <div className="mt-1">
                {probe ? (
                  <Badge tone="up">probe</Badge>
                ) : t ? (
                  <Badge tone={t.decision === "WATCH" ? "warn" : "neutral"}>{t.decision}</Badge>
                ) : (
                  <Badge tone="neutral">…</Badge>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </Card>
  );
}

function IndicatorWatch({ tickets }: { tickets: DecisionTicket[] }) {
  const rows = useMemo(() => {
    const prefer = new Set(["SPY", "QQQ", "IWM", "DIA", "SMH", "TLT", "GLD", "SLV", "XLE", "UUP", "IBIT", "XLK"]);
    const ranked = [...tickets].sort((a, b) => {
      const pa = prefer.has(a.symbol) ? 1 : 0;
      const pb = prefer.has(b.symbol) ? 1 : 0;
      if (pb !== pa) return pb - pa;
      const pr = Number(b.paperProbeAllowed) - Number(a.paperProbeAllowed);
      if (pr) return pr;
      return b.confluence.score - a.confluence.score;
    });
    const seen = new Set<string>();
    const out: DecisionTicket[] = [];
    for (const t of ranked) {
      if (seen.has(t.symbol)) continue;
      seen.add(t.symbol);
      out.push(t);
      if (out.length >= 12) break;
    }
    return out;
  }, [tickets]);

  return (
    <Card>
      <div className="mb-3 flex items-center gap-2">
        <Activity className="size-4 text-accent" />
        <h2 className="text-sm font-medium">Full tape — every indicator</h2>
      </div>
      <p className="mb-3 text-xs text-subtle">
        MACD, RSI, Stoch K/D, ADX, Bollinger %, ATR, EMA stack, and the week/month test. Watched every scan. Autopilot still
        only sizes liquid ETFs when MACD + MAs agree.
      </p>
      {rows.length === 0 ? (
        <p className="text-sm text-muted">Scan writes the board. Sitting here empty is not a read.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] text-left text-xs">
            <thead className="text-muted">
              <tr className="border-b border-border">
                <th className="py-2 pr-2 font-medium">Name</th>
                <th className="py-2 pr-2 font-medium">Last</th>
                <th className="py-2 pr-2 font-medium">MACD</th>
                <th className="py-2 pr-2 font-medium">RSI</th>
                <th className="py-2 pr-2 font-medium">Stoch</th>
                <th className="py-2 pr-2 font-medium">%R</th>
                <th className="py-2 pr-2 font-medium">CCI</th>
                <th className="py-2 pr-2 font-medium">VWAP</th>
                <th className="py-2 pr-2 font-medium">1h</th>
                <th className="py-2 pr-2 font-medium">ADX</th>
                <th className="py-2 pr-2 font-medium">Stack</th>
                <th className="py-2 font-medium">Wave</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((t) => {
                const i = t.confluence.ind;
                const macdUp = i.macd.hist > 0;
                return (
                  <tr key={t.symbol} className="border-b border-border/60">
                    <td className="py-2 pr-2 font-mono">
                      {t.symbol}
                      {t.paperProbeAllowed ? <span className="ml-1 text-up">probe</span> : null}
                    </td>
                    <td className={`py-2 pr-2 font-mono ${t.confluence.changePct >= 0 ? "text-up" : "text-down"}`}>
                      {usd(t.confluence.last)} {pct(t.confluence.changePct)}
                    </td>
                    <td className={`py-2 pr-2 font-mono ${macdUp ? "text-up" : "text-down"}`}>
                      {i.macd.hist > 0 ? "+" : ""}
                      {i.macd.hist} {i.macd.slope}
                    </td>
                    <td className="py-2 pr-2 font-mono">{i.rsi}</td>
                    <td
                      className={`py-2 pr-2 font-mono ${
                        i.stochZone === "oversold" ? "text-up" : i.stochZone === "overbought" ? "text-warn" : ""
                      }`}
                    >
                      {i.stochK}/{i.stochD} {i.stochCross ?? ""}
                    </td>
                    <td className="py-2 pr-2 font-mono">{i.willR ?? "—"}</td>
                    <td className="py-2 pr-2 font-mono">{i.cci ?? "—"}</td>
                    <td className={`py-2 pr-2 font-mono ${(i.vwapVsPct ?? 0) >= 0 ? "text-up" : "text-down"}`}>
                      {i.vwap ? `${i.vwapVsPct > 0 ? "+" : ""}${i.vwapVsPct}%` : "—"}
                    </td>
                    <td className={`py-2 pr-2 font-mono ${t.confluence.mas.hourFastVsSlow === "bull" ? "text-up" : "text-down"}`}>
                      {t.confluence.mas.hourFastVsSlow ?? "—"}
                    </td>
                    <td className="py-2 pr-2 font-mono">{i.adx}</td>
                    <td className={`py-2 pr-2 font-mono ${t.confluence.mas.stack === "bull" ? "text-up" : t.confluence.mas.stack === "bear" ? "text-down" : "text-warn"}`}>
                      {t.confluence.mas.stack}
                    </td>
                    <td className="py-2 font-mono text-muted">
                      {t.confluence.wave ? `${t.confluence.wave.phase.replaceAll("_", " ")} · w${Math.round(t.confluence.wave.locWeek * 100)}%` : "—"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

function CpiBoard({ events, sessionNote }: { events: CalendarEvent[]; sessionNote?: string }) {
  return (
    <Card>
      <div className="mb-3 flex items-center gap-2">
        <Radio className="size-4 text-warn" />
        <h2 className="text-sm font-medium">Event board</h2>
      </div>
      {sessionNote ? <p className="mb-3 text-sm text-warn">{sessionNote}</p> : null}
      <div className="grid gap-3 md:grid-cols-2">
        {events.map((e) => (
          <div key={e.id} className="rounded-md bg-surface-2 px-3 py-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm font-medium">{e.name}</p>
              <Badge tone={e.impact === "high" ? "warn" : "neutral"}>{eventWhen(e.at)}</Badge>
            </div>
            <p className="mt-1 text-xs text-muted">Previous {e.previous}</p>
            <p className="text-xs text-muted">Consensus {e.consensus}</p>
            <p className="mt-1 text-xs text-subtle">{e.note}</p>
          </div>
        ))}
      </div>
    </Card>
  );
}

function DeskTab({
  tickets,
  quotes,
  lastScanAt,
  extraSymbols,
  autoDecide,
  autoPaper,
  onAutoDecide,
  onAutoPaper,
  onAddSymbol,
}: {
  tickets: DecisionTicket[];
  quotes: Record<string, LiveQuote>;
  lastScanAt: string | null;
  extraSymbols: string[];
  autoDecide: boolean;
  autoPaper: boolean;
  onAutoDecide: (on: boolean) => void;
  onAutoPaper: (on: boolean) => void;
  onAddSymbol: (symbol: string) => void;
}) {
  const snap = BROKER_SNAPSHOT;
  const listedCount = useDesk((s) => s.marketCount);
  const book = useMemo(() => new Set([...WATCHLIST, ...extraSymbols]), [extraSymbols]);
  const listedRows = useMemo(
    () => Object.values(quotes).filter((q) => q.last > 0 && !INDEX_META[q.symbol]),
    [quotes],
  );
  const bookRows: LiveQuote[] = [...book].map((sym) => {
    const live = quotes[sym];
    if (live) return live;
    return {
      symbol: sym,
      last: 0,
      rthClose: 0,
      changePct: 0,
      asOf: "",
      session: "pre" as const,
      source: "yahoo" as const,
      kind: INDEX_META[sym]?.kind,
    };
  });
  const [sym, setSym] = useState("");
  const [query, setQuery] = useState("");
  const [adding, setAdding] = useState(false);
  const [sort, setSort] = useState<"move" | "vol" | "watch" | "sym">("move");
  const [group, setGroup] = useState<TapeGroup>("listed");
  const [page, setPage] = useState(0);
  const pageSize = 80;

  const watchSet = useMemo(
    () => new Set(tickets.filter((t) => t.decision === "WATCH" || t.paperProbeAllowed).map((t) => t.symbol)),
    [tickets],
  );
  const ticketBy = useMemo(() => new Map(tickets.map((t) => [t.symbol, t])), [tickets]);

  const universe =
    group === "listed"
      ? listedRows
      : group === "book"
        ? bookRows
        : [...bookRows, ...listedRows].filter((row, i, arr) => sleeveOf(row.symbol) === group && arr.findIndex((x) => x.symbol === row.symbol) === i);
  const qUp = query.trim().toUpperCase();
  const filtered = qUp
    ? (group === "listed" ? listedRows : universe).filter(
        (row) => row.symbol.includes(qUp) || (row.name ?? "").toUpperCase().includes(qUp),
      )
    : universe;
  const shown = [...filtered].sort((a, b) => {
    if (sort === "sym") return a.symbol.localeCompare(b.symbol);
    if (sort === "vol") return (b.volume ?? 0) - (a.volume ?? 0);
    if (sort === "watch") {
      return Number(watchSet.has(b.symbol)) - Number(watchSet.has(a.symbol)) || Math.abs(b.changePct) - Math.abs(a.changePct);
    }
    return Math.abs(b.changePct) - Math.abs(a.changePct);
  });
  const pages = Math.max(1, Math.ceil(shown.length / pageSize));
  const safePage = Math.min(page, pages - 1);
  const view = shown.slice(safePage * pageSize, (safePage + 1) * pageSize);
  const movers = [...listedRows]
    .filter((q) => q.last >= 2 && q.last <= 800 && !/W$|WS$|WT$|WW$/.test(q.symbol))
    .sort((a, b) => Math.abs(b.changePct) - Math.abs(a.changePct))
    .slice(0, 4);

  useEffect(() => {
    setPage(0);
  }, [group, query, sort]);

  async function add() {
    const s = sym.toUpperCase().replace(/[^A-Z.\-]/g, "");
    if (!s) return;
    setAdding(true);
    try {
      const res = await lookupSymbol({ data: { symbol: s } });
      if (!res.ok) throw new Error(res.error);
      useDesk.getState().setQuotes([res.quote], new Date().toISOString(), res.health);
      onAddSymbol(s);
      setSym("");
      toast(`${s} on the tape`, { description: `${usd(res.quote.last)} live vs RTH ${usd(res.quote.rthClose)}` });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Lookup failed");
    } finally {
      setAdding(false);
    }
  }

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
      <Card className="min-w-0 overflow-hidden">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-medium">
            Live tape · {(listedCount || listedRows.length).toLocaleString()} listed · {book.size} book ·{" "}
            {shown.length.toLocaleString()} shown
          </h2>
          <span className="font-mono text-xs text-muted">{lastScanAt ? `scan ${compactTime(lastScanAt)}` : "Scan not run"}</span>
        </div>
        <p className="mb-3 text-xs text-subtle">
          Nasdaq listed tape is the whole US stock + ETF book (~7,000 stocks, ~5,000 ETFs). Your 290-name Robinhood / IBKR /
          Notion list is the Book chip. The scanner scores that book plus the liquid names that are actually moving. Autopilot
          still only sizes liquid ETFs. Type a symbol to pin anything else.
        </p>
        <div className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
          {movers.map((q) => (
            <div key={q.symbol} className="rounded-md bg-surface-2 px-2 py-1.5">
              <p className="font-mono text-xs text-muted">{q.symbol}</p>
              <p className={`font-mono text-sm tabular-nums ${q.changePct >= 0 ? "text-up" : "text-down"}`}>{pct(q.changePct)}</p>
            </div>
          ))}
        </div>
        <form
          className="mb-3 flex flex-wrap gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void add();
          }}
        >
          <input
            value={sym}
            onChange={(e) => setSym(e.target.value)}
            placeholder="Add ticker"
            aria-label="Add ticker to live tape"
            className="h-11 w-28 rounded-md border border-border bg-surface-2 px-3 font-mono text-sm uppercase text-fg outline-none placeholder:text-subtle focus-visible:ring-2 focus-visible:ring-accent/70 sm:w-36"
          />
          <Button type="submit" size="sm" variant="secondary" disabled={adding || !sym.trim()}>
            {adding ? "Looking up" : "Add to tape"}
          </Button>
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search 12k"
            aria-label="Search listed tape"
            className="h-11 min-w-28 flex-1 rounded-md border border-border bg-surface-2 px-3 font-mono text-sm uppercase text-fg outline-none placeholder:text-subtle focus-visible:ring-2 focus-visible:ring-accent/70 sm:max-w-48"
          />
          <div className="flex flex-wrap gap-1">
            {GROUP_CHIPS.map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => setGroup(k)}
                className={`h-11 rounded-md px-3 text-xs ${group === k ? "bg-accent text-accent-fg" : "bg-surface-2 text-muted"}`}
              >
                {chipLabel(k)}
              </button>
            ))}
          </div>
        </form>
        <div className="mb-3 flex flex-wrap items-center gap-1">
          {(["move", "vol", "watch", "sym"] as const).map((k) => (
            <button
              key={k}
              type="button"
              onClick={() => setSort(k)}
              className={`h-11 rounded-md px-3 text-xs ${sort === k ? "bg-surface-2 text-fg" : "text-muted"}`}
            >
              {k === "move" ? "Movers" : k === "vol" ? "Volume" : k === "watch" ? "Watch" : "A–Z"}
            </button>
          ))}
          <span className="ml-auto font-mono text-xs text-subtle">
            page {safePage + 1}/{pages}
          </span>
          <Button type="button" size="sm" variant="ghost" disabled={safePage <= 0} onClick={() => setPage((p) => Math.max(0, p - 1))}>
            Prev
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={safePage >= pages - 1}
            onClick={() => setPage((p) => Math.min(pages - 1, p + 1))}
          >
            Next
          </Button>
        </div>
        <div className="max-h-[32rem] overflow-auto">
          <table className="w-full text-left text-sm">
            <thead className="sticky top-0 bg-surface text-xs uppercase tracking-wide text-muted">
              <tr>
                <th className="pb-2 font-medium">Symbol</th>
                <th className="pb-2 font-medium">Live</th>
                <th className="pb-2 font-medium">Vol</th>
                <th className="pb-2 font-medium">MACD</th>
                <th className="pb-2 font-medium">Stack</th>
                <th className="pb-2 font-medium">Gate</th>
              </tr>
            </thead>
            <tbody className="font-mono tabular-nums">
              {view.map((q) => {
                const t = ticketBy.get(q.symbol);
                const stack = t?.confluence.mas.stack;
                const macd = t?.confluence.ind.macd;
                return (
                  <tr key={q.symbol} className="border-t border-border">
                    <td className="py-2 text-fg">
                      {q.symbol}
                      {book.has(q.symbol) ? <span className="ml-1 text-xs text-subtle">book</span> : null}
                      {q.kind === "etf" ? <span className="ml-1 text-xs text-subtle">etf</span> : null}
                    </td>
                    <td className={`py-2 ${q.last ? (q.changePct >= 0 ? "text-up" : "text-down") : "text-subtle"}`}>
                      {q.last
                        ? `${INDEX_META[q.symbol] ? fmtIndex(q.symbol, q.last) : usd(q.last)} ${pct(q.changePct)}`
                        : "—"}
                    </td>
                    <td className="py-2 text-muted">{fmtVol(q.volume)}</td>
                    <td className={`py-2 ${macd ? (macd.hist >= 0 ? "text-up" : "text-down") : "text-subtle"}`}>
                      {macd ? `${macd.hist > 0 ? "+" : ""}${macd.hist} ${macd.slope}` : "—"}
                    </td>
                    <td className="py-2">
                      {stack ? <Badge tone={stack === "bull" ? "up" : stack === "bear" ? "down" : "warn"}>{stack}</Badge> : "—"}
                    </td>
                    <td className="py-2">
                      {t ? <Badge tone={toneFor(t.decision)}>{t.decision}</Badge> : "—"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>

      <div className="grid min-w-0 gap-4">
        <Card>
          <div className="mb-2 flex items-center gap-2">
            <Shield className="size-4 text-muted" />
            <h2 className="text-sm font-medium">Automation</h2>
          </div>
          <p className="text-sm text-muted">
            Listed tape is the full Nasdaq book, not a 290-name subset. Every two minutes SOPHIA scores your book plus ~120
            liquid movers. A 30-second crypto pulse re-scores IBIT / MSTR / COIN / BTC and will paper IBIT the moment MACD
            recrosses with bull MAs. Autopilot never sizes MSTR or COIN. Parent IBIT must confirm before any BTC proxy is a
            manual probe. CPI still blocks LIVE until 10:30 ET. No Robinhood send from this desk.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button type="button" size="sm" variant={autoDecide ? "default" : "secondary"} onClick={() => onAutoDecide(!autoDecide)}>
              Auto-decide {autoDecide ? "on" : "off"}
            </Button>
            <Button type="button" size="sm" variant={autoPaper ? "default" : "secondary"} onClick={() => onAutoPaper(!autoPaper)}>
              Paper autopilot {autoPaper ? "armed" : "off"}
            </Button>
          </div>
        </Card>
        <Card>
          <h2 className="mb-2 text-sm font-medium">Agentic sleeve</h2>
          <p className="font-mono text-2xl tabular-nums">{usd(snap.agentic.accountValue)}</p>
          <dl className="mt-3 grid grid-cols-2 gap-2 text-sm">
            <div>
              <dt className="text-muted">Cash</dt>
              <dd className="font-mono">{usd(snap.agentic.cash)}</dd>
            </div>
            <div>
              <dt className="text-muted">Buying power</dt>
              <dd className="font-mono">{usd(snap.agentic.buyingPower)}</dd>
            </div>
            <div>
              <dt className="text-muted">Options</dt>
              <dd>L3 · debit only</dd>
            </div>
            <div>
              <dt className="text-muted">Last4</dt>
              <dd className="font-mono">{snap.agentic.last4}</dd>
            </div>
          </dl>
          <p className="mt-3 text-xs text-subtle">
            HUMAN_CONFIRM for live. This desk never sends a Robinhood order. Paper sleeve is {usd(RISK.sleeve)}, max{" "}
            {usd(RISK.maxNotional)} notional, {usd(RISK.maxRiskDollars)} risk.
          </p>
        </Card>
      </div>
    </div>
  );
}

function ScanTab({
  tickets,
  quotes,
  scanning,
  lastScanAt,
  modePaper,
  onProbe,
}: {
  tickets: DecisionTicket[];
  quotes: Record<string, LiveQuote>;
  scanning: boolean;
  lastScanAt: string | null;
  modePaper: boolean;
  onProbe: (t: DecisionTicket) => void;
}) {
  const [filter, setFilter] = useState<"all" | "watch" | "probe" | "market" | "crypto" | "abstain">("all");
  const marketN = tickets.filter((t) => !isBook(t.symbol)).length;
  const cryptoN = tickets.filter((t) => sleeveOf(t.symbol) === "crypto").length;
  const shown = tickets.filter((t) => {
    if (filter === "watch") return t.decision === "WATCH";
    if (filter === "probe") return t.paperProbeAllowed;
    if (filter === "market") return !isBook(t.symbol);
    if (filter === "crypto") return sleeveOf(t.symbol) === "crypto";
    if (filter === "abstain") return t.decision === "ABSTAIN";
    return true;
  });

  return (
    <Card>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-medium">
          Scanner · {tickets.length} tickets{scanning ? " · running" : ""}
        </h2>
        <span className="font-mono text-xs text-muted">{lastScanAt ? compactTime(lastScanAt) : "not run"}</span>
      </div>
      <p className="mb-3 text-xs text-subtle">
        BC-Confluence v1 · MACD + EMA/SMA stack on every scored name. Your 290-name book stays on the scan, plus ~120 liquid
        movers pulled from the full Nasdaq tape ({marketN} tickets not on your book this run). Autopilot still only sizes
        liquid ETFs. Scoring 12,000 daily charts would miss the open — movers get the bars.
      </p>
      <div className="mb-3 flex flex-wrap gap-1">
        {(["all", "watch", "probe", "crypto", "market", "abstain"] as const).map((k) => (
          <button
            key={k}
            type="button"
            onClick={() => setFilter(k)}
            className={`h-11 rounded-md px-3 text-xs ${filter === k ? "bg-accent text-accent-fg" : "bg-surface-2 text-muted"}`}
          >
            {k === "all"
              ? `All ${tickets.length}`
              : k === "watch"
                ? "Watch"
                : k === "probe"
                  ? "Probe"
                  : k === "crypto"
                    ? `Crypto ${cryptoN}`
                    : k === "market"
                      ? `Market ${marketN}`
                      : "Abstain"}
          </button>
        ))}
      </div>
      <div className="grid gap-3">
        {shown.length === 0 ? (
          <p className="text-sm text-muted">{scanning ? "Scoring book + listed movers…" : "No tickets in this filter. Run a scan."}</p>
        ) : null}
        {shown.slice(0, 80).map((t) => {
          const q = quotes[t.symbol];
          const last = q?.last ?? t.confluence.last;
          const chg = q?.changePct ?? t.confluence.changePct;
          const macd = t.confluence.ind.macd;
          const fromMarket = !isBook(t.symbol);
          return (
            <div key={t.id} className="rounded-md border border-border bg-surface-2 px-3 py-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p className="font-mono text-sm">
                    {t.symbol}
                    {fromMarket ? <span className="ml-2 text-xs text-subtle">listed tape</span> : <span className="ml-2 text-xs text-subtle">book</span>}
                  </p>
                  <p className={`font-mono text-xs tabular-nums ${chg >= 0 ? "text-up" : "text-down"}`}>
                    {usd(last)} {pct(chg)} · score {t.confluence.score}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-1">
                  <Badge tone={macd.hist >= 0 ? "up" : "down"}>
                    MACD {macd.hist > 0 ? "+" : ""}
                    {macd.hist} {macd.slope}
                  </Badge>
                  <Badge tone="neutral">RSI {t.confluence.ind.rsi}</Badge>
                  <Badge
                    tone={
                      t.confluence.ind.stochZone === "oversold"
                        ? "up"
                        : t.confluence.ind.stochZone === "overbought"
                          ? "warn"
                          : t.confluence.ind.stochCross === "bull"
                            ? "up"
                            : "down"
                    }
                  >
                    Stoch {t.confluence.ind.stochK}/{t.confluence.ind.stochD}
                    {t.confluence.ind.stochCross ? ` ${t.confluence.ind.stochCross}` : ""}
                  </Badge>
                  {t.confluence.ind.willR != null ? (
                    <Badge tone={t.confluence.ind.willR <= -80 ? "up" : t.confluence.ind.willR >= -20 ? "warn" : "neutral"}>
                      %R {t.confluence.ind.willR}
                    </Badge>
                  ) : null}
                  {t.confluence.ind.cci != null ? <Badge tone="neutral">CCI {t.confluence.ind.cci}</Badge> : null}
                  {t.confluence.ind.vwap ? (
                    <Badge tone={(t.confluence.ind.vwapVsPct ?? 0) >= 0 ? "up" : "down"}>
                      VWAP {t.confluence.ind.vwapVsPct > 0 ? "+" : ""}
                      {t.confluence.ind.vwapVsPct}%
                    </Badge>
                  ) : null}
                  <Badge tone={t.confluence.mas.hourFastVsSlow === "bull" ? "up" : "down"}>
                    1h {t.confluence.mas.hourFastVsSlow ?? "—"}
                  </Badge>
                  <Badge tone="neutral">ADX {t.confluence.ind.adx}</Badge>
                  <Badge tone="neutral">BB {t.confluence.ind.bbPct}</Badge>
                  <Badge tone="neutral">ATR {t.confluence.ind.atrPct}%</Badge>
                  <Badge tone={t.confluence.mas.stack === "bull" ? "up" : t.confluence.mas.stack === "bear" ? "down" : "warn"}>
                    {t.confluence.mas.stack}
                  </Badge>
                  {t.confluence.wave ? (
                    <Badge
                      tone={
                        t.confluence.wave.phase === "testing_low" || t.confluence.wave.phase === "breakdown"
                          ? "up"
                          : t.confluence.wave.phase === "testing_high" || t.confluence.wave.phase === "breakout"
                            ? "warn"
                            : "neutral"
                      }
                    >
                      {t.confluence.wave.phase.replaceAll("_", " ")}
                    </Badge>
                  ) : null}
                  <Badge tone={toneFor(t.decision)}>{t.decision}</Badge>
                </div>
              </div>
              <ul className="mt-2 space-y-1 text-xs text-muted">
                {t.reasons.slice(0, 4).map((r) => (
                  <li key={r}>{r}</li>
                ))}
              </ul>
              <p className="mt-2 text-xs text-subtle">
                {t.options.structure} · {t.options.note}
              </p>
              {t.paperProbeAllowed && modePaper ? (
                <Button type="button" size="sm" className="mt-3" onClick={() => onProbe(t)}>
                  Paper probe {usd(t.size.notional)}
                  {LIQUID_ETFS.has(t.symbol) ? "" : " · manual"}
                </Button>
              ) : t.size.blocked ? (
                <p className="mt-2 text-xs text-subtle">{t.size.blockReason}</p>
              ) : null}
            </div>
          );
        })}
      </div>
    </Card>
  );
}

function PaperTab({
  onFlatten,
  onReset,
}: {
  onFlatten: (symbol: string, last: number, why: string) => void;
  onReset: () => void;
}) {
  const paper = useDesk((s) => s.paper);
  const quotes = useDesk((s) => s.quotes);
  const replay = useDesk((s) => s.replay);
  const school = useDesk((s) => s.school);
  const tickets = useDesk((s) => s.tickets);
  const session = sessionState();
  const spy = tickets.find((t) => t.symbol === "SPY") ?? tickets.find((t) => t.symbol === "QQQ");
  const wave = spy?.confluence.wave;
  const labTone = replay && replay.pnl > 0 ? "text-up" : replay && replay.pnl < 0 ? "text-down" : "text-fg";
  const rate = mistakeRate(school);
  const graded = school.mistakeCount + school.correctCount;
  const ready = tickets.filter((t) => t.paperProbeAllowed && LIQUID_ETFS.has(t.symbol)).length;
  const ymd = new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" });
  const slots: PaperSlot[] = ["preopen", "open", "midday", "afternoon"];

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card>
        <h2 className="text-sm font-medium">Paper school</h2>
        <p className="mt-2 font-mono text-3xl tabular-nums">{usd(paper.equity)}</p>
        <dl className="mt-3 grid grid-cols-3 gap-2 text-sm">
          <div>
            <dt className="text-muted">Cash</dt>
            <dd className="font-mono">{usd(paper.cash)}</dd>
          </div>
          <div>
            <dt className="text-muted">Realized</dt>
            <dd className={`font-mono ${paper.realized >= 0 ? "text-up" : "text-down"}`}>{usd(paper.realized)}</dd>
          </div>
          <div>
            <dt className="text-muted">Daily</dt>
            <dd className={`font-mono ${paper.dailyPnl >= 0 ? "text-up" : "text-down"}`}>{usd(paper.dailyPnl)}</dd>
          </div>
        </dl>
        <p className="mt-3 text-sm text-muted">{liveReadyHint(school)}</p>
        <p className="mt-2 text-xs text-subtle">
          Always on 4:00–16:00 ET. Four slots a day. Autopilot sizes liquid ETFs. Live stays locked — live has to be
          cleaner than paper.
        </p>
        <Button type="button" size="sm" variant="ghost" className="mt-3" onClick={onReset}>
          Reset sleeve to {usd(RISK.sleeve)}
        </Button>
      </Card>
      <Card>
        <h2 className="text-sm font-medium">The wavelength</h2>
        {wave ? (
          <>
            <p className="mt-2 text-sm">{spy?.symbol} · {wave.phase.replaceAll("_", " ")} · {wave.leg}-leg · next test {wave.nextTest}</p>
            <p className="mt-2 text-sm text-muted">{wave.note}</p>
            <dl className="mt-3 grid grid-cols-4 gap-2 text-xs">
              <div>
                <dt className="text-muted">Day</dt>
                <dd className="font-mono">{Math.round(wave.locDay * 100)}%</dd>
              </div>
              <div>
                <dt className="text-muted">Week</dt>
                <dd className="font-mono">{Math.round(wave.locWeek * 100)}%</dd>
              </div>
              <div>
                <dt className="text-muted">Month</dt>
                <dd className="font-mono">{Math.round(wave.locMonth * 100)}%</dd>
              </div>
              <div>
                <dt className="text-muted">Year</dt>
                <dd className="font-mono">{Math.round(wave.locYear * 100)}%</dd>
              </div>
            </dl>
            <p className="mt-2 font-mono text-xs text-subtle">
              W {wave.weekLo}–{wave.weekHi} · M {wave.monthLo}–{wave.monthHi} · Y {wave.yearLo}–{wave.yearHi}
            </p>
          </>
        ) : (
          <p className="mt-3 text-sm text-muted">Scan writes the SPY wave — day / week / month / year tests.</p>
        )}
        <div className="mt-3 flex flex-wrap gap-1">
          {slots.map((slot) => {
            const row = school.slots[`${ymd}:${slot}`];
            const active = session.paperSlot === slot;
            return (
              <span
                key={slot}
                className={`rounded-md px-2 py-1 font-mono text-xs ${active ? "bg-accent text-accent-fg" : "bg-surface-2 text-muted"}`}
              >
                {slot}
                {row ? ` ${row.probes}p` : ""}
              </span>
            );
          })}
        </div>
        <p className="mt-2 font-mono text-xs text-subtle">
          {ready} liquid ETFs armed this slot · {graded} graded · {(rate * 100).toFixed(0)}% mistakes · {school.waitCount} sits
        </p>
      </Card>
      <Card>
        <h2 className="mb-3 text-sm font-medium">Open paper</h2>
        {paper.positions.length === 0 ? (
          <p className="text-sm text-muted">
            Flat this slot. School is still on — waiting for a test of the low with MACD recross is a trade.
          </p>
        ) : (
          <ul className="space-y-2">
            {paper.positions.map((p) => {
              const last = quotes[p.symbol]?.last ?? p.avg;
              const u = (last - p.avg) * p.shares;
              return (
                <li key={p.symbol} className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-surface-2 px-3 py-2">
                  <div>
                    <p className="font-mono text-sm">{p.symbol}</p>
                    <p className="font-mono text-xs text-muted">
                      {p.shares} @ {usd(p.avg)} · last {usd(last)} · stop {usd(p.stop)}
                    </p>
                    {p.context ? (
                      <p className="font-mono text-xs text-subtle">
                        in {p.context.phase.replaceAll("_", " ")} · week {Math.round(p.context.locWeek * 100)}% · MACD {p.context.macdHist}
                      </p>
                    ) : null}
                  </div>
                  <div className="flex items-center gap-2">
                    <span className={`font-mono text-sm ${u >= 0 ? "text-up" : "text-down"}`}>{usd(u)}</span>
                    <Button type="button" size="sm" variant="ghost" onClick={() => onFlatten(p.symbol, last, "Manual flatten")}>
                      Flatten
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Card>
      <Card>
        <h2 className="mb-3 text-sm font-medium">Lessons</h2>
        {school.lessons.length === 0 ? (
          <p className="text-sm text-muted">No lessons yet. Paper until the wavelength is automatic.</p>
        ) : (
          <ul className="space-y-2">
            {school.lessons.slice(0, 10).map((l) => (
              <li key={l.id} className="text-sm">
                <span
                  className={`font-mono text-xs ${
                    l.kind === "mistake" ? "text-down" : l.kind === "correct" ? "text-up" : "text-warn"
                  }`}
                >
                  {l.kind} · {l.tag}
                </span>
                <p className="text-muted">{l.text}</p>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <Card>
        <h2 className="text-sm font-medium">20-day lab</h2>
        {replay ? (
          <>
            <p className={`mt-2 font-mono text-3xl tabular-nums ${labTone}`}>{usd(replay.pnl)}</p>
            <p className="mt-1 text-sm text-muted">
              {replay.trades} trades · {replay.wins} wins · max DD {usd(replay.maxDd)} · {replay.symbols.join(" ")}
            </p>
            <p className="mt-2 text-xs text-subtle">
              Honest replay of SPY / QQQ / IWM / DIA / SMH with the same MACD + MA gates. Not painted green.
            </p>
            <ul className="mt-3 space-y-1 font-mono text-xs text-muted">
              {replay.lines.slice(0, 8).map((l, i) => (
                <li key={`${l.symbol}-${i}`} className={l.pnl >= 0 ? "text-up" : "text-down"}>
                  {l.symbol} {usd(l.entry)}→{usd(l.exit)} {usd(l.pnl)} {l.why}
                </li>
              ))}
            </ul>
          </>
        ) : (
          <p className="mt-3 text-sm text-muted">Run a scan to write the 20-day lab. No P&L is invented while it is empty.</p>
        )}
      </Card>
      <Card>
        <h2 className="mb-3 text-sm font-medium">Fills</h2>
        {paper.fills.length === 0 ? (
          <p className="text-sm text-muted">No paper fills this sleeve yet. School pulses every 40s in session.</p>
        ) : (
          <ul className="space-y-1 font-mono text-xs text-muted">
            {paper.fills.slice(0, 16).map((f, i) => (
              <li key={`${f.id}-${i}`}>
                {f.side.toUpperCase()} {f.symbol} {f.shares} @ {usd(f.price)}
                {f.pnl != null ? ` · ${usd(f.pnl)}` : ""} · {compactTime(f.at)}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

function QuantumTab() {
  const paper = useDesk((s) => s.paper);
  const replay = useDesk((s) => s.replay);
  const mc = useMemo(() => {
    const lines = replay?.lines ?? [];
    const pnls = lines.map((l) => l.pnl);
    const exp = pnls.length ? pnls.reduce((a, b) => a + b, 0) / pnls.length : 0;
    const mean = exp;
    const variance =
      pnls.length > 1 ? pnls.reduce((s, p) => s + (p - mean) * (p - mean), 0) / (pnls.length - 1) : 2;
    const sigma = Math.sqrt(Math.max(variance, 0.25));
    return monteCarlo({ start: paper.equity, expectancy: exp, sigma, trades: 40, paths: 400, ruinLevel: paper.equity * 0.6 });
  }, [paper.equity, replay]);

  const w = 640;
  const h = 220;
  const pad = 16;
  const xs = mc.series;
  const all = xs.flatMap((p) => [p.p05, p.p50, p.p95]);
  const minY = Math.min(...all, 0);
  const maxY = Math.max(...all, paper.equity);
  const x = (i: number) => pad + (i / Math.max(1, (xs.at(-1)?.i ?? 1))) * (w - pad * 2);
  const y = (v: number) => h - pad - ((v - minY) / Math.max(1e-6, maxY - minY)) * (h - pad * 2);
  const line = (key: "p05" | "p50" | "p95") => xs.map((p) => `${x(p.i)},${y(p[key])}`).join(" ");
  const fan = `${xs.map((p) => `${x(p.i)},${y(p.p95)}`).join(" ")} ${[...xs].reverse().map((p) => `${x(p.i)},${y(p.p05)}`).join(" ")}`;

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
      <Card>
        <h2 className="text-sm font-medium">Quantum Lab</h2>
        <p className="mt-1 text-sm text-muted">
          Classical Monte Carlo of the paper sleeve. Not a quantum computer. No broker authority. Does not claim quantum
          advantage.
        </p>
        <div className="mt-4 overflow-x-auto">
          <svg viewBox={`0 0 ${w} ${h}`} className="h-56 w-full text-muted" role="img" aria-label="Monte Carlo fan chart">
            <polygon points={fan} className="fill-accent/15" />
            <polyline points={line("p95")} fill="none" className="stroke-subtle" strokeWidth="1" />
            <polyline points={line("p50")} fill="none" className="stroke-fg" strokeWidth="1.5" />
            <polyline points={line("p05")} fill="none" className="stroke-subtle" strokeWidth="1" />
          </svg>
        </div>
        <p className="text-xs text-subtle">p05 / median / p95 · 400 paths · 40 trades · ruin at 60% of sleeve</p>
      </Card>
      <Card>
        <dl className="grid grid-cols-2 gap-3 text-sm">
          <div>
            <dt className="text-muted">Ruin</dt>
            <dd className="font-mono text-lg">{(mc.pRuin * 100).toFixed(1)}%</dd>
          </div>
          <div>
            <dt className="text-muted">Median</dt>
            <dd className="font-mono text-lg">{usd(mc.medianFinal)}</dd>
          </div>
          <div>
            <dt className="text-muted">5th</dt>
            <dd className="font-mono text-lg">{usd(mc.p05Final)}</dd>
          </div>
          <div>
            <dt className="text-muted">95th</dt>
            <dd className="font-mono text-lg">{usd(mc.p95Final)}</dd>
          </div>
        </dl>
        <p className="mt-4 text-xs text-subtle">{mc.note}</p>
        {!replay?.trades ? (
          <p className="mt-3 text-sm text-muted">Lab has no trades yet — run a scan. Empty paths are not a win.</p>
        ) : null}
      </Card>
    </div>
  );
}

function OpsTab({
  journal,
  health,
}: {
  journal: { id: string; at: string; kind: string; text: string }[];
  health: SourceHealth | null;
}) {
  const snap = BROKER_SNAPSHOT;
  const [sources, setSources] = useState<SourceRow[]>([]);
  useEffect(() => {
    void pullSources().then(setSources, () => setSources([]));
  }, []);
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card>
        <h2 className="text-sm font-medium">Data order</h2>
        <p className="mt-2 text-xs text-muted">Free sources with no sign-up come first. A keyed source is tried only after they fail and only if its key is set.</p>
        <ol className="mt-3 space-y-2 text-xs">
          {sources.map((s) => (
            <li key={s.id}>
              <span className={`font-mono ${s.ready ? "text-up" : "text-subtle"}`}>{s.tier}</span> {s.name}
              <span className="text-muted">
                {" "}
                {s.capabilities.join(", ")}
                {s.ready ? "" : `, off until ${s.envKey} is set`}
              </span>
              {s.note ? <p className="text-muted">{s.note}</p> : null}
              {s.attribution ? (
                <a className="text-muted underline underline-offset-4" href={s.attribution.url} target="_blank" rel="noreferrer">
                  {s.attribution.text}
                </a>
              ) : null}
            </li>
          ))}
        </ol>
        {health?.keyed?.length ? <p className="mt-2 text-xs text-warn">Fallbacks used on the last pull: {health.keyed.join(", ")}</p> : null}
      </Card>
      <Card>
        <h2 className="text-sm font-medium">Paper to autonomous: locked</h2>
        <ol className="mt-3 list-decimal space-y-2 pl-4 text-sm text-muted">
          <li>Ten paper fills in a row scored 7 or better, kept in a ledger on the server. That ledger is not built yet.</li>
          <li>Frederick authorizes autonomy in chat, in writing.</li>
          <li>Frederick turns off trade approval in the Robinhood app.</li>
        </ol>
        <p className="mt-3 text-xs text-warn">
          These steps alone do not unlock live trading. The engine still demands approval ON and a signed approval for every order, and no live broker is connected. See docs/PAPER-TO-AUTONOMOUS.md.
        </p>
      </Card>
      <Card>
        <h2 className="text-sm font-medium">Research Law</h2>
        <ul className="mt-3 space-y-2 text-sm text-muted">
          <li>No live send from this desk. HUMAN_CONFIRM in chat before any Robinhood order. Live has to be cleaner than paper — paper school is where the mistakes live.</li>
          <li>Paper school is always on 4:00–16:00 ET: pre-open, open drive, midday, afternoon. Autopilot re-probes each slot. Sitting on hands is a graded wait, not a skipped day.</li>
          <li>The tape always tests the high and the low — day, week, month, year. Buy the test of the low on an up-leg. Do not chase a stretched week high.</li>
          <li>Long-only learning sleeve {usd(RISK.sleeve)}. Max {usd(RISK.maxNotional)} notional, {usd(RISK.maxRiskDollars)} risk, {usd(RISK.maxDailyLoss)} daily-loss, 3 names.</li>
          <li>Autopilot sizes liquid ETFs only. IBIT is the only crypto name it may size. MSTR/COIN/miners stay manual and need a confirmed IBIT MACD recross plus score ≥ 55, bull MAs, last $8–$150.</li>
          <li>BTC-USD is context only. $200k is not a fill reason. Paper the spot ETF when the tape agrees, not the thesis.</li>
          <li>Listed tape is Nasdaq stocks + ETFs (~12k). Confluence scan is the 290-name book plus ~120 liquid movers — not 12,000 daily charts. Crypto pulse every 30s.</li>
          <li>Barchart Premier is not connected. Do not hand over a password. Board watchlist names are already on the tape.</li>
          <li>CPI day: LIVE locked until 10:30 ET. FOMC next week is an event circuit.</li>
        </ul>
      </Card>
      <Card>
        <h2 className="text-sm font-medium">Source health</h2>
        <ul className="mt-3 space-y-1 font-mono text-sm">
          <li className={health?.yahoo ? "text-up" : "text-down"}>Yahoo {health?.yahoo ? "up" : "down"}</li>
          <li className={health?.cnbc ? "text-up" : "text-down"}>CNBC {health?.cnbc ? "up" : "down"}</li>
          <li className={health?.nasdaq ? "text-up" : "text-down"}>Nasdaq listed {health?.nasdaq ? "up" : "down"}</li>
          <li className="text-warn">Barchart blocked</li>
        </ul>
        <h3 className="mt-4 text-sm font-medium">Individual (read-only)</h3>
        <p className="mt-1 font-mono text-sm">{usd(snap.individual.accountValue)} · cash {usd(snap.individual.cash)}</p>
        <ul className="mt-2 space-y-1 font-mono text-xs text-muted">
          {snap.individual.positions.map((p) => (
            <li key={p.symbol}>
              {p.symbol} {p.qty.toFixed(4)} @ {usd(p.avg)}
            </li>
          ))}
        </ul>
      </Card>
      <Card className="lg:col-span-2">
        <h2 className="mb-3 text-sm font-medium">Journal</h2>
        {journal.length === 0 ? (
          <p className="text-sm text-muted">Quiet.</p>
        ) : (
          <ul className="space-y-1 text-xs text-muted">
            {journal.slice(0, 24).map((j) => (
              <li key={j.id} className="font-mono">
                {compactTime(j.at)} · {j.text}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
