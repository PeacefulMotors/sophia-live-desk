# SOPHIA data substitutions (replacing unlicensed sources)

IBKR is connected and returns REALTIME data (verified Dec 20 2026). It becomes the primary source.

| Was (unlicensed) | Replace with | Notes |
|---|---|---|
| Yahoo quotes / charts | **IBKR** price snapshot + price history | real-time via your market-data subscriptions |
| Yahoo / Nasdaq option data | **IBKR** option chain + greeks + IV + OI + volume + IV percentile | exact contracts, 100 multiplier verified |
| Nasdaq earnings calendar | **SEC EDGAR** 8-K / company IR pages (link only) | no scraping of site-internal endpoints |
| CNBC quotes | remove | redundant once IBKR is primary |
| Screener (Nasdaq/Yahoo) | **IBKR** screeners (preview/saved) | funnel: IBKR screen -> deep scan -> chains |
| 2nd quote source for accuracy check | **Alpaca** market data (free IEX feed with account) | keep a *licensed* second feed; Tiingo/Polygon/Finnhub also fine with API key |
| Macro / FOMC / CPI / NFP dates (G2) | **FRED**, **BLS**, **Federal Reserve** calendar | US gov public data |
| Fundamentals / 13F / Form 4 | **SEC EDGAR** (UA with owner email, <=10 req/s) | free, public |
| GEX / max pain / walls | **computed in SOPHIA** from IBKR chain OI + gamma | own calculation, no third-party feed |
| Barchart / TradingView / Morningstar etc. | owner reads manually | never scraped; links and own notes only |

Build order: (1) IBKR market-data adapter behind the same interface the Yahoo module exposes,
(2) swap callers, (3) delete yahoo/nasdaq/cnbc modules, (4) add Alpaca second source to verifyAccuracy.
