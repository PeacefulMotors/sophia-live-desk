/**
 * 1 minute bars from Yahoo with a small JSON file cache.
 * SOPHIA_CACHE_DIR picks the folder; the default is the system temp folder, which
 * serverless hosts wipe, so the browser copy is the one that lasts there.
 */
import { mkdir, readFile, readdir, rename, stat, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { lastSessions, mergeBars, packBars, unpackBars } from "@/lib/sophia/intraday";
import type { Bar } from "@/lib/sophia/types";
import { fetchYahooMinuteBars } from "./yahoo.server";

const FRESH_MS = 45_000;
const MAX_FILES = 60;
const MAX_SESSIONS = 60;
const dir = () => process.env.SOPHIA_CACHE_DIR?.trim() || join(tmpdir(), "sophia-intraday");
const fileFor = (symbol: string) => join(dir(), `${symbol.replace(/[^A-Z0-9-]/g, "_")}.1m.json`);

async function load(symbol: string): Promise<{ at: number; bars: Bar[] }> {
  try {
    const j = JSON.parse(await readFile(fileFor(symbol), "utf8")) as { at?: number; rows?: unknown };
    return { at: typeof j.at === "number" ? j.at : 0, bars: unpackBars(j.rows) };
  } catch {
    return { at: 0, bars: [] };
  }
}

async function save(symbol: string, bars: Bar[]) {
  try {
    await mkdir(dir(), { recursive: true });
    const target = fileFor(symbol);
    const temp = `${target}.${process.pid}.${Date.now()}`;
    await writeFile(temp, JSON.stringify({ at: Date.now(), rows: packBars(bars) }));
    await rename(temp, target);
    const names = (await readdir(dir())).filter((n) => n.endsWith(".1m.json"));
    if (names.length > MAX_FILES) {
      const aged = await Promise.all(names.map(async (n) => ({ n, m: (await stat(join(dir(), n))).mtimeMs })));
      for (const f of aged.sort((a, b) => a.m - b.m).slice(0, names.length - MAX_FILES)) await unlink(join(dir(), f.n));
    }
  } catch (err) {
    // A read-only disk must not take the chart down.
    console.warn("[intraday] cache not written:", err instanceof Error ? err.message : err);
  }
}

export async function fetchMinuteBars(symbol: string): Promise<{ bars: Bar[]; status: "OK" | "PARTIAL" | "MISSING"; note: string }> {
  const s = symbol.toUpperCase();
  const held = await load(s);
  if (held.bars.length && Date.now() - held.at < FRESH_MS) return { bars: held.bars, status: "OK", note: "" };
  try {
    const bars = lastSessions(mergeBars(held.bars, await fetchYahooMinuteBars(s)), MAX_SESSIONS);
    if (!bars.length) return { bars: [], status: "MISSING", note: "Yahoo returned no 1 minute bars for this symbol." };
    await save(s, bars);
    return { bars, status: "OK", note: "" };
  } catch (err) {
    const why = err instanceof Error ? err.message : "failed";
    return held.bars.length
      ? { bars: held.bars, status: "PARTIAL", note: `Yahoo did not answer (${why}). Showing bars saved earlier.` }
      : { bars: [], status: "MISSING", note: `Yahoo did not answer (${why}).` };
  }
}
