import { sessionState, autopilotOpen, liveWindowOpen } from "./session";
import { isLiquid, sizeTrade } from "./risk";
import { isCashIndex } from "@/lib/market/symbols";
import type { ConfluenceLatest, DecisionTicket, ParentTape, RuntimeMode } from "./types";
import { PARAMS } from "./confluence";
import { optionsIdea } from "./options-research";
import { CRYPTO_NAMES, CRYPTO_PARENT, CRYPTO_SPOT } from "./universe";

function ticketId(symbol: string) {
  return `${symbol}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

const CRYPTO_SET = new Set<string>(CRYPTO_NAMES);
const SPOT_SET = new Set<string>(CRYPTO_SPOT);

export function decide(
  c: ConfluenceLatest,
  equity: number,
  cash: number,
  openCount: number,
  dailyPnl: number,
  mode: RuntimeMode,
  parent?: ParentTape | null,
): DecisionTicket {
  const session = sessionState();
  const size = sizeTrade(c, equity, cash, openCount, dailyPnl, mode);
  const reasons: string[] = [];
  const gaps: string[] = [
    "No independent second source (Barchart Premier / TradingView) confirmed in this run — Yahoo + CNBC + Nasdaq public tape is fused instead.",
    "No earnings/event calendar row attached to this packet.",
    "Broker quote vs public last not dual-reconciled at fill time.",
    "Spread / NBBO quality not proven for a live send.",
  ];

  let decision: DecisionTicket["decision"] = "ABSTAIN";
  const macd = c.ind.macd;
  const rsi = c.ind.rsi;
  const isCrypto = CRYPTO_SET.has(c.symbol);
  const isParentEtf = c.symbol === CRYPTO_PARENT;
  const isSpot = SPOT_SET.has(c.symbol);
  const parentOk =
    !isCrypto ||
    isParentEtf ||
    (parent != null && parent.macdHist > 0 && parent.fastVsSlow === "bull");

  reasons.push(
    `MACD ${macd.hist >= 0 ? "hist +" : "hist "}${macd.hist} ${macd.slope} · line ${macd.line} / sig ${macd.signal}. RSI ${rsi}. Stoch ${c.ind.stochK}/${c.ind.stochD} ${c.ind.stochCross} ${c.ind.stochZone}. StochRSI ${c.ind.stochRsi}. %R ${c.ind.willR}. CCI ${c.ind.cci}. ADX ${c.ind.adx}. BB ${c.ind.bbPct}% · ATR ${c.ind.atrPct}%. VWAP ${c.ind.vwap} (${c.ind.vwapVsPct > 0 ? "+" : ""}${c.ind.vwapVsPct}%). OBV ${c.ind.obv}. Pivot S1 ${c.ind.pivotS1} / PP ${c.ind.pivotPp} / R1 ${c.ind.pivotR1}. 1h 9/21 ${c.mas.hourFastVsSlow}.`,
  );
  reasons.push(
    `MAs EMA20 ${c.mas.ema20} / EMA50 ${c.mas.ema50} / EMA200 ${c.mas.ema200} (${c.mas.stack}). SMA20 ${c.mas.sma20}. 5m 9/21 ${c.mas.intraFastVsSlow}.`,
  );

  if (mode === "PAUSED") {
    reasons.push("Kill switch PAUSED — research only.");
  } else if (isCashIndex(c.symbol) || isSpot) {
    reasons.push(
      isSpot
        ? "Spot BTC is context only. Paper IBIT (the spot ETF), not BTC-USD. This desk does not send crypto to Robinhood."
        : "Cash index — context only. Trade the ETF, not the index print.",
    );
  } else if (c.signal === "SHORT_SETUP") {
    reasons.push("Short setup ignored on equity. Learning sleeve is long-only. Put debit is research-only.");
  } else if (c.score < 20 && c.score > -20) {
    reasons.push(`Score ${c.score} is noise. No edge claimed.`);
  } else if (PARAMS.requireVolume && c.components.rvol < PARAMS.rvolMin && c.signal !== "LONG_SETUP") {
    reasons.push(`Relative volume ${c.components.rvol.toFixed(2)} is below ${PARAMS.rvolMin}.`);
  }

  if (session.eventLock && !liveWindowOpen()) {
    reasons.push(session.eventNote ?? "Event circuit is on for LIVE.");
  }

  if (c.mas.fastVsSlow === "bear") {
    reasons.push(`Daily stack is bearish (EMA20 ${c.mas.ema20} vs EMA50 ${c.mas.ema50}). Longs wait.`);
  }

  if (macd.hist < 0) {
    reasons.push("MACD histogram is negative. Long paper waits for a recross.");
  }

  if (rsi >= 75) {
    reasons.push(`RSI ${rsi} is stretched. Do not chase.`);
  }

  if (c.ind.stochZone === "oversold" && c.ind.stochCross === "bull") {
    reasons.push("Stoch K is turning up through D from oversold. That is a watch on the test of the low — not a chase.");
  } else if (c.ind.stochZone === "overbought") {
    reasons.push(`Stoch ${c.ind.stochK} is overbought. The high is being tested. Do not chase it.`);
  }

  if (isCrypto && !isParentEtf && !parentOk) {
    reasons.push(
      `Parent ${CRYPTO_PARENT} MACD hist ${parent ? parent.macdHist : "n/a"} is not a confirmed recross. ${c.symbol} is a BTC proxy — wait on the spot ETF. Do not buy MSTR/COIN because Bitcoin “looks like 200k.”`,
    );
  }

  const longBias = c.score >= PARAMS.thrLong && c.components.trend > 0 && c.mas.fastVsSlow === "bull";
  const setup = (c.signal === "LONG_SETUP" || longBias) && !isCashIndex(c.symbol) && !isSpot;

  if (setup && !reasons.some((r) => r.startsWith("Kill"))) {
    if (!isLiquid(c.symbol)) {
      reasons.push("Single name stays WATCH. Autopilot only sizes liquid ETFs.");
      decision = "WATCH";
    } else if (session.eventLock && session.phase === "open" && !liveWindowOpen()) {
      decision = "WATCH";
      reasons.push("Confluence is constructive. LIVE locked through the CPI window. Paper may still probe.");
    } else if (c.regime === "HIGH VOL") {
      decision = "WATCH";
      reasons.push("HIGH VOL regime — do not chase. Fade/wait is the playbook.");
    } else if (session.phase === "preopen") {
      decision = "WATCH";
      reasons.push("Pre-open. Plan is written. Paper probe allowed on liquid ETFs; no live send.");
    } else if (session.phase !== "open") {
      decision = "WATCH";
      reasons.push("Outside regular hours — research only.");
    } else {
      decision = "WATCH";
      reasons.push(
        "Confluence is constructive on a liquid ETF. Research Law still blocks TRADE_ELIGIBLE until a full packet exists.",
      );
    }
  }

  if (decision === "ABSTAIN" && reasons.length <= 2) {
    reasons.push("No long setup. SOPHIA refuses empty risk.");
  }

  if (c.wave) {
    reasons.push(c.wave.note);
  }

  const maDailyOk = c.mas.fastVsSlow === "bull";
  const maOk = maDailyOk && (c.mas.intraFastVsSlow === "bull" || !c.mas.ema9_5m);
  const macdOk = macd.hist > 0;
  const macdSchool = macd.hist > 0 || (macd.slope === "up" && macd.hist > -0.25);
  const rsiOk = rsi < 75;
  const adxOk = c.ind.adx >= 10;
  const chasingHigh = Boolean(c.wave && c.wave.locWeek >= 0.9 && rsi >= 68);
  const testingLow = Boolean(c.wave && (c.wave.locWeek <= 0.2 || c.wave.phase === "testing_low") && c.wave.leg !== "down");
  const oversoldTurn =
    c.ind.stochZone === "oversold" &&
    c.ind.stochCross === "bull" &&
    macd.slope === "up" &&
    rsi < 55 &&
    (c.ind.stochRsi ?? 100) <= 40 &&
    (c.ind.willR ?? 0) <= -70;
  const schoolScore = testingLow || oversoldTurn ? 12 : 22;
  const notCryptoProxy = !isCrypto && !isSpot;
  const etfProbe =
    !size.blocked &&
    mode === "PAPER" &&
    isLiquid(c.symbol) &&
    autopilotOpen() &&
    c.score >= schoolScore &&
    c.components.trend >= 0 &&
    maOk &&
    macdOk &&
    rsiOk &&
    adxOk &&
    c.regime !== "HIGH VOL" &&
    !chasingHigh &&
    !isSpot &&
    !isCashIndex(c.symbol) &&
    (!isCrypto || (isParentEtf && macdOk));
  const dipProbe =
    !etfProbe &&
    notCryptoProxy &&
    isLiquid(c.symbol) &&
    mode === "PAPER" &&
    autopilotOpen() &&
    !size.blocked &&
    !chasingHigh &&
    c.regime !== "HIGH VOL" &&
    !isCashIndex(c.symbol) &&
    oversoldTurn;
  const schoolProbe =
    !etfProbe &&
    !dipProbe &&
    !size.blocked &&
    mode === "PAPER" &&
    isLiquid(c.symbol) &&
    autopilotOpen() &&
    notCryptoProxy &&
    !isCashIndex(c.symbol) &&
    c.regime !== "HIGH VOL" &&
    !chasingHigh &&
    macdSchool &&
    rsi < 78 &&
    c.score >= 12 &&
    (maDailyOk || testingLow || oversoldTurn);
  const singleProbe =
    !size.blocked &&
    mode === "PAPER" &&
    !isLiquid(c.symbol) &&
    !isCashIndex(c.symbol) &&
    !isSpot &&
    autopilotOpen() &&
    c.score >= 55 &&
    c.components.trend >= 0 &&
    maOk &&
    macdOk &&
    rsi < 70 &&
    c.regime !== "HIGH VOL" &&
    !chasingHigh &&
    c.last >= 8 &&
    c.last <= 150 &&
    parentOk;
  const paperProbeAllowed = etfProbe || dipProbe || schoolProbe || singleProbe;
  if (paperProbeAllowed && decision === "ABSTAIN") decision = "WATCH";

  if (chasingHigh) {
    reasons.push(
      "PAPER SCHOOL: testing a stretched week high. That is the chase. Sit on hands and wait for the test of the low. Live would refuse this even harder.",
    );
  }

  if (etfProbe) {
    reasons.push(
      testingLow
        ? `Paper school ${session.paperSlot}: testing the week low on an up-leg. This is the wavelength buy. Autopilot may size it. Not a live order.`
        : session.phase === "preopen"
          ? "Pre-open paper probe allowed: liquid ETF, bull MAs, MACD hist > 0, not chasing the high. Not a live order. Not a CPI bet."
          : isParentEtf
            ? "Paper probe is allowed at sleeve caps. IBIT is the only crypto name autopilot may size. Daily + 5m MAs agree, MACD hist positive. Not a live order."
            : `Paper school ${session.paperSlot}: liquid ETF, bull MAs, MACD hist positive. Not a live order.`,
    );
  } else if (dipProbe) {
    reasons.push(
      `Paper dip ${session.paperSlot}: stoch turning up from oversold, %R washed out, MACD slope up. Test of the low. Autopilot may size this liquid ETF. Not a live order.`,
    );
  } else if (schoolProbe) {
    reasons.push(
      `Paper school ${session.paperSlot} practice fill: daily stack is bull and MACD is not dead. Live would still pass. Not a live order.`,
    );
  } else if (singleProbe) {
    reasons.push(
      isCrypto
        ? `Single-name crypto proxy paper probe is allowed — you press it. Parent ${CRYPTO_PARENT} MACD confirmed. Autopilot still only sizes IBIT. Not a live order.`
        : "Single-name paper probe is allowed at sleeve caps — you press it. Autopilot still only sizes liquid ETFs. Not a live order.",
    );
  } else if (decision !== "ABSTAIN" && !autopilotOpen()) {
    reasons.push("Paper school waits for the 4:00 ET tape through the cash close. Weekend is review-only.");
  } else if (decision !== "ABSTAIN" && !isLiquid(c.symbol)) {
    reasons.push("Single name stays WATCH. Autopilot does not size it. Manual paper probe needs score ≥ 55, bull MAs, MACD hist > 0, last $8–$150, and for BTC proxies a confirmed IBIT recross.");
  } else if (decision !== "ABSTAIN" && !maOk) {
    reasons.push(`MAs not aligned for a probe (daily ${c.mas.fastVsSlow}, 5m ${c.mas.intraFastVsSlow}). Wave still has to test both sides — wait.`);
  } else if (decision !== "ABSTAIN" && !macdOk) {
    reasons.push("MACD histogram is not positive. Probe waits for the recross. That is the wavelength, not a skipped day.");
  }

  return {
    id: ticketId(c.symbol),
    symbol: c.symbol,
    decision,
    reasons,
    gaps,
    confluence: c,
    size,
    options: optionsIdea(c),
    paperProbeAllowed,
    liveBlocked: true,
    createdAt: new Date().toISOString(),
  };
}
