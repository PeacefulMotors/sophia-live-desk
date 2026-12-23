import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { cpiStatus, loadCalendar } from "@/lib/market/calendar.server";
import { INDEX_SYMBOLS } from "@/lib/market/symbols";
import { bcConfluence } from "./confluence";
import { decide } from "./decide";
import { mergeReplay, replaySymbol } from "./replay";
import { FIVE_MIN, SCAN_CORE, CRYPTO_NAMES, CRYPTO_PARENT, CRYPTO_SPOT, LIQUID_ETFS } from "./universe";
import { RISK, WATCHLIST, type CalendarEvent, type DecisionTicket, type ParentTape, type ReplayBook, type RuntimeMode } from "./types";

const ScanInput = z.object({
  symbols: z.array(z.string()).optional(),
  equity: z.number().optional(),
  cash: z.number().optional(),
  openCount: z.number().optional(),
  dailyPnl: z.number().optional(),
  mode: z.enum(["PAPER", "LIVE_READ_ONLY", "PAUSED"]).optional(),
  full: z.boolean().optional(),
});

async function mapPool<T, R>(items: T[], size: number, fn: (item: T) => Promise<R>): Promise<PromiseSettledResult<R>[]> {
  const out: PromiseSettledResult<R>[] = [];
  for (let i = 0; i < items.length; i += size) {
    const chunk = items.slice(i, i + size);
    const settled = await Promise.allSettled(chunk.map(fn));
    out.push(...settled);
  }
  return out;
}

function uniq(list: string[]) {
  return [...new Set(list.map((s) => s.toUpperCase()))];
}

export const runScan = createServerFn({ method: "POST" })
  .validator((input: unknown) => ScanInput.parse(input ?? {}))
  .handler(async ({ data }) => {
    const { fetchDailyBars } = await import("@/lib/market/chain.server");
    const { fetchFiveMinBars } = await import("@/lib/market/yahoo.server");
    const { fetchFusedQuotes } = await import("@/lib/market/tape.server");
    const { fetchListedTape, pickMarketScan } = await import("@/lib/market/screener.server");
    const requested = (data.symbols?.length ? data.symbols : [...WATCHLIST]).map((s) => s.toUpperCase());
    const listed = await fetchListedTape().catch(() => ({
      rows: [],
      quotes: [] as Awaited<ReturnType<typeof fetchListedTape>>["quotes"],
      count: 0,
    }));
    const marketPicks = pickMarketScan(listed.rows, 120);
    const bookScan = requested.filter((s) => SCAN_CORE.has(s) || INDEX_SYMBOLS.includes(s));
    const symbols = data.full
      ? uniq([...requested, ...marketPicks, ...CRYPTO_NAMES, ...CRYPTO_SPOT])
      : uniq([...bookScan, ...marketPicks, ...CRYPTO_NAMES, ...CRYPTO_SPOT]);
    const mode = (data.mode ?? "PAPER") as RuntimeMode;
    const equity = data.equity ?? RISK.sleeve;
    const cash = data.cash ?? RISK.sleeve;
    const openCount = data.openCount ?? 0;
    const dailyPnl = data.dailyPnl ?? 0;

    const fused = await fetchFusedQuotes(uniq([...requested, ...INDEX_SYMBOLS, ...CRYPTO_NAMES, ...CRYPTO_SPOT]));
    const lastBy = Object.fromEntries([...listed.quotes, ...fused.quotes].map((q) => [q.symbol, q.last]));

    let parent: ParentTape | null = null;
    try {
      const [ibitBars, ibitFive] = await Promise.all([fetchDailyBars(CRYPTO_PARENT), fetchFiveMinBars(CRYPTO_PARENT)]);
      const ibitC = bcConfluence(ibitBars, CRYPTO_PARENT, ibitFive, lastBy[CRYPTO_PARENT]);
      if (ibitC) {
        parent = {
          symbol: CRYPTO_PARENT,
          last: ibitC.last,
          macdHist: ibitC.ind.macd.hist,
          macdSlope: ibitC.ind.macd.slope,
          fastVsSlow: ibitC.mas.fastVsSlow,
        };
      }
    } catch {
      parent = null;
    }

    const cryptoSet = new Set<string>([...CRYPTO_NAMES, ...CRYPTO_SPOT]);
    const settled = await mapPool(symbols, 12, async (symbol) => {
      const wantFive = FIVE_MIN.has(symbol) || cryptoSet.has(symbol) || LIQUID_ETFS.has(symbol);
      const [bars, five] = await Promise.all([
        fetchDailyBars(symbol),
        wantFive ? fetchFiveMinBars(symbol) : Promise.resolve([]),
      ]);
      const confluence = bcConfluence(bars, symbol, five, lastBy[symbol]);
      if (!confluence) throw new Error("Not enough bars");
      return decide(confluence, equity, cash, openCount, dailyPnl, mode, cryptoSet.has(symbol) ? parent : null);
    });

    const tickets: DecisionTicket[] = [];
    const errors: { symbol: string; error: string }[] = [];
    settled.forEach((s, i) => {
      const symbol = symbols[i] ?? "?";
      if (s.status === "fulfilled") tickets.push(s.value);
      else errors.push({ symbol, error: s.reason instanceof Error ? s.reason.message : "failed" });
    });

    tickets.sort((a, b) => {
      const rank = (d: DecisionTicket["decision"]) => (d === "WATCH" ? 2 : d === "TRADE_ELIGIBLE" ? 3 : 0);
      const dr = rank(b.decision) - rank(a.decision);
      if (dr) return dr;
      const probe = Number(b.paperProbeAllowed) - Number(a.paperProbeAllowed);
      if (probe) return probe;
      return b.confluence.score - a.confluence.score;
    });

    const replaySyms = ["SPY", "QQQ", "IWM", "DIA", "SMH"];
    const replayParts = await mapPool(replaySyms, 5, async (symbol) => {
      const bars = await fetchDailyBars(symbol);
      return replaySymbol(symbol, bars.slice(-80));
    });
    const books: ReplayBook[] = [];
    for (const s of replayParts) if (s.status === "fulfilled") books.push(s.value);
    const replay = books.length ? mergeReplay(books) : null;

    const calendar: CalendarEvent[] = await loadCalendar();
    const cpi = cpiStatus();

    const quoteMap = new Map<string, (typeof fused.quotes)[number]>();
    for (const q of listed.quotes) quoteMap.set(q.symbol, q);
    for (const q of fused.quotes) {
      const prev = quoteMap.get(q.symbol);
      quoteMap.set(q.symbol, {
        ...q,
        volume: q.volume ?? prev?.volume,
        name: q.name ?? prev?.name,
        sector: q.sector ?? prev?.sector,
        listed: true,
      });
    }

    return {
      ok: true as const,
      at: new Date().toISOString(),
      tickets,
      quotes: [...quoteMap.values()],
      health: { ...fused.health, nasdaq: fused.health.nasdaq || listed.count > 0 },
      errors,
      replay,
      calendar,
      cpi,
      marketCount: listed.count,
      marketScan: marketPicks.length,
      parent,
    };
  });

const CryptoScanInput = z.object({
  equity: z.number().optional(),
  cash: z.number().optional(),
  openCount: z.number().optional(),
  dailyPnl: z.number().optional(),
  mode: z.enum(["PAPER", "LIVE_READ_ONLY", "PAUSED"]).optional(),
});

export const runCryptoScan = createServerFn({ method: "POST" })
  .validator((input: unknown) => CryptoScanInput.parse(input ?? {}))
  .handler(async ({ data }) => {
    const { fetchDailyBars } = await import("@/lib/market/chain.server");
    const { fetchFiveMinBars } = await import("@/lib/market/yahoo.server");
    const { fetchFusedQuotes } = await import("@/lib/market/tape.server");
    const symbols = uniq([...CRYPTO_NAMES, ...CRYPTO_SPOT]);
    const mode = (data.mode ?? "PAPER") as RuntimeMode;
    const equity = data.equity ?? RISK.sleeve;
    const cash = data.cash ?? RISK.sleeve;
    const openCount = data.openCount ?? 0;
    const dailyPnl = data.dailyPnl ?? 0;

    const quotes = await fetchFusedQuotes(symbols).then((r) => r.quotes.filter((q) => q.last > 0), () => []);
    const lastBy = Object.fromEntries(quotes.map((q) => [q.symbol, q.last]));

    let parent: ParentTape | null = null;
    try {
      const [ibitBars, ibitFive] = await Promise.all([fetchDailyBars(CRYPTO_PARENT), fetchFiveMinBars(CRYPTO_PARENT)]);
      const ibitC = bcConfluence(ibitBars, CRYPTO_PARENT, ibitFive, lastBy[CRYPTO_PARENT]);
      if (ibitC) {
        parent = {
          symbol: CRYPTO_PARENT,
          last: ibitC.last,
          macdHist: ibitC.ind.macd.hist,
          macdSlope: ibitC.ind.macd.slope,
          fastVsSlow: ibitC.mas.fastVsSlow,
        };
      }
    } catch {
      parent = null;
    }

    const settled = await mapPool(symbols, 6, async (symbol) => {
      const [bars, five] = await Promise.all([fetchDailyBars(symbol), fetchFiveMinBars(symbol)]);
      const confluence = bcConfluence(bars, symbol, five, lastBy[symbol]);
      if (!confluence) throw new Error("Not enough bars");
      return decide(confluence, equity, cash, openCount, dailyPnl, mode, parent);
    });

    const tickets: DecisionTicket[] = [];
    const errors: { symbol: string; error: string }[] = [];
    settled.forEach((s, i) => {
      const symbol = symbols[i] ?? "?";
      if (s.status === "fulfilled") tickets.push(s.value);
      else errors.push({ symbol, error: s.reason instanceof Error ? s.reason.message : "failed" });
    });
    tickets.sort((a, b) => Number(b.paperProbeAllowed) - Number(a.paperProbeAllowed) || b.confluence.score - a.confluence.score);

    return {
      ok: true as const,
      at: new Date().toISOString(),
      tickets,
      quotes,
      parent,
      errors,
    };
  });

const ReviewInput = z.object({
  symbol: z.string(),
  score: z.number(),
  regime: z.string(),
  reasons: z.array(z.string()),
  gaps: z.array(z.string()),
});

export const adversarialReview = createServerFn({ method: "POST" })
  .validator((input: unknown) => ReviewInput.parse(input))
  .handler(async ({ data }) => {
    const apiKey = process.env.XAI_API_KEY;
    if (!apiKey) return { ok: false as const, error: "AI is not available" };

    const res = await fetch("https://api.x.ai/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: "grok-4.5",
        max_tokens: 420,
        messages: [
          {
            role: "system",
            content:
              "You are SOPHIA's adversarial research pass. Your job is to try to kill the trade. Be concrete. No hype. No order. Not advice. 5 short bullets max.",
          },
          {
            role: "user",
            content: `Challenge this packet.\nSymbol ${data.symbol}\nScore ${data.score}\nRegime ${data.regime}\nReasons: ${data.reasons.join("; ")}\nGaps: ${data.gaps.join("; ")}\nToday is Friday 11 Sep 2026 with CPI at 8:30 ET and FOMC next week. Sleeve is $300, long-only, max $50 notional, $2 risk. Options ideas are research-only.`,
          },
        ],
      }),
    });
    if (!res.ok) return { ok: false as const, error: `xAI ${res.status}` };
    const body = (await res.json()) as { choices?: { message?: { content?: string } }[] };
    return { ok: true as const, text: body.choices?.[0]?.message?.content ?? "" };
  });

const QuotesInput = z.object({
  symbols: z.array(z.string()).optional(),
});

export const pullQuotes = createServerFn({ method: "POST" })
  .validator((input: unknown) => QuotesInput.parse(input ?? {}))
  .handler(async ({ data }) => {
    const { fetchFusedQuotes } = await import("@/lib/market/tape.server");
    const { fetchListedTape } = await import("@/lib/market/screener.server");
    const extra = (data.symbols ?? []).map((s) => s.toUpperCase());
    const listed = await fetchListedTape().catch(() => ({
      quotes: [] as Awaited<ReturnType<typeof fetchListedTape>>["quotes"],
      count: 0,
      rows: [],
    }));
    const fused = await fetchFusedQuotes(uniq([...WATCHLIST, ...extra, ...INDEX_SYMBOLS, ...CRYPTO_SPOT]));
    const quoteMap = new Map<string, (typeof fused.quotes)[number]>();
    for (const q of listed.quotes) quoteMap.set(q.symbol, q);
    for (const q of fused.quotes) {
      const prev = quoteMap.get(q.symbol);
      quoteMap.set(q.symbol, {
        ...q,
        volume: q.volume ?? prev?.volume,
        name: q.name ?? prev?.name,
        sector: q.sector ?? prev?.sector,
        listed: true,
      });
    }
    const calendar = await loadCalendar();
    return {
      ok: true as const,
      at: new Date().toISOString(),
      quotes: [...quoteMap.values()],
      health: { ...fused.health, nasdaq: fused.health.nasdaq || listed.count > 0 },
      calendar,
      cpi: cpiStatus(),
      marketCount: listed.count,
    };
  });

const LookupInput = z.object({
  symbol: z.string().min(1).max(8),
});

export const lookupSymbol = createServerFn({ method: "POST" })
  .validator((input: unknown) => LookupInput.parse(input))
  .handler(async ({ data }) => {
    const symbol = data.symbol.toUpperCase().replace(/[^A-Z.-]/g, "");
    if (!symbol) return { ok: false as const, error: "Bad symbol" };
    const { fetchFusedQuotes } = await import("@/lib/market/tape.server");
    const fused = await fetchFusedQuotes([symbol]);
    const quote = fused.quotes[0];
    if (!quote || quote.last <= 0) return { ok: false as const, error: `No public tape for ${symbol}` };
    return { ok: true as const, quote, health: fused.health };
  });

const DeskSymbol = z.object({ symbol: z.string().trim().toUpperCase().regex(/^[A-Z][A-Z0-9.-]{0,9}$/, "That does not look like a ticker symbol.") });

/** TALOS v3 read: six lenses, wicks, candles, nine strategies, location flags, 7 gates, options. Read only. */
export const pullTalosDesk = createServerFn({ method: "POST" })
  .validator((input: unknown) => DeskSymbol.parse(input))
  .handler(async ({ data }) => {
    const { loadTalosDesk } = await import("./talos/load.server");
    return loadTalosDesk(data.symbol);
  });

/** 1 minute bars for the chart and volume profile, plus two years of daily bars for the backtest. */
export const pullIntraday = createServerFn({ method: "POST" })
  .validator((input: unknown) => DeskSymbol.parse(input))
  .handler(async ({ data }) => {
    const [{ fetchMinuteBars }, { fetchYahooBars }, { packBars }] = await Promise.all([
      import("@/lib/market/intraday.server"),
      import("@/lib/market/yahoo.server"),
      import("./intraday"),
    ]);
    const [minute, daily] = await Promise.all([fetchMinuteBars(data.symbol), fetchYahooBars(data.symbol, "2y").catch(() => [])]);
    return { minute: packBars(minute.bars), daily: packBars(daily), status: minute.status, note: minute.note };
  });

export const pullSources = createServerFn({ method: "GET" }).handler(async () => {
  const { sourceRegistry } = await import("./data-sources");
  return sourceRegistry();
});
