// Turn exports you download yourself (TradingView watchlist, FinViz screener CSV, Barchart watchlist CSV, plain lists)
// into ticker symbols. Pure text parsing, no network, no logins: you export from your own accounts and seed from the file.

const TICKER = /^[A-Z][A-Z.]{0,5}$/;

function clean(raw: string): string | null {
  let t = raw.trim().replace(/^["']|["']$/g, "").toUpperCase();
  if (!t || t.startsWith("#")) return null;
  if (t.includes(":")) t = t.split(":").pop()!; // TradingView "NASDAQ:AAPL"
  t = t.replace(/\.(O|N|OQ|K)$/, "");
  t = t.replace(/\/.*/, "");
  return TICKER.test(t) ? t : null;
}

function splitCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let q = false;
  for (const ch of line) {
    if (ch === '"') q = !q;
    else if (ch === "," && !q) { out.push(cur); cur = ""; }
    else cur += ch;
  }
  out.push(cur);
  return out;
}

/** Returns unique valid symbols in first-seen order. */
export function parseSeed(text: string): string[] {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const out: string[] = [];
  const add = (s: string | null) => { if (s && !out.includes(s)) out.push(s); };

  // CSV with a header naming the symbol column (FinViz "Ticker", Barchart "Symbol", others "Symbol"/"Ticker"/"Underlying")
  const head = splitCsvLine(lines[0] ?? "").map((h) => h.trim().toLowerCase());
  const col = head.findIndex((h) => ["ticker", "symbol", "underlying", "underlying symbol"].includes(h));
  if (col >= 0 && head.length > 1) {
    for (const line of lines.slice(1)) {
      if (/^downloaded from/i.test(line)) continue;
      add(clean(splitCsvLine(line)[col] ?? ""));
    }
    return out;
  }
  // Plain list / TradingView export: split on commas, whitespace, semicolons
  for (const line of lines) {
    for (const tok of line.split(/[\s,;]+/)) {
      if (tok.startsWith("###")) continue; // TradingView section header token
      add(clean(tok));
    }
  }
  return out;
}
