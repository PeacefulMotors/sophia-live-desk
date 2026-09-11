import { create } from "zustand";
import { persist } from "zustand/middleware";
import { applyBuy, closePosition, emptyPaper, markToMarket, newSellFills, reviewStops, type PaperState } from "./paper";
import { alreadyWaited, applyLesson, emptySchool, entryContext, gradeFill, recordProbe } from "./school";
import { SNAPSHOT_QUOTES } from "./snapshot";
import { nyDate, paperSlot } from "./session";
import type {
  CalendarEvent,
  DecisionTicket,
  DeskTab,
  JournalLine,
  LiveQuote,
  ReplayBook,
  RuntimeMode,
  SchoolState,
  SourceHealth,
} from "./types";

type DeskState = {
  mode: RuntimeMode;
  tab: DeskTab;
  paper: PaperState;
  tickets: DecisionTicket[];
  quotes: Record<string, LiveQuote>;
  extraSymbols: string[];
  autoDecide: boolean;
  autoPaper: boolean;
  lastScanAt: string | null;
  quotesAt: string | null;
  health: SourceHealth | null;
  probed: Record<string, string>;
  journal: JournalLine[];
  replay: ReplayBook | null;
  calendar: CalendarEvent[];
  cpiLabel: string;
  marketCount: number;
  school: SchoolState;
  setMode: (mode: RuntimeMode) => void;
  setTab: (tab: DeskTab) => void;
  setTickets: (tickets: DecisionTicket[], at: string) => void;
  mergeTickets: (tickets: DecisionTicket[], at: string) => void;
  setQuotes: (quotes: LiveQuote[], at: string, health?: SourceHealth, marketCount?: number) => void;
  setReplay: (replay: ReplayBook | null) => void;
  setCalendar: (events: CalendarEvent[], cpiLabel?: string) => void;
  setAutoDecide: (on: boolean) => void;
  setAutoPaper: (on: boolean) => void;
  addSymbol: (symbol: string) => void;
  probe: (ticket: DecisionTicket, note?: string) => boolean;
  flatten: (symbol: string, last: number, why: string) => void;
  mark: (lastBySymbol: Record<string, number>) => void;
  resetPaper: () => void;
  noteWait: (text: string) => void;
};

const TABS: DeskTab[] = ["desk", "scan", "paper", "quantum", "ops"];

function line(kind: JournalLine["kind"], text: string): JournalLine {
  return {
    id: `J-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    at: new Date().toISOString(),
    kind,
    text,
  };
}

function gradeSells(school: SchoolState, sells: ReturnType<typeof newSellFills>, journal: JournalLine[]) {
  let nextSchool = school;
  const extra: JournalLine[] = [];
  const slot = paperSlot();
  const ymd = nyDate();
  for (const fill of sells) {
    const lesson = gradeFill(fill);
    nextSchool = applyLesson(nextSchool, lesson, ymd, slot);
    extra.push(line("lesson", lesson.text));
  }
  return { school: nextSchool, journal: [...extra, ...journal].slice(0, 160) };
}

export const useDesk = create<DeskState>()(
  persist(
    (set, get) => ({
      mode: "PAPER",
      tab: "paper",
      paper: emptyPaper(),
      tickets: [],
      quotes: SNAPSHOT_QUOTES,
      extraSymbols: [],
      autoDecide: true,
      autoPaper: true,
      lastScanAt: null,
      quotesAt: null,
      health: null,
      probed: {},
      journal: [
        line(
          "lesson",
          "Paper school is always on. Four slots a day (pre-open, open, midday, afternoon). Live stays locked.",
        ),
      ],
      replay: null,
      calendar: [],
      cpiLabel: "",
      marketCount: 0,
      school: emptySchool(),
      setMode: (mode) =>
        set((s) => ({
          mode,
          journal: [line("mode", `Mode → ${mode}`), ...s.journal].slice(0, 160),
        })),
      setTab: (tab) => set({ tab }),
      setTickets: (tickets, at) =>
        set((s) => ({
          tickets,
          lastScanAt: at,
          journal: [line("ticket", `Scan wrote ${tickets.length} tickets`), ...s.journal].slice(0, 160),
        })),
      mergeTickets: (tickets, at) =>
        set((s) => {
          const map = new Map(s.tickets.map((t) => [t.symbol, t]));
          for (const t of tickets) map.set(t.symbol, t);
          const next = [...map.values()].sort((a, b) => {
            const rank = (d: DecisionTicket["decision"]) => (d === "WATCH" ? 2 : d === "TRADE_ELIGIBLE" ? 3 : 0);
            const dr = rank(b.decision) - rank(a.decision);
            if (dr) return dr;
            const probe = Number(b.paperProbeAllowed) - Number(a.paperProbeAllowed);
            if (probe) return probe;
            return b.confluence.score - a.confluence.score;
          });
          return { tickets: next, lastScanAt: at };
        }),
      setQuotes: (quotes, at, health, marketCount) => {
        const prev = get().quotes;
        const incoming = Object.fromEntries(quotes.map((q) => [q.symbol, q]));
        const map = quotes.length >= 400 ? incoming : { ...prev, ...incoming };
        const lastBySymbol = Object.fromEntries(quotes.filter((q) => q.last > 0).map((q) => [q.symbol, q.last]));
        const s = get();
        const nextPaper = reviewStops(markToMarket(s.paper, lastBySymbol), lastBySymbol);
        const sells = newSellFills(s.paper.fills, nextPaper.fills);
        const graded = sells.length ? gradeSells(s.school, sells, s.journal) : null;
        set({
          quotes: map,
          quotesAt: at,
          health: health ?? s.health,
          marketCount: marketCount ?? s.marketCount,
          paper: nextPaper,
          school: graded?.school ?? s.school,
          journal: graded?.journal ?? s.journal,
        });
      },
      setReplay: (replay) => set({ replay }),
      setCalendar: (events, cpiLabel) => set({ calendar: events, cpiLabel: cpiLabel ?? "" }),
      setAutoDecide: (on) =>
        set((s) => ({
          autoDecide: on,
          journal: [line("auto", `Auto-decide ${on ? "on" : "off"}`), ...s.journal].slice(0, 160),
        })),
      setAutoPaper: (on) =>
        set((s) => ({
          autoPaper: on,
          journal: [line("auto", `Paper school ${on ? "armed" : "disarmed"}`), ...s.journal].slice(0, 160),
        })),
      addSymbol: (symbol) =>
        set((s) => {
          const sym = symbol.toUpperCase();
          if (s.extraSymbols.includes(sym)) return s;
          return { extraSymbols: [...s.extraSymbols, sym] };
        }),
      probe: (ticket, note) => {
        const s = get();
        if (s.mode !== "PAPER" || !ticket.paperProbeAllowed || ticket.size.blocked) return false;
        const slot = paperSlot();
        if (slot === "closed") return false;
        const key = `${nyDate()}:${slot}`;
        if (s.probed[ticket.symbol] === key) return false;
        const live = s.quotes[ticket.symbol]?.last ?? ticket.confluence.last;
        const before = s.paper.fills.length;
        const ctx = entryContext(ticket.confluence);
        const next = applyBuy(s.paper, {
          ticketId: ticket.id,
          symbol: ticket.symbol,
          side: "buy",
          shares: ticket.size.shares,
          price: live,
          notional: ticket.size.notional,
          stop: ticket.size.stop,
          target: ticket.size.target,
          note:
            note ??
            `Paper ${slot} ${ticket.symbol} score ${ticket.confluence.score} MACD ${ticket.confluence.ind.macd.hist} locW ${Math.round(ctx.locWeek * 100)}%`,
          context: ctx,
        });
        if (next.fills.length === before) return false;
        set({
          paper: next,
          probed: { ...s.probed, [ticket.symbol]: key },
          school: recordProbe(s.school, nyDate(), slot),
          journal: [
            line(
              "fill",
              `PAPER BUY ${ticket.symbol} $${ticket.size.notional.toFixed(2)} · ${slot} · week loc ${Math.round(ctx.locWeek * 100)}%`,
            ),
            ...s.journal,
          ].slice(0, 160),
        });
        return true;
      },
      flatten: (symbol, last, why) => {
        const s = get();
        const nextPaper = closePosition(s.paper, symbol, last, why);
        const sells = newSellFills(s.paper.fills, nextPaper.fills);
        const graded = gradeSells(s.school, sells, s.journal);
        set({
          paper: nextPaper,
          school: graded.school,
          journal: [line("exit", `${why}: ${symbol}`), ...graded.journal].slice(0, 160),
        });
      },
      mark: (lastBySymbol) => {
        const s = get();
        const nextPaper = reviewStops(markToMarket(s.paper, lastBySymbol), lastBySymbol);
        const sells = newSellFills(s.paper.fills, nextPaper.fills);
        const graded = sells.length ? gradeSells(s.school, sells, s.journal) : null;
        set({
          paper: nextPaper,
          school: graded?.school ?? s.school,
          journal: graded?.journal ?? s.journal,
        });
      },
      resetPaper: () =>
        set((s) => ({
          paper: emptyPaper(),
          probed: {},
          school: emptySchool(),
          journal: [line("note", "Paper sleeve + school reset to $300"), ...s.journal].slice(0, 160),
        })),
      noteWait: (text) => {
        const s = get();
        const slot = paperSlot();
        const ymd = nyDate();
        if (slot === "closed") return;
        if (alreadyWaited(s.school, ymd, slot)) return;
        const lesson = {
          id: `L-wait-${ymd}-${slot}`,
          at: new Date().toISOString(),
          symbol: "SPY",
          kind: "wait" as const,
          tag: "wait_slot",
          text,
        };
        set({
          school: applyLesson(s.school, lesson, ymd, slot),
          journal: [line("lesson", text), ...s.journal].slice(0, 160),
        });
      },
    }),
    {
      name: "sophia-live-desk",
      version: 8,
      partialize: (s) => ({
        mode: s.mode,
        tab: s.tab,
        paper: s.paper,
        journal: s.journal,
        extraSymbols: s.extraSymbols,
        autoDecide: s.autoDecide,
        autoPaper: s.autoPaper,
        probed: s.probed,
        replay: s.replay,
        school: s.school,
      }),
      migrate: (p) => {
        const s = (p ?? {}) as Record<string, unknown>;
        const mode: RuntimeMode = s.mode === "PAUSED" ? "PAUSED" : "PAPER";
        const tab: DeskTab = "paper";
        const paper =
          s.paper && typeof (s.paper as PaperState).cash === "number" ? (s.paper as PaperState) : emptyPaper();
        return {
          mode,
          tab,
          extraSymbols: Array.isArray(s.extraSymbols) ? (s.extraSymbols as string[]) : [],
          autoDecide: s.autoDecide !== false,
          autoPaper: true,
          probed: {} as Record<string, string>,
          paper,
          replay: (s.replay as ReplayBook | null) ?? null,
          school: emptySchool(),
          journal: [
            {
              id: "J-v8-school",
              at: new Date().toISOString(),
              kind: "lesson" as const,
              text: "v8: paper school always on. Four slots a day. Buy the test of the low. Do not chase the high. Live stays locked.",
            },
          ],
        };
      },
    },
  ),
);
