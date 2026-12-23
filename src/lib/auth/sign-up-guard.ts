/**
 * Sign-up guard: blocks account creation unless the email is on the invite list.
 * Wired into Better Auth's user.create hook in server.ts, so it covers every
 * way an account can be created, including the Grok broker.
 */
import { isInvited } from "./invites.ts";

export const NOT_INVITED_MESSAGE = "This desk is invite-only. That email is not on the invite list.";

export function assertCanSignUp(email: string | null | undefined): void {
  if (!isInvited(email)) throw new Error(NOT_INVITED_MESSAGE);
}
