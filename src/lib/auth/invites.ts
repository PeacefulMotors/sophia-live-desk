/**
 * Invite-only access control for SOPHIA Live Desk.
 * Public sign-up is disabled. Only emails on the invite list can register.
 * Frederick adds invites by pushing to this file or via the Ops tab.
 *
 * Last updated: 2026-12-23
 */
export const INVITE_ONLY = true;

/** Emails allowed to create an account. Add one line per person. */
export const INVITED_EMAILS: string[] = [
  "frederickm@peacefulmotors.com", // owner
];

export function isInvited(email: string): boolean {
  return INVITED_EMAILS.includes(email.trim().toLowerCase());
}
