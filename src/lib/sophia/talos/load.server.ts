import { fetchDailyBarsFrom, fetchResearch } from "@/lib/market/chain.server";
import { buildDesk } from "./desk.mjs";
import type { TalosDesk, TalosResult } from "./types";

export async function loadTalosDesk(symbol: string): Promise<TalosResult> {
  const [desk, research] = await Promise.all([buildDesk({ symbol, backupBars: fetchDailyBarsFrom }), fetchResearch(symbol)]);
  if ("notFound" in desk) return { ok: false, symbol, error: String(desk.error) };
  return { ok: true, desk: desk as unknown as TalosDesk, research };
}
