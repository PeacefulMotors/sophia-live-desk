import { RISK, type ConfluenceLatest, type OptionsIdea } from "./types";

/**
 * Research-only options sketch. Never a live order.
 * Agentic can theoretically trade debit spreads, but a $300 sleeve
 * cannot fund naked 100-share assignment. Ideas stay defined-risk.
 */
export function optionsIdea(c: ConfluenceLatest): OptionsIdea {
  const blocked = true as const;
  if (c.mas.stack === "bull" && c.components.trend > 0 && c.score >= 30) {
    const width = Math.max(1, Math.round(c.atr));
    return {
      structure: "Bull call debit spread",
      bias: "call",
      contracts: 1,
      widthHint: `Long ATM call / short call ~$${width} higher, same weekly expiry`,
      maxLossHint: `Max loss = debit paid, target ≤ ${usdCap()}. One contract only.`,
      note: "Research only. Live options stay locked until a full packet, post-event window, and explicit confirm in chat. Do not naked-long a $QQQ 100-delta.",
      liveBlocked: blocked,
    };
  }
  if (c.mas.stack === "bear" && c.components.trend < 0 && c.score <= -20) {
    const width = Math.max(1, Math.round(c.atr));
    return {
      structure: "Bear put debit spread",
      bias: "put",
      contracts: 1,
      widthHint: `Long ATM put / short put ~$${width} lower, same weekly expiry`,
      maxLossHint: `Max loss = debit paid, target ≤ ${usdCap()}. Defined risk — not a short call.`,
      note: "Research only. A put can be a win on a down day, but the sleeve does not auto-send options. Confirm in chat after the event lock.",
      liveBlocked: blocked,
    };
  }
  return {
    structure: "No options structure",
    bias: "none",
    contracts: 0,
    widthHint: "Wait for a stacked MA + confluence. Random premium is a donation.",
    maxLossHint: "Zero. Sitting out is a valid trade.",
    note: "Research Law: empty risk is refused. Debit spreads, calls, and puts stay ideas until the packet is complete.",
    liveBlocked: blocked,
  };
}

function usdCap() {
  return `$${RISK.maxNotional}`;
}
