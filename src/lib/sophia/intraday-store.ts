/**
 * Browser copy of 1 minute bars. Yahoo only serves the last week, so keeping what
 * was already pulled is the only free way for depth to grow. Bounded so it cannot
 * fill the browser's storage: 8 symbols, 20 sessions each, dropped after 45 days unused.
 */
import { lastSessions, mergeBars, packBars, unpackBars } from "./intraday.ts";
import type { Bar } from "./types.ts";

const PREFIX = "sophia-1m:";
export const LIMITS = { symbols: 8, sessions: 20, ttlMs: 45 * 86_400_000 };

export type Store = Pick<Storage, "getItem" | "setItem" | "removeItem" | "key" | "length">;

function read(store: Store, key: string): { at: number; bars: Bar[] } | null {
  try {
    const j = JSON.parse(store.getItem(key) ?? "null") as { at?: number; rows?: unknown } | null;
    return j && typeof j.at === "number" ? { at: j.at, bars: unpackBars(j.rows) } : null;
  } catch {
    return null;
  }
}

function entries(store: Store) {
  const keys: string[] = [];
  for (let i = 0; i < store.length; i++) {
    const k = store.key(i);
    if (k?.startsWith(PREFIX)) keys.push(k);
  }
  return keys.map((key) => ({ key, at: read(store, key)?.at ?? 0 })).sort((a, b) => a.at - b.at);
}

export function loadIntraday(store: Store, symbol: string, now = Date.now()): Bar[] {
  const hit = read(store, PREFIX + symbol);
  return hit && now - hit.at < LIMITS.ttlMs ? hit.bars : [];
}

/** Merges fresh bars into the stored ones and returns everything now held for the symbol. */
export function saveIntraday(store: Store, symbol: string, fresh: Bar[], now = Date.now()): Bar[] {
  const key = PREFIX + symbol;
  const bars = lastSessions(mergeBars(loadIntraday(store, symbol, now), fresh), LIMITS.sessions);
  if (!bars.length) return bars;
  const value = JSON.stringify({ at: now, rows: packBars(bars) });
  const others = entries(store).filter((e) => e.key !== key);
  for (const e of others) if (now - e.at > LIMITS.ttlMs) store.removeItem(e.key);
  const live = others.filter((e) => now - e.at <= LIMITS.ttlMs);
  while (live.length >= LIMITS.symbols) store.removeItem(live.shift()!.key);
  for (;;) {
    try {
      store.setItem(key, value);
      return bars;
    } catch {
      // Storage is full: drop the least recently used symbol, then try again.
      const oldest = live.shift();
      if (!oldest) return bars;
      store.removeItem(oldest.key);
    }
  }
}
