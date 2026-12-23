/**
 * Local email/password sign-in (this app's Better Auth DB, not the broker).
 *
 * ENABLED Dec 23 2026: Frederick's personal desk login. Sign in with
 * authClient.signIn.email from @/lib/auth/client.
 *
 * Public sign-up is OFF. This app does not verify email addresses, so an open
 * sign-up form would let a stranger claim an invited address first. Accounts are
 * created with `npm run seed:owner` instead.
 */
export const emailAndPasswordEnabled = true;

export const emailAndPasswordOptions = {
  enabled: emailAndPasswordEnabled,
  disableSignUp: true,
  minPasswordLength: 12,
};
