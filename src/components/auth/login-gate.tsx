import type { ReactNode } from "react";
import { RedirectToSignIn, UserButton } from "@/lib/auth/gates";
import { useCurrentUserState } from "@/lib/auth/use-current-user";

/**
 * Client half of the login gate. src/start.ts already refused signed-out requests
 * on the server; this covers a session that ends while the desk is open and
 * client-side navigation. The desk renders while the session is still resolving
 * because the server only sends it to a signed-in viewer.
 */
export function LoginGate({ children }: { children: ReactNode }) {
  const { user, isPending } = useCurrentUserState();
  if (!isPending && !user) return <RedirectToSignIn />;
  return (
    <>
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-end gap-4 px-4 pt-3 text-xs text-muted sm:px-6">
        <a className="underline-offset-4 hover:underline" href="/privacy.html">
          Privacy
        </a>
        <UserButton />
      </div>
      {children}
    </>
  );
}
