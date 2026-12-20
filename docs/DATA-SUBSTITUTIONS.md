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

---

## Implemented (Dec 20, 2026): licensed free sources are now wired in

The scraped Yahoo, CNBC and Nasdaq modules are deleted. Every outbound market-data call now goes through
`src/lib/market/licensed.ts`, which refuses any host that is not on the allowlist, rate-limits each source,
and sends an honest User-Agent.

| Need | Source | Cost | Notes |
|---|---|---|---|
| Quotes, bars, volume | Alpaca Market Data | Free | Real-time IEX feed, personal use. IEX volume is a fraction of consolidated volume, so liquidity ranks are relative. |
| Options chain (scan) | Alpaca options (indicative) + contracts API for open interest | Free | Indicative quotes. Scan only. The order path re-checks with IBKR. |
| 10Y yield | FRED `DGS10` | Free key | Set `FRED_API_KEY`. |
| FOMC / CPI / jobs dates | Fed and BLS published schedules, `src/lib/market/schedule.ts` | Free | Covers through 2027-07-02. `calendarCoverage()` warns before it runs out. |
| Last earnings release | SEC EDGAR 8-K Item 2.02 | Free | Past events only. Needs `SOPHIA_CONTACT_EMAIL`. |
| Second price source | IBKR quote, checked at order time | Account | The scan path has one licensed feed, so G7 stays FLAG until IBKR confirms. |

Not available free and legal: live cash indices (SPX, VIX, DXY, DJI, RUT, COMP, SOX). They show the last saved
snapshot labelled `snapshot` and are never presented as live.

Env vars (Netlify only): `ALPACA_KEY_ID`, `ALPACA_SECRET_KEY`, `SOPHIA_CONTACT_EMAIL`, `FRED_API_KEY`.

Not yet tested against live endpoints: the Alpaca response shapes are covered by fake-fetch tests built from the docs.
Run one real call with your keys before trusting a scan.

## Seeding from FinViz, TradingView, Barchart (and anything else)

Those sites are back in the source registry as they were. They have no connected machine feed (no API without a paid
plan, and no login is ever handed to SOPHIA), so you seed from files you export yourself:

    node --experimental-strip-types scripts/seed-import.ts finviz.csv tradingview.txt barchart.csv

Accepts FinViz screener CSV (Ticker column), Barchart watchlist CSV (Symbol column), TradingView watchlist export,
or any plain list of tickers. It rewrites `src/lib/sophia/seeded.ts`, which feeds the scan universe.

## Unusual Whales, Quant Data, other options sources (Dec 20, 2026)

- **Unusual Whales**: wired (`src/lib/market/uw.server.ts`). Needs a paid API key in `UNUSUAL_WHALES_API_KEY`; personal use, no redistribution. Flow leaders are added to every market scan and each finding gets a `flow` block (bias, premium, agrees). Endpoint shapes not yet tested live. UW also has an official MCP server you can add to Claude directly.
- **Quant Data**: no official API. The only MCP is unofficial and reverse-engineered from their web app, so it is not wired into SOPHIA. Use it yourself in Claude, or export from Quant Data and seed with scripts/seed-import.ts.
- **FlashAlpha**: free tier (5 calls/day) for GEX/greeks; allowlisted, not wired (too few calls for a scan).
