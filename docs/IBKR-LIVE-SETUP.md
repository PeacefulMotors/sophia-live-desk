# SOPHIA × IBKR — setup and live checklist

## What's in the code
- `src/lib/sophia/engine/ibkr.server.ts` — IBKR Client Portal Web API adapter (server only).
  Limit orders only, what-if preview first, never auto-accepts an IBKR confirmation prompt,
  cancels and reports any order not filled in 30s, refuses partial fills until reconciled,
  verifies the exact contract (expiry, strike, call/put, 100 multiplier) before ordering,
  `cancelAll()` kill switch, `positions()` for broker-truth reconcile.
- `src/lib/sophia/engine/accuracy.ts` — checks every number before an order:
  contract identity, premium units, crossed/locked/stale/wide quotes, two-source price agreement
  (underlying within 0.5%, each leg within 3%), feed delta vs Black-Scholes, put-call parity,
  no naked shorts, independent max-loss recompute vs the builder's number.
- `execute()` now has an `accuracy` stage. A failed report blocks paper and live;
  LIVE is refused without a report.

## Owner steps (in order)
1. IBKR: confirm options trading permission; log in to the **paper** account.
2. Run the IBKR Client Portal Gateway (or IBKR's OAuth Web API) where the server can reach it.
3. In Netlify env vars (never in chat or code): `IBKR_GATEWAY_URL`, `IBKR_ACCOUNT_ID` (paper, starts with D),
   `IBKR_EXPECT_PAPER=true`, `SOPHIA_API_KEY`, `SOPHIA_OWNER_SECRET`.
4. Link this GitHub repo to the Netlify site so merges deploy.
5. Paper run on IBKR paper until 10 consecutive fills at execution score 7+.
6. Only then: `IBKR_EXPECT_PAPER=false`, live account id, `SOPHIA_LIVE_ENABLED=true`, small size.

## Still to build before live
- Server-side ledger in Supabase (order route still refuses LIVE because the ledger is caller-supplied).
- Second quote source wired into `verifyAccuracy` (IBKR snapshot + Barchart/Yahoo).
- Order route + /sophia screen using `IbkrBroker` and the accuracy report.
