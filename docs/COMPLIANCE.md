# SOPHIA data & content compliance

Goal: every data source SOPHIA touches is used under a license or terms that allow that use.
No copyrighted text, charts or research is copied into SOPHIA. Not legal advice; owner confirms each source's current terms.

## Rule set (applies to all code and agents, including TALOS/Grok/Claude)
1. Only sources marked **Allowed** below may be called from code.
2. No scraping of websites whose terms forbid it (Barchart, Morningstar, Seeking Alpha, TradingView, Zacks, SpotGamma, etc.). These stay **browse-only by the owner**.
3. No republishing: news articles, research, analyst notes and paid-site screenshots are never stored or shown in SOPHIA. Store links, headlines (short) and your own notes only.
4. Exchange market data is for the account holder's own, non-professional use. The SOPHIA site must be **private** (login or Netlify password) before it shows broker/exchange data. A public page showing real-time quotes is redistribution.
5. Respect rate limits and identify ourselves where required (SEC: descriptive User-Agent with contact email, ≤10 requests/second).
6. Keys and credentials live only in Netlify env vars. Never in code, Notion, chat or the browser.
7. Every recorded number keeps its source and timestamp (G7).

## Source status

| Source | How SOPHIA uses it | Status | Action |
|---|---|---|---|
| **IBKR** (Client Portal / Web API) | quotes, option chains, Greeks, orders, positions | **Allowed** — official API, your account and market-data subscriptions, personal non-professional use | Make IBKR the primary quote + chain source |
| **SEC EDGAR** | filings, 13F, Form 4 | **Allowed** — public data; fair-access policy | Use UA `SOPHIA (owner email)`, ≤10 req/s |
| **FRED** (St. Louis Fed) | macro series, rates | **Allowed** — free API key, attribute FRED | Add key in env |
| **BLS / BEA / Fed calendars** | CPI/NFP/FOMC dates for G2 | **Allowed** — US government public data | Prefer these over third-party calendars |
| **Alpaca market data** | optional 2nd quote source | **Allowed** with an Alpaca account under its data terms | Optional cross-check source |
| **Yahoo Finance** (`query1.finance.yahoo.com`) | charts, quotes (current code) | **Not licensed** — unofficial endpoint, no API agreement | Phase out; keep only as a dev fallback, never for orders, never shown on a public page |
| **Nasdaq.com** (`api.nasdaq.com`) | earnings calendar, quotes (current code) | **Not licensed** — internal site endpoint | Replace with Nasdaq Data Link (licensed) or SEC/company IR dates |
| **CNBC** (`quote.cnbc.com`) | quotes (current code) | **Not licensed** — internal endpoint | Remove |
| **Barchart Premier** | your own reading | **Browse only** — personal subscription; no scraping or automated pulls | Use Barchart OnDemand API only if licensed separately |
| **Robinhood** | positions (read) | **Owner use only** — no official public API for options orders | Read-only via your own exports; no orders |
| **Unusual Whales, Quant Data, GuruFocus** | flow/fundamentals | **Allowed only with a paid API plan** and within its terms | Enable per source after subscribing |
| All other sites in `src/lib/sophia/sources.ts` marked `browse` | owner research | **Browse only** | No code access |

## Current gaps found in the code (Dec 20 2026)
- `src/lib/market/yahoo.server.ts`, `nasdaq.server.ts`, `cnbc.server.ts`, `screener.server.ts` call unofficial endpoints and send a browser-like User-Agent. → Replace with IBKR (quotes/chains) + SEC/FRED/BLS (calendars, fundamentals). Until replaced: site private, never used for an order, never cited as G7 source of record.
- Live Netlify site `sophia-live-desk.netlify.app` is public and shows quotes. → Turn on Netlify password protection or SOPHIA login.
- Accuracy layer's second-source check should pair IBKR with a licensed second feed (Alpaca), not Yahoo.

## Enforcement in code (Dec 20, 2026)

`licensedFetch` throws `UnlicensedSourceError` for Yahoo, Nasdaq.com, CNBC, Barchart, TradingView, Morningstar,
Cboe web pages, MarketWatch and Stooq, and for any host not on the allowlist (Alpaca, SEC EDGAR, FRED, BLS,
Federal Reserve, Finnhub). `src/lib/market/sources.test.ts` proves it. This is a technical guard, not legal advice.
Confirm each provider's current terms before relying on it.

## Legacy sources restored (Dec 20, 2026, owner decision)

At the owner's request Yahoo, CNBC and the Nasdaq listing are back as FALLBACKS behind Alpaca. Their public terms
do not permit automated access, so they are labelled "(legacy)" in the UI and carry a terms risk the owner has accepted.
They do not go through `licensedFetch` (which still blocks them if called through it). Turn them all off with
`SOPHIA_LEGACY_SOURCES=off` in Netlify. Replace them with licensed feeds as soon as one is found.
Option chains now merge Alpaca and Yahoo for the same expiry: union of strikes, tighter spread wins, open interest
filled from either, strikes whose mids disagree by more than 25% are dropped.
