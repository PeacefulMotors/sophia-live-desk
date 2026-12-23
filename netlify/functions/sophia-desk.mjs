import { buildDesk } from "../lib/desk.mjs";

const headers = { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "Netlify-CDN-Cache-Control": "no-store" };
const reply = (body, status) => new Response(JSON.stringify(body), { status, headers });

export default async (req) => {
  const q = new URL(req.url).searchParams;
  const symbol = (q.get("symbol") || "SPY").trim().toUpperCase();
  if (!/^\^?[A-Z0-9][A-Z0-9.\-]{0,9}$/.test(symbol)) return reply({ error: "That does not look like a ticker symbol." }, 400);
  const regLen = Math.min(60, Math.max(20, Math.round(Number(q.get("regLen"))) || 30));
  const anchorDate = /^\d{4}-\d{2}-\d{2}$/.test(q.get("anchorDate") || "") ? q.get("anchorDate") : null;
  try {
    const desk = await buildDesk({ symbol, regLen, anchorDate });
    return reply(desk, desk.notFound ? 404 : 200);
  } catch (err) {
    console.error("sophia-desk", symbol, err);
    return reply({ error: "SOPHIA could not build this desk. Try again in a minute.", symbol }, 502);
  }
};

export const config = { path: "/api/sophia-desk", method: "GET" };
