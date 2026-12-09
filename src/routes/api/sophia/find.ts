import { createFileRoute } from "@tanstack/react-router";
import { loadCalendar } from "@/lib/market/calendar.server";
import { fetchNasdaqQuote } from "@/lib/market/nasdaq.server";
import { fetchDailyBars, fetchLiveQuote } from "@/lib/market/yahoo.server";
import { analyze, findTrades, type ScanInput } from "@/lib/sophia/engine/finder";
import { railsFor, type MarketContext } from "@/lib/sophia/engine/gates";
import type { Chain, OptionQuote } from "@/lib/sophia/engine/strategies";

// GET /api/sophia/find?symbols=SPY,QQQ&account=300&risk=0.05&positions=0
// Read-only market scan. No orders, no account data. Max 25 symbols.

type YOpt = { strike?: number; bid?: number; ask?: number; openInterest?: number; impliedVolatility?: number };

async function fetchChain(symbol: string): Promise<Chain | undefined> {
  try {
    const base = `https://query2.finance.yahoo.com/v7/finance/options/${encodeURIComponent(symbol)}`;
    const head = await fetch(base, { headers: { "User-Agent": "Mozilla/5.0" }, signal: AbortSignal.timeout(6000) });
    if (!head.ok) return undefined;
    const j = (await head.json()) as { optionChain?: { result?: { expirationDates?: number[] }[] } };
    const exps = j.optionChain?.result?.[0]?.expirationDates ?? [];
    const now = Date.now() / 1000;
    // nearest expiry 21–45 days out
    const exp = exps.find((e) => e - now >= 21 * 86400 && e - now <= 45 * 86400) ?? exps.find((e) => e - now >= 14 * 86400);
    if (!exp) return undefined;
    const res = await fetch(`${base}?date=${exp}`, { headers: { "User-Agent": "Mozilla/5.0" }, signal: AbortSignal.timeout(6000) });
    if (!res.ok) return undefined;
    const b = (await res.json()) as { optionChain?: { result?: { options?: { calls?: YOpt[]; puts?: YOpt[] }[] }[] } };
    const o = b.optionChain?.result?.[0]?.options?.[0];
    const map = (xs: YOpt[] = []): OptionQuote[] =>
      xs.filter((x) => x.strike && (x.bid ?? 0) > 0 && (x.ask ?? 0) >= (x.bid ?? 0)).map((x) => ({ strike: x.strike!, bid: x.bid!, ask: x.ask!, oi: x.openInterest, iv: x.impliedVolatility }));
    const calls = map(o?.calls);
    const puts = map(o?.puts);
    if (calls.length < 3 || puts.length < 3) return undefined;
    return { expiry: new Date(exp * 1000).toISOString().slice(0, 10), dte: Math.round((exp - now) / 86400), calls, puts };
  } catch {
    return undefined;
  }
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
}

export const Route = createFileRoute("/api/sophia/find")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const u = new URL(request.url);
        const symbols = (u.searchParams.get("symbols") ?? "SPY,QQQ,IWM,AAPL,MSFT,NVDA,AMD,META,AMZN,GOOGL,TSLA,XLF,XLE,GLD,SLV")
          .split(",")
          .map((s) => s.trim().toUpperCase())
          .filter((s) => /^[A-Z.-]{1,10}$/.test(s))
          .slice(0, 25);
        const account = Math.min(1e9, Math.max(1, Number(u.searchParams.get("account") ?? 300) || 300));
        const risk = Math.min(0.25, Math.max(0.001, Number(u.searchParams.get("risk") ?? 0.05) || 0.05));
        const positions = Math.max(0, Math.floor(Number(u.searchParams.get("positions") ?? 0) || 0));
        const rails = railsFor(account, risk);

        const spyBars = await fetchDailyBars("SPY").catch(() => []);
        const spySig = spyBars.length ? analyze("SPY", spyBars) : null;
        const spyTrend: MarketContext["spyTrend"] = spySig && !("skip" in spySig) ? (spySig.direction === "bullish" ? "up" : "down") : "flat";
        const cal = await loadCalendar();
        const kindOf = (n: string) => (/FOMC/i.test(n) ? "FOMC" : /CPI/i.test(n) ? "CPI" : /NFP|jobs/i.test(n) ? "NFP" : "CLAIMS");
        const ctx: MarketContext = {
          spyTrend,
          openPositions: positions,
          cpiVerified: true,
          events: cal.map((e) => ({ kind: kindOf(e.name) as "FOMC" | "CPI" | "NFP" | "CLAIMS", time: e.at })),
        };

        const inputs: ScanInput[] = [];
        const dataErrors: string[] = [];
        await Promise.all(
          symbols.map(async (s) => {
            try {
              const [bars, yq, nq, chain] = await Promise.all([fetchDailyBars(s), fetchLiveQuote(s).catch(() => null), fetchNasdaqQuote(s).catch(() => null), fetchChain(s)]);
              const sources = [yq && { source: "yahoo", price: yq.last }, nq && { source: "nasdaq", price: nq.last }].filter(Boolean) as { source: string; price: number }[];
              inputs.push({ symbol: s, bars, chain, sources });
            } catch (e) {
              dataErrors.push(`${s}: ${(e as Error).message}`);
            }
          }),
        );
        const { findings, skipped } = findTrades(inputs, rails, ctx);
        return json({ rails, ctx, findings, skipped, dataErrors, scanned: symbols.length, at: new Date().toISOString() });
      },
    },
  },
});
