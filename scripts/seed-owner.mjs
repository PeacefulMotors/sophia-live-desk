#!/usr/bin/env node
/**
 * Create the owner's email/password login. Safe to run twice.
 *
 *   DATABASE_URL=... OWNER_EMAIL=... OWNER_PASSWORD=... npm run seed:owner
 *
 * OWNER_NAME is optional. If a password is already set it is left alone; add
 * --reset to replace it, which also ends that user's open sessions.
 * Values come from the environment only. Never write them in this repo.
 */
import { betterAuth } from "better-auth";
import pg from "pg";
import { isMainModule } from "./with-app-env.mjs";

export const MIN_PASSWORD = 12;

/** @param {{ database: any, email?: string, password?: string, name?: string, reset?: boolean }} input */
export async function seedOwner({ database, email, password, name = "Frederick Montgomery", reset = false }) {
  const address = (email ?? "").trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) throw new Error("OWNER_EMAIL is missing or is not an email address.");
  if (!password || password.length < MIN_PASSWORD) throw new Error(`OWNER_PASSWORD must be at least ${MIN_PASSWORD} characters.`);
  // Better Auth's own adapter and hasher, so the stored password is one the app can verify.
  const auth = betterAuth({ database, secret: "seed-only-no-cookies-are-issued-here", baseURL: "http://localhost", emailAndPassword: { enabled: true } });
  const ctx = await auth.$context;
  const found = await ctx.internalAdapter.findUserByEmail(address, { includeAccounts: true });
  const user = found?.user ?? (await ctx.internalAdapter.createUser({ email: address, name, emailVerified: true }));
  const credential = found?.accounts?.find((a) => a.providerId === "credential");
  if (credential?.password && !reset) return { status: "unchanged", userId: user.id };
  const hash = await ctx.password.hash(password);
  if (!credential) {
    await ctx.internalAdapter.linkAccount({ userId: user.id, providerId: "credential", accountId: user.id, password: hash });
    return { status: found ? "password-added" : "created", userId: user.id };
  }
  await ctx.internalAdapter.updatePassword(user.id, hash);
  await ctx.internalAdapter.deleteUserSessions(user.id);
  return { status: "password-reset", userId: user.id };
}

async function main() {
  const url = process.env.DATABASE_URL?.trim();
  if (!url) throw new Error("DATABASE_URL is not set. The local fallback database is in memory, so seeding it would not last.");
  const pool = new pg.Pool({ connectionString: url, max: 2 });
  try {
    const { rows } = await pool.query("select to_regclass('public.account') as t");
    if (!rows[0]?.t) {
      throw new Error("The auth tables are not in this database yet. Run npm run db:migrate first.");
    }
    const r = await seedOwner({
      database: pool,
      email: process.env.OWNER_EMAIL,
      password: process.env.OWNER_PASSWORD ?? process.env.SEED_PASSWORD,
      name: process.env.OWNER_NAME?.trim() || undefined,
      reset: process.argv.includes("--reset"),
    });
    console.log(`[seed-owner] ${r.status} (user ${r.userId})`);
  } finally {
    await pool.end();
  }
}

if (isMainModule(import.meta.url)) {
  main().catch((err) => {
    console.error("[seed-owner]", err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
