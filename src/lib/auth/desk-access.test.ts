import assert from "node:assert/strict";
import { test } from "node:test";
import { decideDeskAccess, safeNext, type DeskAccessInput } from "./desk-access.ts";
import { isInvited } from "./invites.ts";
import { serviceKeyValid } from "../sophia/service-key.ts";

const ask = (pathname: string, x: Partial<DeskAccessInput> = {}) => decideDeskAccess({ method: "GET", pathname, serviceKeyValid: false, user: null, ...x });

test("signed out desk pages go to the login page", () => {
  assert.deepEqual(ask("/"), { action: "redirect", to: "/login" });
  assert.deepEqual(ask("/sophia", { search: "?a=1" }), { action: "redirect", to: "/login?next=%2Fsophia%3Fa%3D1" });
  assert.equal(ask("/a-route-added-later").action, "redirect");
});
test("signed out data requests get 401, not a page", () => {
  for (const p of ["/api/sophia/desk", "/api/sophia/find", "/api/new", "/_serverFn/abc"]) assert.deepEqual(ask(p), { action: "deny", status: 401, error: "sign in required" });
  assert.equal(ask("/", { method: "POST" }).action, "deny");
});
test("an invited session gets in and an uninvited one does not", () => {
  assert.equal(ask("/", { user: { invited: true } }).action, "allow");
  assert.deepEqual(ask("/", { user: { invited: false } }), { action: "redirect", to: "/login?error=not_invited" });
  assert.deepEqual(ask("/_serverFn/x", { method: "POST", user: { invited: false } }), { action: "deny", status: 403, error: "not invited" });
});
test("login, privacy and auth endpoints stay public", () => {
  for (const p of ["/login", "/privacy.html", "/api/auth/get-session", "/assets/a.js"]) assert.equal(ask(p).action, "allow");
  assert.notEqual(ask("/login/../sophia").action, "allow");
  assert.notEqual(ask("/api/authx").action, "allow");
});
test("the service key opens only the read routes, and TALOS POST routes check it themselves", () => {
  assert.equal(ask("/api/sophia/desk", { serviceKeyValid: true }).action, "allow");
  assert.equal(ask("/", { serviceKeyValid: true }).action, "redirect");
  assert.equal(ask("/api/sophia/order", { method: "POST" }).action, "allow");
  assert.equal(ask("/api/sophia/order").action, "deny");
});
test("service key check fails closed", () => {
  const h = (k: string) => new Headers({ "x-sophia-key": k });
  assert.equal(serviceKeyValid(h(""), undefined), false);
  assert.equal(serviceKeyValid(h("test-kez"), "test-key"), false);
  assert.equal(serviceKeyValid(h("test-key"), "test-key"), true);
});
test("next only points inside this site", () => {
  for (const bad of ["https://evil.test", "//evil.test", "/\\evil.test", "/login?next=/", null, 4]) assert.equal(safeNext(bad), "/");
  assert.equal(safeNext("/sophia?a=1"), "/sophia?a=1");
});
test("invites match by address only, ignoring case", () => {
  const env = { OWNER_EMAIL: "Owner@Example.com", INVITED_EMAILS: "a@example.com, b@example.com" };
  assert.ok(isInvited("owner@example.com", env));
  assert.ok(isInvited("B@example.com ", env));
  for (const no of ["c@example.com", "", null]) assert.equal(isInvited(no, env), false);
});
