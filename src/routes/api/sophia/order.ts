import { createFileRoute } from "@tanstack/react-router";
import { execute, newLedger, PaperBroker, unlockStatus, type Ledger, type OrderIntent } from "@/lib/sophia/engine/execution";
import { railsFor, type MarketContext } from "@/lib/sophia/engine/gates";

// TALOS -> SOPHIA order path. Same code path as live; only the broker differs.
// POST /api/sophia/order  { intent: OrderIntent, ledger?: Ledger, context?: MarketContext }
// Header x-sophia-key must equal SOPHIA_API_KEY.
//
// LIVE: refused here on purpose. The ledger is caller-supplied, so a caller could forge the
// paper streak. Live needs a server-side ledger (Supabase) + a real broker adapter first;
// execute() already enforces env flag, unlock criteria and the signed per-order owner approval.

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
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

export const Route = createFileRoute("/api/sophia/order")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        if (!authorized(request)) return json({ error: "unauthorized" }, 401);
        let body: { intent?: OrderIntent; ledger?: Ledger; context?: MarketContext; account?: number; risk?: number };
        try {
          body = await request.json();
        } catch {
          return json({ error: "invalid JSON" }, 400);
        }
        const intent = body.intent;
        if (!intent || typeof intent.id !== "string" || !Array.isArray(intent.legs) || intent.legs.length > 4 || !intent.card) {
          return json({ error: "invalid intent" }, 400);
        }
        const ledger = body.ledger ?? newLedger(new Date().toISOString().slice(0, 10));
        if (intent.mode === "LIVE") {
          return json({ ok: false, stage: "live-lock", reasons: ["live routing not enabled on this endpoint yet (needs server-side ledger + broker adapter)", ...unlockStatus(ledger).reasons] }, 403);
        }
        try {
          const r = await execute({ ...intent, mode: "PAPER" }, { ledger, ctx: body.context ?? {}, paper: new PaperBroker(), rails: railsFor(Math.max(1, Number(body.account) || 300), Math.min(0.25, Math.max(0.001, Number(body.risk) || 0.05))) });
          return json(r, r.ok ? 200 : 422);
        } catch (e) {
          return json({ ok: false, stage: "broker", reasons: [(e as Error).message] }, 500);
        }
      },
    },
  },
});
