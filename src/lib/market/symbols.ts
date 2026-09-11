/** Canonical desk symbols → vendor symbols. Cash indices are not ETFs. */

export type Kind = "index" | "yield" | "fx" | "etf" | "equity";

export type IndexMeta = {
  symbol: string;
  name: string;
  etf: string;
  kind: Kind;
};

export const INDEX_META: Record<string, IndexMeta> = {
  SPX: { symbol: "SPX", name: "S&P 500", etf: "SPY", kind: "index" },
  DJI: { symbol: "DJI", name: "Dow Jones", etf: "DIA", kind: "index" },
  NDX: { symbol: "NDX", name: "Nasdaq 100", etf: "QQQ", kind: "index" },
  COMP: { symbol: "COMP", name: "Nasdaq Composite", etf: "QQQ", kind: "index" },
  RUT: { symbol: "RUT", name: "Russell 2000", etf: "IWM", kind: "index" },
  VIX: { symbol: "VIX", name: "Cboe VIX", etf: "VIXY", kind: "index" },
  TNX: { symbol: "TNX", name: "10Y yield", etf: "TLT", kind: "yield" },
  DXY: { symbol: "DXY", name: "US Dollar", etf: "UUP", kind: "fx" },
  SOX: { symbol: "SOX", name: "PHLX Semiconductor", etf: "SOXX", kind: "index" },
  XSP: { symbol: "XSP", name: "Mini-SPX", etf: "SPY", kind: "index" },
};

const YAHOO: Record<string, string> = {
  SPX: "^GSPC",
  DJI: "^DJI",
  NDX: "^NDX",
  COMP: "^IXIC",
  RUT: "^RUT",
  VIX: "^VIX",
  TNX: "^TNX",
  DXY: "DX-Y.NYB",
  SOX: "^SOX",
  XSP: "^XSP",
};

const CNBC: Record<string, string> = {
  SPX: ".SPX",
  DJI: ".DJI",
  NDX: ".NDX",
  COMP: ".IXIC",
  RUT: ".RUT",
  VIX: ".VIX",
  TNX: "US10Y",
  DXY: ".DXY",
  SOX: ".SOX",
  XSP: ".XSP",
};

const FROM_VENDOR: Record<string, string> = {
  "^GSPC": "SPX",
  "^DJI": "DJI",
  "^NDX": "NDX",
  "^IXIC": "COMP",
  "^RUT": "RUT",
  "^VIX": "VIX",
  "^TNX": "TNX",
  "DX-Y.NYB": "DXY",
  "^SOX": "SOX",
  "^XSP": "XSP",
  ".SPX": "SPX",
  ".DJI": "DJI",
  ".NDX": "NDX",
  ".IXIC": "COMP",
  ".RUT": "RUT",
  ".VIX": "VIX",
  US10Y: "TNX",
  DXY: "DXY",
  ".DXY": "DXY",
  ".SOX": "SOX",
  ".XSP": "XSP",
  "BRK-B": "BRK.B",
};

export const INDEX_SYMBOLS = Object.keys(INDEX_META);

export function isCashIndex(symbol: string) {
  return symbol in INDEX_META;
}

export function yahooSymbol(symbol: string) {
  const u = symbol.toUpperCase();
  if (YAHOO[u]) return YAHOO[u];
  return u.replace(/\./g, "-");
}

export function cnbcSymbol(symbol: string) {
  const u = symbol.toUpperCase();
  return CNBC[u] ?? u;
}

export function fromVendorSymbol(raw: string) {
  const u = raw.toUpperCase();
  return FROM_VENDOR[u] ?? FROM_VENDOR[raw] ?? u;
}

/** Yahoo ^TNX used to be yield × 10. CNBC US10Y is percent. Current Yahoo chart already prints percent. */
export function normalizeIndexLast(symbol: string, last: number) {
  if (!Number.isFinite(last) || last <= 0) return 0;
  if (symbol === "TNX" && last > 20) return last / 10;
  return last;
}

/** Reject SPX Technologies (~$170) posing as the S&P 500, etc. */
export function isPlausibleIndexLast(symbol: string, last: number) {
  if (!Number.isFinite(last) || last <= 0) return false;
  switch (symbol) {
    case "SPX":
      return last > 2000 && last < 20000;
    case "NDX":
      return last > 8000 && last < 80000;
    case "DJI":
      return last > 15000 && last < 80000;
    case "COMP":
      return last > 5000 && last < 80000;
    case "RUT":
      return last > 800 && last < 8000;
    case "VIX":
      return last > 5 && last < 90;
    case "TNX":
      return last > 0.5 && last < 20;
    case "DXY":
      return last > 70 && last < 130;
    case "SOX":
      return last > 1500 && last < 30000;
    case "XSP":
      return last > 200 && last < 2000;
    default:
      return true;
  }
}
