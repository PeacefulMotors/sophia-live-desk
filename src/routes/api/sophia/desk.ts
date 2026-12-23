import { createFileRoute } from "@tanstack/react-router";
import { loadTalosDesk } from "@/lib/sophia/talos/load.server";

// GET /api/sophia/desk?symbol=SPCX  -> the TALOS v3 read as JSON. Read only.
// Needs a desk session or a valid x-sophia-key (enforced in src/start.ts).
export const Route = createFileRoute("/api/sophia/desk")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const symbol = (new URL(request.url).searchParams.get("symbol") ?? "SPY").trim().toUpperCase();
        const headers = { "cache-control": "no-store" };
        if (!/^[A-Z][A-Z0-9.-]{0,9}$/.test(symbol)) return Response.json({ error: "That does not look like a ticker symbol." }, { status: 400, headers });
        try {
          const r = await loadTalosDesk(symbol);
          return Response.json(r, { status: r.ok ? 200 : 404, headers });
        } catch (err) {
          console.error("[sophia-desk]", symbol, err);
          return Response.json({ error: "SOPHIA could not build this desk. Try again in a minute." }, { status: 502, headers });
        }
      },
    },
  },
});
