import { useState, type FormEvent } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { authClient, signOut } from "@/lib/auth/client";
import { safeNext } from "@/lib/auth/desk-access";
import { SignInButtons } from "@/lib/auth/gates";
import { useCurrentUserState } from "@/lib/auth/use-current-user";

export const Route = createFileRoute("/login")({
  validateSearch: (s: Record<string, unknown>): { next?: string; error?: string } => ({
    ...(typeof s.next === "string" ? { next: safeNext(s.next) } : {}),
    ...(typeof s.error === "string" ? { error: s.error } : {}),
  }),
  head: () => ({ meta: [{ title: "Sign in | SOPHIA Live Desk" }] }),
  component: LoginPage,
});

const field = "h-11 w-full rounded-md border border-border bg-surface-2 px-3 text-sm text-fg";

function LoginPage() {
  const { next, error } = Route.useSearch();
  const { user } = useCurrentUserState();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const blocked = error === "not_invited";

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMessage(null);
    try {
      const res = await authClient.signIn.email({ email: email.trim(), password });
      if (res.error) {
        setMessage(res.error.status === 429 ? "Too many tries. Wait a minute, then try again." : "That email and password did not match.");
        return;
      }
      // Full load on purpose: the server gate checks the new session before the desk is sent.
      window.location.assign(safeNext(next));
    } catch {
      setMessage("Sign-in could not be reached. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="grid min-h-dvh place-items-center px-4 py-10">
      <div className="w-full max-w-sm space-y-5 rounded-xl border border-border bg-surface p-6">
        <header>
          <h1 className="text-lg font-semibold">SOPHIA Live Desk</h1>
          <p className="mt-1 text-sm text-muted">Private paper-trading desk. Invited accounts only.</p>
        </header>
        {blocked ? (
          <div role="alert" className="space-y-2 rounded-md border border-warn/50 p-3 text-sm text-warn">
            <p>{user?.primaryEmail ?? "That account"} is not on the invite list.</p>
            <button type="button" className="underline underline-offset-4" onClick={() => void signOut("/login").catch(() => setMessage("Sign-out failed. Try again."))}>
              Sign out and use another account
            </button>
          </div>
        ) : null}
        <form onSubmit={(e) => void submit(e)} className="space-y-3">
          <label className="block space-y-1 text-xs text-muted">
            <span>Email</span>
            <input className={field} type="email" name="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} />
          </label>
          <label className="block space-y-1 text-xs text-muted">
            <span>Password</span>
            <input className={field} type="password" name="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
          </label>
          {message ? (
            <p role="alert" className="text-sm text-down">
              {message}
            </p>
          ) : null}
          <button type="submit" disabled={busy} className="h-11 w-full rounded-md bg-accent text-sm font-medium text-accent-fg disabled:opacity-60">
            {busy ? "Signing in…" : "Sign in"}
          </button>
        </form>
        <div className="space-y-2 border-t border-border pt-4">
          <p className="text-xs text-muted">Or use a linked account</p>
          <SignInButtons />
        </div>
        <a className="block text-xs text-muted underline-offset-4 hover:underline" href="/privacy.html">
          Privacy policy
        </a>
      </div>
    </main>
  );
}
