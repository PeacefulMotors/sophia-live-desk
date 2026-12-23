/**
 * Who can reach what on the desk. Pure policy, enforced for every request by the
 * global middleware in src/start.ts.
 *
 * Deny by default: a path is private unless it is listed here, so a new route is
 * behind the login the moment it is created.
 */
export const LOGIN_PATH = "/login";

const PUBLIC_PATHS = new Set([LOGIN_PATH, "/privacy.html", "/auth/popup", "/favicon.svg", "/favicon.ico", "/robots.txt"]);
const PUBLIC_PREFIXES = ["/api/auth/", "/__grok/", "/assets/"];

/** POST-only TALOS routes that check x-sophia-key themselves and refuse without it. */
const SELF_KEYED = new Set(["/api/sophia/review", "/api/sophia/order"]);
/** Read-only routes that take a desk session or a valid x-sophia-key. */
const SESSION_OR_KEY = new Set(["/api/sophia/find", "/api/sophia/desk"]);

export type DeskAccessInput = {
  method: string;
  pathname: string;
  search?: string;
  /** True only when x-sophia-key matched SOPHIA_API_KEY. */
  serviceKeyValid: boolean;
  /** Null when signed out. */
  user: { invited: boolean } | null;
};

export type DeskAccessDecision =
  | { action: "allow" }
  | { action: "redirect"; to: string }
  | { action: "deny"; status: 401 | 403; error: string };

export function isPublicPath(pathname: string): boolean {
  return PUBLIC_PATHS.has(pathname) || PUBLIC_PREFIXES.some((p) => pathname.startsWith(p));
}

/** True when the request can be settled without looking up a session. */
export function skipsSession(input: Omit<DeskAccessInput, "user">): boolean {
  if (isPublicPath(input.pathname)) return true;
  if (input.method === "POST" && SELF_KEYED.has(input.pathname)) return true;
  return input.serviceKeyValid && input.method === "GET" && SESSION_OR_KEY.has(input.pathname);
}

const isDataPath = (pathname: string) => /^\/(api|_serverfn)(\/|$)/i.test(pathname);

/** Only same-site paths survive, so ?next= cannot send anyone to another site. */
export function safeNext(next: unknown): string {
  if (typeof next !== "string" || !/^\/(?![/\\])/.test(next) || next.includes("\\") || [...next].some((c) => c < " ")) return "/";
  return next.toLowerCase().startsWith(LOGIN_PATH) ? "/" : next;
}

export function decideDeskAccess(input: DeskAccessInput): DeskAccessDecision {
  if (skipsSession(input)) return { action: "allow" };
  if (input.user?.invited) return { action: "allow" };
  if (isDataPath(input.pathname) || (input.method !== "GET" && input.method !== "HEAD")) {
    return input.user
      ? { action: "deny", status: 403, error: "not invited" }
      : { action: "deny", status: 401, error: "sign in required" };
  }
  if (input.user) return { action: "redirect", to: `${LOGIN_PATH}?error=not_invited` };
  const next = safeNext(input.pathname + (input.search ?? ""));
  return { action: "redirect", to: next === "/" ? LOGIN_PATH : `${LOGIN_PATH}?next=${encodeURIComponent(next)}` };
}
