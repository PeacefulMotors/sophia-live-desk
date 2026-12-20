// IBKR adapter for SOPHIA, via the IBKR Client Portal Web API (gateway or OAuth proxy).
// Server-only. Never import from client code.
//
// Env:
//   IBKR_GATEWAY_URL   e.g. https://localhost:5000/v1/api  (paper or live login decides the account type)
//   IBKR_ACCOUNT_ID    e.g. DU1234567 (paper accounts start with D)
//   IBKR_EXPECT_PAPER  "true" (default) refuses any account id not starting with D
//
// Order safety in this adapter:
//   - limit orders only, DAY, no retries, no splitting
//   - what-if preview first; refuses if IBKR's commission/margin/warn text says no
//   - any IBKR confirmation prompt is NOT auto-accepted: the order is refused with the text
//   - waits up to fillTimeoutMs for a full fill, then cancels and verifies the cancel
//   - partial fill at timeout is reported as an error with the filled qty (ledger must reconcile)
//   - account id must match the one in env on every call

import { parseOption } from "./accuracy.ts";
import type { BrokerAdapter, Fill, Mode, OrderIntent } from "./execution.ts";

export type Fetcher = (url: string, init?: { method?: string; body?: string; headers?: Record<string, string> }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

export type IbkrConfig = {
  baseUrl: string;
  accountId: string;
  mode: Mode;
  expectPaper: boolean;
  fetcher?: Fetcher;
  fillTimeoutMs?: number;
  pollMs?: number;
  sleep?: (ms: number) => Promise<void>;
  clock?: () => Date;
};

export function ibkrConfigFromEnv(mode: Mode, env: Record<string, string | undefined> = process.env): IbkrConfig | null {
  if (!env.IBKR_GATEWAY_URL || !env.IBKR_ACCOUNT_ID) return null;
  return { baseUrl: env.IBKR_GATEWAY_URL.replace(/\/$/, ""), accountId: env.IBKR_ACCOUNT_ID, mode, expectPaper: env.IBKR_EXPECT_PAPER !== "false" };
}

type Json = Record<string, unknown>;
const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];

export class IbkrBroker implements BrokerAdapter {
  name = "ibkr";
  mode: Mode;
  private c: Required<Omit<IbkrConfig, "fetcher">> & { fetcher: Fetcher };

  constructor(cfg: IbkrConfig) {
    if (cfg.expectPaper && !/^D/.test(cfg.accountId)) throw new Error(`IBKR account ${cfg.accountId} is not a paper account (IBKR_EXPECT_PAPER)`);
    if (cfg.mode === "LIVE" && cfg.expectPaper) throw new Error("LIVE mode requires IBKR_EXPECT_PAPER=false");
    this.mode = cfg.mode;
    this.c = {
      fetcher: cfg.fetcher ?? ((u, i) => fetch(u, i as RequestInit) as never),
      fillTimeoutMs: 30_000,
      pollMs: 1_000,
      sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
      clock: () => new Date(),
      ...cfg,
    } as never;
  }

  private async call(path: string, method = "GET", body?: unknown): Promise<unknown> {
    const r = await this.c.fetcher(this.c.baseUrl + path, {
      method,
      headers: { "content-type": "application/json", "user-agent": "sophia" },
      body: body == null ? undefined : JSON.stringify(body),
    });
    const data = await r.json().catch(() => null);
    if (!r.ok) throw new Error(`IBKR ${method} ${path} -> ${r.status} ${JSON.stringify(data)?.slice(0, 200)}`);
    return data;
  }

  async assertSession(): Promise<void> {
    const s = (await this.call("/iserver/auth/status", "POST")) as Json;
    if (!s?.authenticated || !s?.connected) throw new Error("IBKR session not authenticated — log in to the gateway");
    const accts = (await this.call("/iserver/accounts")) as Json;
    const list = (accts?.accounts as string[]) ?? [];
    if (!list.includes(this.c.accountId)) throw new Error(`IBKR account ${this.c.accountId} not in session accounts`);
  }

  /** Resolve a leg to an IBKR conid, verifying right/strike/expiry on the returned contract. */
  async conidFor(instrument: string): Promise<number> {
    const o = parseOption(instrument);
    const sym = o ? o.underlying : instrument.trim().toUpperCase();
    const found = (await this.call(`/iserver/secdef/search?symbol=${encodeURIComponent(sym)}&secType=STK`)) as Json[];
    const und = found?.find((x) => x.symbol === sym) ?? found?.[0];
    const uconid = Number(und?.conid);
    if (!uconid) throw new Error(`IBKR: no contract for ${sym}`);
    if (!o) return uconid;
    const [y, m, d] = o.expiry.split("-");
    const month = MONTHS[Number(m) - 1] + y.slice(2);
    const info = (await this.call(`/iserver/secdef/info?conid=${uconid}&sectype=OPT&month=${month}&strike=${o.strike}&right=${o.right}`)) as Json[];
    const want = `${y}${m}${d}`;
    const hit = info?.find((x) => String(x.maturityDate) === want && Number(x.strike) === o.strike && x.right === o.right);
    if (!hit) throw new Error(`IBKR: no exact contract for ${instrument} (expiry/strike/right mismatch)`);
    if (Number(hit.multiplier ?? 100) !== 100) throw new Error(`IBKR: ${instrument} multiplier ${hit.multiplier} (adjusted contract) — refused`);
    return Number(hit.conid);
  }

  private async buildOrder(intent: OrderIntent) {
    const conids = await Promise.all(intent.legs.map((l) => this.conidFor(l.instrument)));
    const single = intent.legs.length === 1;
    // IBKR combo: conidex "<spreadConid>;;;c1/r1,c2/-r2" — USD spread conid 28812380
    const side = single ? intent.legs[0].side : "BUY";
    const order: Json = {
      acctId: this.c.accountId,
      cOID: intent.id,
      orderType: "LMT",
      price: intent.limit,
      side,
      quantity: intent.qty,
      tif: "DAY",
      outsideRTH: false,
    };
    if (single) order.conid = conids[0];
    else order.conidex = `28812380;;;${intent.legs.map((l, i) => `${conids[i]}/${l.side === "BUY" ? l.ratio : -l.ratio}`).join(",")}`;
    return order;
  }

  /** What-if preview. Returns IBKR's warning text if any. */
  async preview(intent: OrderIntent): Promise<{ commission?: string; warn?: string; error?: string }> {
    const order = await this.buildOrder(intent);
    const r = (await this.call(`/iserver/account/${this.c.accountId}/orders/whatif`, "POST", { orders: [order] })) as Json;
    const amount = r?.amount as Json | undefined;
    return { commission: amount?.commission as string, warn: (r?.warn as string) || undefined, error: (r?.error as string) || undefined };
  }

  async submit(intent: OrderIntent): Promise<Fill> {
    if (intent.limit <= 0) throw new Error("IBKR: limit must be > 0");
    await this.assertSession();
    const pv = await this.preview(intent);
    if (pv.error) throw new Error(`IBKR preview refused: ${pv.error}`);
    if (pv.warn) throw new Error(`IBKR preview warning (not auto-accepted): ${pv.warn}`);

    const order = await this.buildOrder(intent);
    const placed = (await this.call(`/iserver/account/${this.c.accountId}/orders`, "POST", { orders: [order] })) as Json[];
    const first = placed?.[0] ?? {};
    if (first.id && first.message) {
      // IBKR wants a confirmation reply. SOPHIA never clicks "yes" on the owner's behalf.
      await this.call(`/iserver/reply/${first.id}`, "POST", { confirmed: false }).catch(() => undefined);
      throw new Error(`IBKR asked to confirm: ${(first.message as string[]).join(" | ")} — order NOT placed`);
    }
    const orderId = String(first.order_id ?? "");
    if (!orderId) throw new Error(`IBKR: no order id in response ${JSON.stringify(placed).slice(0, 200)}`);

    const deadline = this.c.clock().getTime() + this.c.fillTimeoutMs;
    let st: Json = {};
    while (this.c.clock().getTime() < deadline) {
      st = (await this.call(`/iserver/account/order/status/${orderId}`)) as Json;
      const status = String(st.order_status ?? "");
      if (status === "Filled") return this.toFill(intent, st);
      if (status === "Cancelled" || status === "Inactive" || status === "Rejected") throw new Error(`IBKR order ${orderId} ${status}`);
      await this.c.sleep(this.c.pollMs);
    }
    // timeout: cancel and verify
    await this.call(`/iserver/account/${this.c.accountId}/order/${orderId}`, "DELETE");
    const after = (await this.call(`/iserver/account/order/status/${orderId}`)) as Json;
    const filled = Number(after.cum_fill ?? after.filled_quantity ?? 0);
    if (after.order_status === "Filled") return this.toFill(intent, after);
    throw new Error(`IBKR order ${orderId} not filled in ${this.c.fillTimeoutMs / 1000}s — cancelled (status ${after.order_status}, filled ${filled}/${intent.qty}). Reconcile before next order.`);
  }

  private toFill(intent: OrderIntent, st: Json): Fill {
    const qty = Number(st.cum_fill ?? st.filled_quantity ?? intent.qty);
    if (qty !== intent.qty) throw new Error(`IBKR partial fill ${qty}/${intent.qty} — reconcile`);
    const px = Number(st.average_price ?? st.avg_price);
    if (!Number.isFinite(px)) throw new Error("IBKR fill without average price — reconcile");
    const mult = intent.legs[0].multiplier;
    const fees = Number(st.commission ?? 0) || 0;
    const cashOut = px * mult * qty + fees;
    return {
      intentId: intent.id,
      mode: this.mode,
      symbol: intent.symbol,
      qty,
      netPrice: px,
      fees: Math.round(fees * 100) / 100,
      cashOut: Math.round(cashOut * 100) / 100,
      maxLoss: Math.round((intent.card.maxLossPerUnit != null ? intent.card.maxLossPerUnit * qty : cashOut) * 100) / 100,
      time: this.c.clock().toISOString(),
      broker: `${this.name}:${this.c.accountId}:${st.order_id ?? ""}`,
    };
  }

  /** Broker truth for reconcile(). */
  async positions(): Promise<{ symbol: string; qty: number }[]> {
    const rows = (await this.call(`/portfolio/${this.c.accountId}/positions/0`)) as Json[];
    return (rows ?? []).map((p) => ({ symbol: String(p.contractDesc ?? p.ticker ?? ""), qty: Number(p.position ?? 0) }));
  }

  /** Kill switch: cancel every open order on the account. Returns ids cancelled. */
  async cancelAll(): Promise<string[]> {
    const r = (await this.call(`/iserver/account/orders?force=true`)) as Json;
    const open = ((r?.orders as Json[]) ?? []).filter((o) => !["Filled", "Cancelled", "Inactive"].includes(String(o.status)) && o.acct === this.c.accountId);
    const done: string[] = [];
    for (const o of open) {
      await this.call(`/iserver/account/${this.c.accountId}/order/${o.orderId}`, "DELETE");
      done.push(String(o.orderId));
    }
    return done;
  }
}
