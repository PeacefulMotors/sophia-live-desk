import { createFileRoute } from "@tanstack/react-router";
import { sophiaReview, type MarketContext, type TradeCard } from "@/lib/sophia/engine/gates";
import { compareModels, monteCarlo, type McInput } from "@/lib/sophia/montecarlo";

// TALOS -> SOPHIA endpoint. PAPER ONLY: returns a review packet, never touches a broker.
// Auth: header `x-sophia-key` must equal env SOPHIA_API_KEY. If the env var is unset the
// endpoint refuses every call, so it is never open by accident.
//
// POST /api/sophia/review  { "card": TradeCard, "context": MarketContext, "montecarlo"?: McInput }

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
}

function authorized(request: Request) {
  const key = process.env.SOPHIA_API_KEY;
  if (!key) return false;
  const got = request.headers.get("x-sophia-key") ?? "";
  if (got.length !== key.length) return false;
  let diff = 0;
  for (let i = 0; i < key.length; i++) diff |= key.charCodeAt(i) ^ got.charCodeAt(i);
  return diff === 0;
}

function validCard(c: unknown): c is TradeCard {
  if (!c || typeof c !== "object") return false;
  const x = c as Record<string, unknown>;
  return (
    typeof x.symbol === "string" && /^[A-Za-z.\-]{1,10}$/.test(x.symbol) &&
    typeof x.entryTime === "string" &&
    typeof x.structure === "string" &&
    typeof x.debit === "number" && Number.isFinite(x.debit) && x.debit >= 0 &&
    typeof x.qty === "number" && Number.isInteger(x.qty) && x.qty > 0 && x.qty <= 1000
  );
}

export const Route = createFileRoute("/api/sophia/review")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        if (!authorized(request)) return json({ error: "unauthorized" }, 401);
        let body: { card?: unknown; context?: MarketContext; montecarlo?: McInput };
        try {
          body = await request.json();
        } catch {
          return json({ error: "invalid JSON" }, 400);
        }
        if (!validCard(body.card)) return json({ error: "invalid card: need symbol, entryTime, structure, debit, qty" }, 400);

        const packet = sophiaReview(body.card, body.context ?? {});

        let mc: unknown;
        if (body.montecarlo) {
          const m = body.montecarlo;
          if (![m.start, m.expectancy, m.sigma, m.trades].every((n) => typeof n === "number" && Number.isFinite(n))) {
            return json({ error: "invalid montecarlo input" }, 400);
          }
          const safe: McInput = { ...m, paths: Math.min(m.paths ?? 2000, 5000), trades: Math.min(m.trades, 1000) };
          mc = m.model ? monteCarlo(safe) : compareModels(safe);
        }

        return json({ ...packet, montecarlo: mc });
      },
      GET: async () =>
        json({
          service: "SOPHIA review",
          mode: "PAPER",
          live: "LOCKED",
          usage: "POST JSON {card, context, montecarlo?} with header x-sophia-key",
        }),
    },
  },
});
