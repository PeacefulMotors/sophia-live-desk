import { createFileRoute } from "@tanstack/react-router";
import { loadCalendar } from "@/lib/market/calendar.server";
import { fetchListedTape } from "@/lib/market/screener.server";
import { fetchChain, fetchDailyBars, fetchLiveQuote } from "@/lib/market/feeds.server";
import { fetchNasdaqQuote } from "@/lib/market/nasdaq.server";
import { legacyEnabled } from "@/lib/market/licensed";
import { flowBySymbol, flowLeaders } from "@/lib/market/uw.server";
import { analyze, findTrades, type ScanInput } from "@/lib/sophia/engine/finder";
import { funnel, pool } from "@/lib/sophia/engine/funnel";
import { railsFor, type MarketContext } from "@/lib/sophia/engine/gates";

// GET /api/sophia/find?account=300&risk=0.05&positions=0            -> WHOLE MARKET (all listed stocks + ETFs)
// GET /api/sophia/find?symbols=SPY,QQQ&account=300                   -> just those symbols (max 200)
// Read-only market scan. No orders, no account data.
// Whole market: SOPHIA optionable universe (Alpaca-priced) -> liquidity filter -> top `deep` by liquidity x move
// -> daily bars -> trend filter -> live option chains for the strongest `chains` -> builder + gates.

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
}

export const Route = createFileRoute("/api/sophia/find")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const u = new URL(request.url);
        const t0 = Date.now();
        const raw = (u.searchParams.get("symbols") ?? "ALL").trim().toUpperCase();
        const deep = Math.min(300, Math.max(20, Number(u.searchParams.get("deep") ?? 150) || 150));
        const chainsMax = Math.min(80, Math.max(5, Number(u.searchParams.get("chains") ?? 40) || 40));
        let symbols: string[];
        let universe = { total: 0, liquid: 0, mode: "list" as "list" | "market" };
        const screenerPrice = new Map<string, number>();
        if (raw === "" || raw === "ALL") {
          const tape = await fetchListedTape().catch(() => ({ rows: [], quotes: [], count: 0 }));
          for (const r of tape.rows) screenerPrice.set(r.symbol, r.last);
          const f = funnel(tape.rows, { deep });
          // Unusual Whales flow leaders always get a deep look (no-op without a key).
          symbols = [...new Set([...(await flowLeaders().catch(() => [])), ...f.shortlist])];
          universe = { total: f.total, liquid: f.liquid, mode: "market" };
        } else {
          symbols = raw.split(",").map((s) => s.trim()).filter((s) => /^[A-Z.-]{1,10}$/.test(s)).slice(0, 200);
        }
        const account = Math.min(1e9, Math.max(1, Number(u.searchParams.get("account") ?? 300) || 300));
        const risk = Math.min(0.25, Math.max(0.001, Number(u.searchParams.get("risk") ?? 0.05) || 0.05));
        const positions = Math.max(0, Math.floor(Number(u.searchParams.get("positions") ?? 0) || 0));
        const rails = railsFor(account, risk);

        const spyBars = await fetchDailyBars("SPY").catch(() => []);
        const spySig = spyBars.length ? analyze("SPY", spyBars) : null;
        const spyTrend: MarketContext["spyTrend"] = spySig && !("skip" in spySig) ? (spySig.direction === "bullish" ? "up" : "down") : "flat";
        const cal = await loadCalendar(new Date());
        const kindOf = (n: string) => (/FOMC/i.test(n) ? "FOMC" : /CPI/i.test(n) ? "CPI" : /NFP|jobs/i.test(n) ? "NFP" : "CLAIMS");
        const ctx: MarketContext = {
          spyTrend,
          openPositions: positions,
          cpiVerified: true,
          events: cal.map((e) => ({ kind: kindOf(e.name) as "FOMC" | "CPI" | "NFP" | "CLAIMS", time: e.at })),
        };

        const dataErrors: string[] = [];
        const market = universe.mode === "market";
        // stage 1: daily bars for the shortlist (cheap), trend filter
        const barsBy = await pool(
          symbols,
          16,
          async (s) => {
            try {
              return { s, bars: await fetchDailyBars(s) };
            } catch (e) {
              dataErrors.push(`${s}: ${(e as Error).message}`);
              return undefined;
            }
          },
          18_000,
        );
        const trending = barsBy
          .filter((x): x is { s: string; bars: Awaited<ReturnType<typeof fetchDailyBars>> } => !!x)
          .map((x) => ({ ...x, sig: analyze(x.s, x.bars) }))
          .filter((x) => !("skip" in x.sig))
          .sort((a, b) => Math.abs((b.sig as { strength?: number }).strength ?? 0) - Math.abs((a.sig as { strength?: number }).strength ?? 0))
          .slice(0, chainsMax);
        // stage 2: second price source + live option chain for the strongest trends only
        const inputs = (
          await pool(
            trending,
            8,
            async ({ s, bars }) => {
              const [chain, second] = await Promise.all([
                fetchChain(s),
                legacyEnabled() ? (market ? Promise.resolve(screenerPrice.get(s) ?? null) : fetchNasdaqQuote(s).then((q) => q?.last ?? null).catch(() => null)) : Promise.resolve(null),
              ]);
              const lq = market ? null : await fetchLiveQuote(s).catch(() => null);
              const first = lq?.last ?? bars[bars.length - 1]?.c;
              // Source #1 = Alpaca when available (else legacy), source #2 = Nasdaq listing (legacy). With legacy off, G7 stays FLAG
              // until IBKR confirms at order time. The scan never claims a cross-check it did not do.
              const sources = [first && { source: lq?.source ?? "alpaca", price: first }, second && { source: "nasdaq", price: second }].filter(Boolean) as { source: string; price: number }[];
              return { symbol: s, bars, chain, sources } as ScanInput;
            },
            30_000,
          )
        ).filter((x): x is ScanInput => !!x);
        const { findings, skipped } = findTrades(inputs, rails, ctx);
        // Attach unusual-flow context: agrees = flow premium leans the same way as the setup.
        const flow = await flowBySymbol().catch(() => new Map());
        for (const f of findings as { symbol?: string; direction?: string; flow?: unknown }[]) {
          const x = f.symbol ? flow.get(f.symbol) : undefined;
          if (x) f.flow = { ...x, agrees: (x.bias > 0) === (f.direction === "bullish") };
        }
        return json({
          rails,
          ctx,
          findings: findings.slice(0, 50),
          skipped: skipped.slice(0, 200),
          dataErrors: dataErrors.slice(0, 50),
          funnel: { mode: universe.mode, listed: universe.total, liquid: universe.liquid, deepScanned: symbols.length, trending: trending.length, withChains: inputs.filter((i) => i.chain).length, setups: findings.length },
          ms: Date.now() - t0,
          at: new Date().toISOString(),
        });
      },
    },
  },
});
