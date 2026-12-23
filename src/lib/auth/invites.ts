/**
 * Invite-only access control for SOPHIA Live Desk.
 * Only emails on this list can hold an account or open the desk, whichever way
 * they sign in (email and password, or the Grok broker).
 *
 * Add people here, or with the INVITED_EMAILS env var (comma separated).
 * OWNER_EMAIL is always invited.
 */
export const INVITE_ONLY = true;

/** Emails allowed to hold an account. Add one line per person. */
export const INVITED_EMAILS: string[] = [
  "frederickm@peacefulmotors.com", // owner
];

const clean = (email: string) => email.trim().toLowerCase();

export function isInvited(
  email: string | null | undefined,
  env: Record<string, string | undefined> = process.env,
): boolean {
  if (!INVITE_ONLY) return true;
  if (!email) return false;
  const extra = [env.OWNER_EMAIL ?? "", ...(env.INVITED_EMAILS ?? "").split(",")];
  return [...INVITED_EMAILS, ...extra].map(clean).filter(Boolean).includes(clean(email));
}
