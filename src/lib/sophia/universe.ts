import { SEEDED } from "./seeded";
/** Universe from Notion board + every custom Robinhood list + IBKR. Cash indices map in market/symbols. */

export type Sleeve =
  | "index"
  | "macro"
  | "mega"
  | "active"
  | "board"
  | "own"
  | "jewels"
  | "yield"
  | "spec"
  | "crypto"
  | "listed";

export const INDEX_CASH = ["SPX", "DJI", "NDX", "COMP", "RUT", "VIX", "TNX", "DXY", "SOX", "XSP"] as const;

export const SECTOR_ETFS = [
  "SPY",
  "QQQ",
  "IWM",
  "DIA",
  "VOO",
  "VTI",
  "RSP",
  "MDY",
  "XLK",
  "XLF",
  "XLE",
  "XLV",
  "XLI",
  "XLY",
  "XLP",
  "XLU",
  "XLB",
  "XLRE",
  "XLC",
  "SMH",
  "XBI",
  "SOXX",
  "ARKK",
  "HYG",
  "LQD",
  "TLT",
  "IEF",
  "SHY",
  "TIP",
  "GLD",
  "SLV",
  "USO",
  "UUP",
  "VIXY",
  "IBIT",
  "BITO",
] as const;

export const MACRO_EXTRA = [
  "EEM",
  "EFA",
  "FXI",
  "KRE",
  "XHB",
  "GDX",
  "URA",
  "URNM",
  "DBA",
  "CORN",
  "WEAT",
  "SOYB",
  "CPER",
  "PPLT",
  "PHYS",
  "SGOL",
  "SIVR",
  "PSLV",
  "JEPI",
  "JEPQ",
  "SCHD",
  "SCHG",
  "SCHF",
  "IVW",
  "VUG",
  "VIG",
  "VYM",
  "DVY",
  "OIH",
  "EVX",
  "VTWV",
  "URTH",
  "DIVO",
] as const;

export const MEGA_CAPS = [
  "AAPL",
  "MSFT",
  "NVDA",
  "AMZN",
  "META",
  "GOOGL",
  "TSLA",
  "AVGO",
  "JPM",
  "LLY",
  "UNH",
  "V",
  "MA",
  "HD",
  "PG",
  "COST",
  "NFLX",
  "WMT",
  "ORCL",
  "JNJ",
  "ABBV",
  "CRM",
  "KO",
  "PEP",
  "MRK",
  "AMD",
  "CSCO",
  "BAC",
  "WFC",
  "XOM",
  "BRK.B",
] as const;

export const ACTIVE_NAMES = [
  "PLTR",
  "COIN",
  "MSTR",
  "SOFI",
  "UBER",
  "SHOP",
  "SNOW",
  "CRWD",
  "PANW",
  "ARM",
  "TSM",
  "MU",
  "INTC",
  "AMAT",
  "QCOM",
  "DIS",
  "BA",
  "GE",
  "CAT",
  "CVX",
  "GS",
  "MS",
  "BLK",
  "NKE",
  "ABNB",
  "NOW",
  "ADBE",
  "IBM",
  "PFE",
  "AXP",
  "ASML",
  "ANET",
  "APP",
  "KLAC",
  "PINS",
  "PYPL",
] as const;

/** Notion board watches (BA / PATH / MRVL live watch + board names). */
export const BOARD_WATCH = [
  "PATH",
  "JOBY",
  "OKLO",
  "MRVL",
  "RDW",
  "ACHR",
  "RKLB",
  "LUNR",
  "SMCI",
  "RIVN",
  "MARA",
  "RIOT",
  "QBTS",
  "RGTI",
  "SMR",
  "SERV",
  "APLD",
  "WULF",
  "SOUN",
  "NVTS",
  "NNOX",
  "ASTS",
  "BE",
  "NNE",
  "OUST",
  "QUBT",
] as const;

/** Barchart Premier watchlist as recorded on the Notion brain. */
export const BARCHART_WATCH = [
  "AGNC",
  "IQ",
  "LAES",
  "NNDM",
  "BB",
  "BIRK",
  "SABR",
  "PACB",
  "PZZA",
  "IOVA",
  "CLOV",
  "DNN",
  "CHRS",
  "GORO",
  "BBD",
  "MUB",
  "PTEN",
  "VUZI",
  "TUYA",
  "FNGR",
] as const;

/** Robinhood "Stocks I own" + Individual fractional book. */
export const OWN_LIST = [
  "VCEL",
  "VRTX",
  "TGTX",
  "EPD",
  "BN",
  "ICE",
  "KMB",
  "EQIX",
  "HROW",
  "LULU",
  "LYFT",
  "NEM",
  "NXPI",
  "MCHP",
  "WDC",
  "STX",
  "HAL",
  "BKR",
  "F",
  "AU",
  "TJX",
  "OLED",
  "URI",
  "FAST",
  "VST",
  "ETR",
  "O",
  "RIO",
  "FDX",
  "SHEL",
  "RDDT",
  "XYZ",
  "TOMZ",
  "ZVOI",
  "SPCX",
  "OSCR",
  "CGDV",
  "CIBR",
] as const;

export const JEWELS = [
  "URNM",
  "BMNR",
  "PSLV",
  "JEPI",
  "LULU",
  "NEM",
  "QRVO",
  "DBA",
  "NKE",
  "SCHG",
  "BKR",
  "SCHD",
  "SCHF",
  "SNDK",
  "PHYS",
  "MCHP",
  "GLD",
  "NXPI",
  "SIVR",
  "F",
  "SGOL",
  "HAL",
  "URA",
  "AU",
  "WDC",
  "B",
  "LYFT",
  "GDX",
  "PPLT",
  "CPER",
  "SOUN",
  "STX",
  "SOFI",
  "DIVO",
  "WULF",
  "APLD",
] as const;

export const HIGH_YIELD = [
  "KO",
  "IDCBY",
  "EARN",
  "CRF",
  "ECC",
  "CPAI",
  "DOYU",
  "EFC",
  "XRN",
  "GPTY",
  "FYEE",
  "FIDI",
  "FIVA",
  "JEPQ",
  "O",
  "EPR",
  "AGNC",
  "RILY",
  "CMTG",
  "XIFR",
  "IEP",
  "XOMO",
  "AMZY",
  "NVDY",
  "CAG",
  "PGX",
  "CSWC",
  "SDIV",
  "DVY",
  "VYM",
  "V",
  "ABBV",
  "RIO",
] as const;

export const WEEKLY_DIV = [
  "SPG",
  "LFGY",
  "RDTE",
  "XDTE",
  "IWMY",
  "QQQY",
  "YBTC",
  "WDTE",
  "YMAX",
  "YMAG",
  "QDTE",
] as const;

export const OPTIONS_UNDERLYINGS = [
  "ABEO",
  "SOYB",
  "WEAT",
  "CORN",
  "XSP",
  "ELV",
  "BCC",
  "META",
  "LUNR",
  "SPPL",
  "ACHR",
  "NVTS",
  "NNOX",
  "RIOT",
  "IBIT",
  "QBTS",
  "NVDA",
  "FDX",
  "TSLL",
  "MU",
  "XYZ",
  "AVGO",
  "TSLA",
  "MARA",
  "FMX",
  "ICLR",
  "ASML",
  "SHEL",
  "RDDT",
  "VOO",
  "URTH",
  "EEM",
  "DIA",
  "MDY",
  "FXI",
  "IWM",
  "SPY",
  "SMH",
  "QQQ",
  "TSM",
] as const;

export const BORING = [
  "SHOE",
  "TJX",
  "OLED",
  "RR",
  "OUST",
  "MBLY",
  "ASTS",
  "BE",
  "VST",
  "NNE",
  "ARBE",
  "ETR",
  "QTUM",
  "PLTR",
  "MTN",
  "GGG",
  "FAST",
  "URI",
] as const;

export const PLACES = ["NFLX", "T", "AZO"] as const;

export const RANDOM_POSSIBLES = ["QUBT", "KLAC", "BLK", "CRWD", "LLY", "PINS"] as const;

/** IBKR pinks + MDCN — tape only, never sized. */
export const PINK_HOLDINGS = ["TERS", "NWBO", "TRX", "UNFYF", "MDCN"] as const;

/** Bitcoin complex. IBIT is the only autopilot name. MSTR/COIN stay manual. */
export const CRYPTO_NAMES = ["IBIT", "BITO", "GBTC", "FBTC", "ARKB", "MSTR", "COIN", "MARA", "RIOT"] as const;

/** Spot BTC is context only — never sized. Paper IBIT, not BTC-USD. */
export const CRYPTO_SPOT = ["BTC-USD"] as const;

export const CRYPTO_PARENT = "IBIT";

function uniq(list: string[]) {
  return [...new Set(list.map((s) => s.toUpperCase()))];
}

export const WATCHLIST = uniq([
  ...INDEX_CASH,
  ...SECTOR_ETFS,
  ...MACRO_EXTRA,
  ...MEGA_CAPS,
  ...ACTIVE_NAMES,
  ...BOARD_WATCH,
  ...BARCHART_WATCH,
  ...SEEDED,
  ...OWN_LIST,
  ...JEWELS,
  ...HIGH_YIELD,
  ...WEEKLY_DIV,
  ...OPTIONS_UNDERLYINGS,
  ...BORING,
  ...PLACES,
  ...RANDOM_POSSIBLES,
  ...PINK_HOLDINGS,
  ...CRYPTO_NAMES,
]);

/** Autopilot may size these. Inverse-vol, weekly-income, and pennies stay out. */
export const LIQUID_ETFS = new Set<string>(
  [
    "SPY",
    "QQQ",
    "IWM",
    "DIA",
    "VOO",
    "VTI",
    "RSP",
    "MDY",
    "XLK",
    "XLF",
    "XLE",
    "XLV",
    "XLI",
    "XLY",
    "XLP",
    "XLU",
    "XLB",
    "XLRE",
    "XLC",
    "SMH",
    "SOXX",
    "XBI",
    "HYG",
    "LQD",
    "TLT",
    "IEF",
    "TIP",
    "GLD",
    "SLV",
    "UUP",
    "IBIT",
    "JEPI",
    "JEPQ",
    "SCHD",
    "IVW",
    "VUG",
    "VIG",
    "EEM",
    "EFA",
  ].map((s) => s.toUpperCase()),
);

export const SCAN_CORE = new Set<string>(
  uniq([
    ...INDEX_CASH,
    ...SECTOR_ETFS,
    ...MACRO_EXTRA,
    ...MEGA_CAPS,
    ...ACTIVE_NAMES,
    ...BOARD_WATCH,
    ...OWN_LIST,
    ...WEEKLY_DIV,
    ...JEWELS,
    ...BARCHART_WATCH,
    ...SEEDED,
    ...BORING,
    ...PLACES,
    ...RANDOM_POSSIBLES,
    ...OPTIONS_UNDERLYINGS,
    ...CRYPTO_NAMES,
  ]).filter((s) => !(PINK_HOLDINGS as readonly string[]).includes(s)),
);

export const FIVE_MIN = new Set<string>([
  "SPY",
  "QQQ",
  "IWM",
  "DIA",
  "SMH",
  "TLT",
  "GLD",
  "UUP",
  "VIXY",
  "IBIT",
  "MSTR",
  "COIN",
  "BITO",
  "GBTC",
  "FBTC",
  "MARA",
  "RIOT",
  "AAPL",
  "MSFT",
  "NVDA",
  "AMZN",
  "META",
  "GOOGL",
  "TSLA",
  "AMD",
  "PATH",
  "BA",
  "OKLO",
  "SLV",
  "XLE",
  "XLK",
  "EEM",
  "XLU",
  "SOXX",
  "KRE",
  "JEPI",
  "JEPQ",
]);

const MEGA_SET = new Set<string>(MEGA_CAPS);
const BOARD_SET = new Set<string>([...BOARD_WATCH, ...BARCHART_WATCH]);
const INDEX_SET = new Set<string>(INDEX_CASH);
const MACRO_SET = new Set<string>([...SECTOR_ETFS, ...MACRO_EXTRA]);
const PINK_SET = new Set<string>(PINK_HOLDINGS);
const JEWEL_SET = new Set<string>(JEWELS);
const YIELD_SET = new Set<string>([...HIGH_YIELD, ...WEEKLY_DIV]);
const OWN_SET = new Set<string>(OWN_LIST);
const ACTIVE_SET = new Set<string>([...ACTIVE_NAMES, ...OPTIONS_UNDERLYINGS, ...RANDOM_POSSIBLES, ...BORING, ...PLACES]);
const CRYPTO_SET = new Set<string>([...CRYPTO_NAMES, ...CRYPTO_SPOT]);

export function sleeveOf(symbol: string): Sleeve {
  const s = symbol.toUpperCase();
  if (INDEX_SET.has(s)) return "index";
  if (CRYPTO_SET.has(s)) return "crypto";
  if (YIELD_SET.has(s) && !MACRO_SET.has(s) && !MEGA_SET.has(s)) return "yield";
  if (JEWEL_SET.has(s) && !MACRO_SET.has(s) && !MEGA_SET.has(s) && !OWN_SET.has(s)) return "jewels";
  if (MACRO_SET.has(s)) return "macro";
  if (MEGA_SET.has(s)) return "mega";
  if (BOARD_SET.has(s) || PINK_SET.has(s)) return "board";
  if (OWN_SET.has(s)) return "own";
  if (ACTIVE_SET.has(s)) return "active";
  return "listed";
}

export function isBook(symbol: string) {
  return sleeveOf(symbol) !== "listed";
}

export function groupLabel(sleeve: Sleeve) {
  if (sleeve === "index") return "Index";
  if (sleeve === "macro") return "Macro / ETF";
  if (sleeve === "mega") return "Mega";
  if (sleeve === "active") return "Active";
  if (sleeve === "board") return "Board watch";
  if (sleeve === "jewels") return "Jewels";
  if (sleeve === "yield") return "Yield";
  if (sleeve === "spec") return "Spec";
  if (sleeve === "crypto") return "Crypto";
  if (sleeve === "listed") return "Listed";
  return "Your lists";
}

export type TapeGroup = "listed" | "book" | Sleeve;

export const GROUP_CHIPS: TapeGroup[] = [
  "listed",
  "book",
  "crypto",
  "index",
  "macro",
  "mega",
  "board",
  "own",
  "jewels",
  "yield",
  "active",
];
