import { createCsrfMiddleware, createMiddleware, createStart } from "@tanstack/react-start";
import { decideDeskAccess, skipsSession } from "@/lib/auth/desk-access";

// A custom start file replaces TanStack's built-in CSRF default, so it is restated here.
const csrf = createCsrfMiddleware({ filter: (ctx) => ctx.handlerType === "serverFn" });

/**
 * The login gate. Runs before every page, API route and server function, so the
 * desk is unreachable without a session no matter how the request arrives.
 */
const deskGate = createMiddleware({ type: "request" }).server(async ({ next, request }) => {
  const { serviceKeyValid } = await import("@/lib/sophia/service-key");
  const url = new URL(request.url);
  const base = {
    method: request.method,
    pathname: url.pathname,
    search: url.search,
    serviceKeyValid: serviceKeyValid(request.headers),
  };
  let user: { invited: boolean } | null = null;
  if (!skipsSession(base)) {
    try {
      const [{ auth }, { isInvited }] = await Promise.all([import("@/lib/auth/server"), import("@/lib/auth/invites")]);
      const session = await auth.api.getSession({ headers: request.headers });
      if (session?.user) user = { invited: isInvited(session.user.email) };
    } catch (err) {
      // Fail closed: an unreachable auth database means signed out, never signed in.
      console.error("[desk-gate] session lookup failed", err);
    }
  }
  const decision = decideDeskAccess({ ...base, user });
  if (decision.action === "allow") return next();
  if (decision.action === "redirect") {
    return new Response(null, { status: 302, headers: { location: decision.to, "cache-control": "no-store" } });
  }
  return Response.json({ error: decision.error }, { status: decision.status, headers: { "cache-control": "no-store" } });
});

export const startInstance = createStart(() => ({ requestMiddleware: [csrf, deskGate] }));
