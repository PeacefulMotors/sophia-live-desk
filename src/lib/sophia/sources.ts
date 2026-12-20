// SOPHIA source registry — every site on the Notion "Stock Research Websites — Complete Map".
// access tells the engine how it can actually use a source:
//   api     = documented programmatic API the engine can call from code
//   mcp     = has an MCP server an agent (TALOS) can call
//   broker  = order-capable broker (live adapter candidate)
//   browse  = human/agent reads the website; no machine feed (or paid/terms-restricted)
// gateUse names the SOPHIA gate or lane the source can feed.

export type Access = "api" | "mcp" | "broker" | "browse";
export type Source = { name: string; category: string; access: Access[]; cost: "free" | "freemium" | "paid" | "account"; gateUse?: string };

export const SOURCES: Source[] = [
  { name: "Alpaca Market Data", category: "charts", access: ["api"], cost: "free", gateUse: "G1 prices, bars, options scan (free IEX + indicative options, personal use)" },
  { name: "FRED", category: "macro", access: ["api"], cost: "free", gateUse: "10Y yield (DGS10), free key" },
  { name: "Federal Reserve / BLS", category: "macro", access: ["api"], cost: "free", gateUse: "official FOMC/CPI/jobs dates for G2" },
  // Charts and technicals
  { name: "TradingView", category: "charts", access: ["browse"], cost: "freemium" },
  { name: "FinViz", category: "charts", access: ["browse"], cost: "freemium", gateUse: "screen + insider (Form 4) lane" },
  { name: "Barchart Premier", category: "charts", access: ["browse"], cost: "account", gateUse: "GEX / walls context" },
  { name: "Yahoo Finance", category: "charts", access: ["browse"], cost: "free", gateUse: "NOT USED: terms bar automated access. Replaced by Alpaca (see docs/DATA-SUBSTITUTIONS.md)" },
  { name: "MetaTrader 4", category: "charts", access: ["browse"], cost: "free" },
  // Fundamentals
  { name: "Morningstar", category: "fundamentals", access: ["browse"], cost: "paid" },
  { name: "Stock Rover", category: "fundamentals", access: ["browse"], cost: "paid" },
  { name: "GuruFocus", category: "fundamentals", access: ["api", "browse"], cost: "paid" },
  { name: "Zacks", category: "fundamentals", access: ["browse"], cost: "freemium" },
  { name: "Seeking Alpha", category: "fundamentals", access: ["browse"], cost: "paid" },
  { name: "Nasdaq.com", category: "fundamentals", access: ["browse"], cost: "free", gateUse: "NOT USED: terms bar scraping. Earnings dates: Finnhub (env-gated) / SEC EDGAR 8-K 2.02" },
  { name: "MarketWatch", category: "news", access: ["browse"], cost: "freemium" },
  // Options flow / dark pool / gamma
  { name: "Tradytics", category: "options-flow", access: ["browse"], cost: "freemium" },
  { name: "SpotGamma", category: "options-flow", access: ["browse"], cost: "paid" },
  { name: "MenthorQ", category: "options-flow", access: ["browse"], cost: "paid" },
  { name: "Quant Data", category: "options-flow", access: ["mcp"], cost: "paid", gateUse: "GEX/DEX lane via TALOS" },
  { name: "Robinflow", category: "options-flow", access: ["browse"], cost: "free" },
  { name: "Options Flow", category: "options-flow", access: ["browse"], cost: "free" },
  { name: "Unusual Whales", category: "options-flow", access: ["api", "browse"], cost: "paid", gateUse: "unusual-flow lane" },
  { name: "Obelion", category: "options-flow", access: ["browse"], cost: "free" },
  { name: "GammaFlow", category: "options-flow", access: ["browse"], cost: "free" },
  { name: "AlgoX Flow", category: "options-flow", access: ["api"], cost: "free", gateUse: "gamma flip / walls / expected move (verify before trusting)" },
  { name: "SquawkFlow", category: "options-flow", access: ["browse"], cost: "free" },
  { name: "Stocknear", category: "options-flow", access: ["browse", "mcp"], cost: "freemium" },
  // AI / alt data
  { name: "Trade Ideas", category: "ai-scan", access: ["browse"], cost: "paid" },
  { name: "AltIndex", category: "ai-scan", access: ["browse"], cost: "paid" },
  // News
  { name: "CNBC", category: "news", access: ["browse"], cost: "free", gateUse: "NOT USED: no licensed machine feed" },
  { name: "USA Today", category: "news", access: ["browse"], cost: "free" },
  { name: "Bloomberg", category: "news", access: ["browse"], cost: "paid" },
  { name: "Reuters Markets", category: "news", access: ["browse"], cost: "freemium" },
  { name: "TheStreet", category: "news", access: ["browse"], cost: "freemium" },
  { name: "Benzinga Pro", category: "news", access: ["api", "browse"], cost: "paid", gateUse: "real-time news lane" },
  { name: "Motley Fool", category: "news", access: ["browse"], cost: "freemium" },
  { name: "InvestorPlace", category: "news", access: ["browse"], cost: "freemium" },
  // Sentiment / analysts
  { name: "Stocktwits", category: "sentiment", access: ["api"], cost: "free", gateUse: "sentiment lane (spec Dec 7)" },
  { name: "TipRanks", category: "analysts", access: ["browse"], cost: "freemium" },
  { name: "MarketBeat", category: "analysts", access: ["browse"], cost: "freemium" },
  // Visual fundamentals
  { name: "Simply Wall St", category: "fundamentals", access: ["browse"], cost: "freemium" },
  { name: "Koyfin", category: "fundamentals", access: ["browse"], cost: "freemium" },
  { name: "StockAnalysis.com", category: "fundamentals", access: ["browse"], cost: "free" },
  { name: "TIKR", category: "fundamentals", access: ["browse"], cost: "freemium" },
  { name: "WallStreetZen", category: "fundamentals", access: ["browse"], cost: "freemium" },
  { name: "Atom Finance", category: "fundamentals", access: ["browse"], cost: "free" },
  { name: "Google Finance", category: "fundamentals", access: ["browse"], cost: "free" },
  { name: "SEC EDGAR", category: "filings", access: ["api"], cost: "free", gateUse: "fundamental filing engine (spec Dec 7), 13F" },
  // Advanced charting / scanning
  { name: "TrendSpider", category: "scanning", access: ["browse"], cost: "paid" },
  { name: "StockCharts", category: "scanning", access: ["browse"], cost: "freemium" },
  { name: "TC2000", category: "scanning", access: ["browse"], cost: "paid" },
  { name: "ProRealTime", category: "scanning", access: ["browse"], cost: "freemium" },
  { name: "Value Line", category: "fundamentals", access: ["browse"], cost: "paid" },
  { name: "Investing.com", category: "macro", access: ["browse"], cost: "free", gateUse: "human cross-check only; G2 reads official Fed/BLS dates in market/schedule.ts" },
  // Brokers / paper
  { name: "thinkorswim (Schwab)", category: "broker", access: ["broker", "api"], cost: "account", gateUse: "live adapter candidate (Schwab Trader API)" },
  { name: "Webull paperTrade", category: "broker", access: ["broker"], cost: "free" },
  { name: "Interactive Brokers", category: "broker", access: ["broker", "api"], cost: "account", gateUse: "live adapter candidate #1 (official API, options, paper account)" },
  { name: "Robinhood", category: "broker", access: ["broker"], cost: "account", gateUse: "read-only reconcile; no official options order API" },
  { name: "Fidelity", category: "broker", access: ["broker"], cost: "account" },
  { name: "E*TRADE", category: "broker", access: ["broker", "api"], cost: "account" },
  { name: "NinjaTrader", category: "broker", access: ["broker"], cost: "freemium" },
  { name: "TradeZero", category: "broker", access: ["broker"], cost: "account" },
  { name: "TradeStation", category: "broker", access: ["broker", "api"], cost: "account", gateUse: "live adapter candidate (official API)" },
  { name: "Public", category: "broker", access: ["broker"], cost: "account" },
  { name: "Firstrade", category: "broker", access: ["broker"], cost: "account" },
  { name: "moomoo", category: "broker", access: ["broker", "api"], cost: "account" },
  { name: "Webull OTC Access", category: "broker", access: ["broker"], cost: "account" },
  // Algo / backtesting
  { name: "QuantConnect", category: "backtest", access: ["api", "mcp"], cost: "freemium", gateUse: "independent backtest cross-check" },
  { name: "LEAN", category: "backtest", access: ["api"], cost: "free" },
  { name: "Backtrader", category: "backtest", access: ["api"], cost: "free" },
  { name: "Composer", category: "backtest", access: ["browse"], cost: "freemium" },
  { name: "Portfolio123", category: "backtest", access: ["browse"], cost: "paid" },
  { name: "VectorBT", category: "backtest", access: ["api"], cost: "free" },
  { name: "Freqtrade", category: "backtest", access: ["api"], cost: "free" },
  { name: "TradingView Pine Script", category: "backtest", access: ["browse"], cost: "freemium" },
  { name: "MetaTrader 5 Strategy Tester", category: "backtest", access: ["browse"], cost: "free" },
  { name: "TradingView Paper + Bar Replay", category: "paper", access: ["browse"], cost: "free" },
  { name: "thinkorswim paperMoney", category: "paper", access: ["browse"], cost: "account" },
  // Institutional tracking
  { name: "WhaleWisdom", category: "13f", access: ["browse"], cost: "freemium" },
  { name: "Dataroma", category: "13f", access: ["browse"], cost: "free" },
  { name: "Insider Monkey", category: "13f", access: ["browse"], cost: "freemium" },
  { name: "SEC EDGAR 13F", category: "13f", access: ["api"], cost: "free", gateUse: "institutional holdings lane" },
  { name: "Lumida 13F Tracker", category: "13f", access: ["browse"], cost: "free" },
  { name: "ETF.com", category: "etf", access: ["browse"], cost: "free" },
  // OTC
  { name: "OTC Markets Group", category: "otc", access: ["browse"], cost: "free", gateUse: "pink-sheet tier + disclosure check" },
  { name: "FINRA OTC Data", category: "otc", access: ["api"], cost: "free", gateUse: "OTC volume for pink-sheet liquidity gate" },
  { name: "moomoo OTC Screener", category: "otc", access: ["browse"], cost: "account" },
];

export const machineReadable = () => SOURCES.filter((s) => s.access.some((a) => a !== "browse"));
export const liveAdapterCandidates = () => SOURCES.filter((s) => s.access.includes("broker") && s.access.includes("api"));
