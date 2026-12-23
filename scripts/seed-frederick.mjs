/**
 * Seed Frederick's personal account for email/password sign-in.
 * Run once: node scripts/seed-frederick.mjs
 * Requires DATABASE_URL (Neon) or falls back to local PGLite.
 * Password is read from SEED_PASSWORD env var — never hardcode it.
 */
import { auth } from "../src/lib/auth/server.ts";

const email = "frederickm@peacefulmotors.com";
const name = "Frederick D. Montgomery";
const password = process.env.SEED_PASSWORD;

if (!password) {
  console.error("Set SEED_PASSWORD env var before running.");
  process.exit(1);
}

const res = await auth.api.signUpEmail({
  body: { email, password, name },
});

if (res?.user) {
  console.log("Seeded:", res.user.email, res.user.id);
} else {
  console.log("Result:", JSON.stringify(res, null, 2));
}
