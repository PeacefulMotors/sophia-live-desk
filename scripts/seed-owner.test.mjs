import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { betterAuth } from "better-auth";
import { PostgresDialect } from "kysely";
import { seedOwner } from "./seed-owner.mjs";

const pg = new PGlite();
await pg.exec(readFileSync(new URL("../migrations/0001_auth.sql", import.meta.url), "utf8"));
const run = async (sql, params) => {
  const r = await pg.query(sql, params);
  return { command: sql.trim().split(/\s/)[0].toUpperCase(), rowCount: r.affectedRows || r.rows.length, rows: r.rows };
};
const database = { dialect: new PostgresDialect({ pool: { connect: async () => ({ query: run, release() {} }), end: async () => {} } }), type: "postgres" };
const auth = betterAuth({ database, secret: "test-only-secret-test-only-secret", baseURL: "http://localhost", emailAndPassword: { enabled: true, disableSignUp: true } });
const email = "owner@example.com";
const signIn = (password) => auth.api.signInEmail({ body: { email, password } });
const one = "first-test-password";
const two = "second-test-password";

test("seeds a login that works, leaves it alone on a second run, and resets on request", async () => {
  assert.equal((await seedOwner({ database, email: "Owner@Example.com", password: one })).status, "created");
  assert.equal((await signIn(one)).user.email, email);
  assert.equal((await seedOwner({ database, email, password: two })).status, "unchanged");
  await assert.rejects(signIn(two));
  assert.equal((await seedOwner({ database, email, password: two, reset: true })).status, "password-reset");
  assert.equal((await pg.query('select count(*)::int as n from "session"')).rows[0].n, 0);
  await signIn(two);
  await assert.rejects(signIn(one));
  const stored = (await pg.query("select password from account")).rows[0].password;
  assert.ok(!stored.includes(two));
});
test("refuses a missing email or a short password", async () => {
  await assert.rejects(seedOwner({ database, email: "", password: one }), /OWNER_EMAIL/);
  await assert.rejects(seedOwner({ database, email, password: "short" }), /at least 12/);
});
test("a stranger cannot sign up", async () => {
  await assert.rejects(auth.api.signUpEmail({ body: { email: "x@example.com", password: one, name: "x" } }));
});
