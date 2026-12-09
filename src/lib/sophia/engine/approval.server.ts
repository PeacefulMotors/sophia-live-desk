// Server-only: HMAC owner approval for LIVE orders. Never import from browser code.
import { createHmac, timingSafeEqual } from "node:crypto";
import { APPROVAL_TTL_MS, approvalPayload, type OrderIntent } from "./execution.ts";

export function signApproval(payload: string, secret: string) {
  return createHmac("sha256", secret).update(payload).digest("hex");
}

/** token format: "<expiresAtMs>.<hexsig>" */
export function verifyApproval(intent: OrderIntent, secret: string | undefined, now: number): string | null {
  if (!secret || secret.length < 32) return "SOPHIA_OWNER_SECRET not set (min 32 chars)";
  if (!intent.approval) return "no owner approval token";
  const [expStr, sig] = intent.approval.split(".");
  const exp = Number(expStr);
  if (!Number.isFinite(exp) || !sig) return "malformed approval token";
  if (now > exp) return "approval expired";
  if (exp - now > APPROVAL_TTL_MS) return "approval window too long";
  const want = Buffer.from(signApproval(approvalPayload(intent, exp), secret), "hex");
  const got = Buffer.from(sig, "hex");
  if (want.length !== got.length || !timingSafeEqual(want, got)) return "approval signature does not match this exact order";
  return null;
}

