# Paper to autonomous

Status on Dec 23 2026: **locked, paper only.** Nothing in this file turns anything on. No live switch was flipped and no broker was touched when it was written.

## The path

All three are required, in any order, before anyone changes code or settings.

1. **Paper streak.** TALOS logs 10 paper fills in a row that each score 7 or better (`PAPER_UNLOCK` and `GATE_THRESHOLD` in `src/lib/sophia/engine/`). One rejected order or one low score resets the streak.
2. **Written authorization.** Frederick says in chat, in plain words, that he authorizes autonomous trading, and names the account, the dollar limit per position and the number of open positions allowed.
3. **Robinhood setting.** Frederick turns off manual trade approval himself in the Robinhood app. No agent does this for him.

## Why those steps alone do not unlock it

The code disagrees with step 3 today, on purpose:

| What the path says | What the code does |
|---|---|
| Turn trade approval off | `execution.ts` refuses every LIVE order unless `humanMustApprove` is **on** |
| TALOS trades by itself | Every LIVE order needs its own owner approval, signed for that exact order and valid for 5 minutes |
| Streak reached | `/api/sophia/order` refuses LIVE outright, because the streak it is sent comes from the caller and there is no ledger on the server to check it against |
| Broker connected | No live broker adapter ships in this repo |
| Live allowed | `SOPHIA_LIVE_ENABLED` is not `true` |

So after the three steps an order would still be refused. That is the intended result until the work below is done and reviewed.

## Work needed before a live order is possible

1. A server-side paper ledger, so the streak is measured and not claimed.
2. A broker adapter for an account and an order type the broker officially supports for automated use. Confirm this with the broker first, options especially.
3. A decision by Frederick, in writing: keep approval of every order, or replace it. Replacing it means changing the `humanMustApprove` gate in `execution.ts` and its tests, plus hard limits in its place: dollars per order, open positions, daily loss, and a kill switch.
4. Only then, `SOPHIA_LIVE_ENABLED=true` in the host settings, set by Frederick.

Keeping the approval of every order is the safer choice, and it needs no change to the gate.
