// Unit tests for the Shared Trading Rule Registry loader (Frederick order t22u, Dec 23 2026).
// Read-only policy checks. Never places orders.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  evaluateRuleAction,
  findRule,
  formatUiState,
  killedRules,
  loadRegistry,
  type RuleRegistry,
} from "./rule-registry.ts";

const reg = loadRegistry();

function withStatus(ruleKey: string, status: RuleRegistry["rules"][number]["status"]): RuleRegistry {
  return { ...reg, rules: reg.rules.map((r) => (r.rule_key === ruleKey ? { ...r, status } : r)) };
}

test("snapshot loads the 10 seeded rules with valid statuses", () => {
  assert.equal(reg.rules.length, 10);
  for (const r of reg.rules) assert.ok(["ACTIVE", "KILLED", "HYPOTHESIS", "PASSED"].includes(r.status), r.rule_key);
  assert.equal(reg.source_of_truth_notion_db_id, "43f5c8b45cb5817ba8d2d5761188b2fc");
});

test("KILLED rule is refused with 0 contracts and a VIOLATION payload", () => {
  const killed = reg.rules.filter((r) => r.status === "KILLED");
  assert.ok(killed.length >= 1);
  for (const r of killed) {
    const d = evaluateRuleAction(r.rule_key, 1, "TALOS");
    assert.equal(d.decision, "REFUSED", r.rule_key);
    assert.equal(d.allowed, false);
    assert.equal(d.maxContracts, 0);
    assert.deepEqual(d.violation, {
      event: `VIOLATION | TALOS | ${r.rule_key}`,
      rule_key: r.rule_key,
      bot: "TALOS",
      status_at_event: "KILLED",
      result: "REFUSED",
    });
  }
});

test("KILLED stays refused even when more contracts are requested", () => {
  const d = evaluateRuleAction("depth_to_height_primary_entry", 5);
  assert.equal(d.decision, "REFUSED");
  assert.equal(d.maxContracts, 0);
  assert.ok(d.violation);
});

test("HYPOTHESIS is allowed at 1 contract and capped at 1 when more are requested", () => {
  const one = evaluateRuleAction("v2_combined_all_fixes", 1);
  assert.equal(one.status, "HYPOTHESIS");
  assert.equal(one.allowed, true);
  assert.equal(one.maxContracts, 1);
  assert.equal(one.decision, "ALLOWED");
  assert.equal(one.violation, null);

  const many = evaluateRuleAction("v2_combined_all_fixes", 3);
  assert.equal(many.allowed, true);
  assert.equal(many.maxContracts, 1);
  assert.equal(many.decision, "CAPPED_1_MAX");
});

test("PASSED and ACTIVE allow full size per risk gates", () => {
  for (const status of ["PASSED", "ACTIVE"] as const) {
    const fake = withStatus("v2_combined_all_fixes", status);
    const d = evaluateRuleAction("v2_combined_all_fixes", 4, "TALOS", fake);
    assert.equal(d.status, status);
    assert.equal(d.allowed, true);
    assert.equal(d.maxContracts, 4);
    assert.equal(d.decision, "ALLOWED");
    assert.equal(d.violation, null);
  }
});

test("alias options_theta_iv_model resolves to options_debit_spread_model", () => {
  const rule = findRule("options_theta_iv_model");
  assert.ok(rule);
  assert.equal(rule.rule_key, "options_debit_spread_model");
  const viaAlias = evaluateRuleAction("options_theta_iv_model", 2);
  const direct = evaluateRuleAction("options_debit_spread_model", 2);
  assert.deepEqual({ ...viaAlias, ruleKey: "" }, { ...direct, ruleKey: "" });
});

test("unknown rule fails closed (refused, 0 contracts)", () => {
  const d = evaluateRuleAction("no_such_rule_xyz", 1);
  assert.equal(d.status, "UNKNOWN");
  assert.equal(d.allowed, false);
  assert.equal(d.maxContracts, 0);
  assert.equal(d.decision, "REFUSED");
});

test("invalid requested size is refused", () => {
  const d = evaluateRuleAction("v2_combined_all_fixes", 0);
  assert.equal(d.decision, "REFUSED");
  assert.equal(d.allowed, false);
});

test("UI hides killed rules by default and shows them greyed when included", () => {
  const killed = killedRules();
  assert.equal(killed.length, 3);
  const visible = formatUiState();
  assert.equal(visible.length, reg.rules.length - killed.length);
  assert.ok(visible.every((r) => r.status !== "KILLED"));
  const all = formatUiState(reg, true);
  assert.equal(all.length, reg.rules.length);
  for (const row of all.filter((r) => r.status === "KILLED")) {
    assert.equal(row.greyed, true);
    assert.equal(row.badge, "KILLED");
    assert.equal(row.max_contracts, 0);
  }
});

test("UI badges HYPOTHESIS as TEST 1-MAX and PASSED/ACTIVE as ACTIVE", () => {
  for (const row of formatUiState()) {
    if (row.status === "HYPOTHESIS") {
      assert.equal(row.badge, "TEST 1-MAX");
      assert.equal(row.max_contracts, 1);
    }
  }
  for (const status of ["PASSED", "ACTIVE"] as const) {
    const row = formatUiState(withStatus("v2_combined_all_fixes", status)).find((r) => r.rule_key === "v2_combined_all_fixes");
    assert.ok(row);
    assert.equal(row.badge, "ACTIVE");
    assert.equal(row.greyed, false);
  }
});
