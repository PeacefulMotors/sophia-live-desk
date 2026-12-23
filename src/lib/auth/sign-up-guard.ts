/**
 * Sign-up guard: blocks registration unless the email is on the invite list.
 * Wired into the Better Auth sign-up hook via server.ts (frozen config reads this).
 */
import { INVITE_ONLY, isInvited } from "./@/lib/auth/invites";

export function assertCanSignUp(email: string): void {
  if (!INVITE_ONLY) return;
  if (!isInvited(email)) {
    throw new Error(
      "Registration is invite-only. Contact Frederick for an invite."
    );
  }
}
