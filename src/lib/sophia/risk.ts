import { LIQUID_ETFS, RISK, type ConfluenceLatest, type RuntimeMode } from "./types";

export function sizeTrade(
  c: ConfluenceLatest,
  equity: number,
  cash: number,
  openCount: number,
  dailyPnl: number,
  mode: RuntimeMode,
) {
  const riskBudget = Math.min(equity * RISK.riskPct, RISK.maxRiskDollars);
  const stopDist = Math.max(c.atr * RISK.atrStopMult, c.last * 0.004);
  const rawShares = stopDist > 0 ? riskBudget / stopDist : 0;
  let notional = Math.min(rawShares * c.last, RISK.maxNotional, Math.max(0, cash));
  notional = Math.floor(notional * 100) / 100;
  const shares = c.last > 0 ? Math.floor((notional / c.last) * 1e6) / 1e6 : 0;
  const stop = Math.round((c.last - stopDist) * 100) / 100;
  const target = Math.round((c.last + c.atr * RISK.atrTargetMult) * 100) / 100;

  let blocked = false;
  let blockReason: string | undefined;

  if (mode === "PAUSED") {
    blocked = true;
    blockReason = "Kill switch is on.";
  } else if (openCount >= RISK.maxPositions) {
    blocked = true;
    blockReason = `Max ${RISK.maxPositions} open positions.`;
  } else if (dailyPnl <= -RISK.maxDailyLoss) {
    blocked = true;
    blockReason = `Daily-loss circuit ($${RISK.maxDailyLoss}) is tripped.`;
  } else if (notional < RISK.minNotional || shares <= 0) {
    blocked = true;
    blockReason = `Sized notional $${notional.toFixed(2)} is below the $${RISK.minNotional} floor.`;
  } else if (c.signal === "SHORT_SETUP") {
    blocked = true;
    blockReason = "Sleeve is long-only. Shorts stay research-only.";
  }

  return { riskBudget, stop, target, shares, notional, blocked, blockReason };
}

export function isLiquid(symbol: string) {
  return LIQUID_ETFS.has(symbol);
}
