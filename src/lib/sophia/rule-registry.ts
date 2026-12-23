// Shared Trading Rule Registry loader for SOPHIA Live Desk (Frederick order t22u, Dec 23 2026).
// Source of truth: Notion "Trading Rule Registry" (db 43f5c8b45cb5817ba8d2d5761188b2fc).
// rule-registry.snapshot.json is the committed snapshot (under src/ because .gitignore ignores data/); refresh it from
// /workspace/shared-trading-state/rule-registry.json after every Backtest Engine verdict.
// Read-only, paper only. Never places orders.
import snapshot from "./rule-registry.snapshot.json" with { type: "json" };

export type RuleStatus = "ACTIVE" | "KILLED" | "HYPOTHESIS" | "PASSED";
export type MaxSizePolicy = "REFUSED_0" | "TEST_1_CONTRACT_MAX" | "FULL_PER_RISK_GATES";

export interface RegistryRule {
  rule_key: string;
  rule_name: string;
  status: RuleStatus;
  max_size_policy: MaxSizePolicy;
  profit_factor: number | null;
  win_rate_pct: number | null;
  sample_size: number | null;
  date_tested: string | null;
  hard_block?: boolean;
  regime_requirements: string;
  entry_logic: string;
  stop_logic: string;
  exit_logic: string;
  owner_bot: string;
  last_updated: string;
  notes: string;
  notion_page_id?: string | null;
  aliases?: string[];
}

export interface RuleRegistry {
  schema_version: string;
  source_of_truth_notion_db_id: string;
  audit_log_notion_db_id: string;
  synced_at_ct: string;
  rules: RegistryRule[];
}

export interface RuleDecision {
  ruleKey: string;
  status: RuleStatus | "UNKNOWN";
  allowed: boolean;
  maxContracts: number;
  decision: "ALLOWED" | "CAPPED_1_MAX" | "REFUSED";
  reason: string;
  /** Present when a KILLED rule was requested; the desk should log it as a VIOLATION. */
  violation: null | { event: string; rule_key: string; bot: string; status_at_event: "KILLED"; result: "REFUSED" };
}

export interface RuleUiRow {
  rule_key: string;
  rule_name: string;
  status: RuleStatus;
  visible: boolean;
  greyed: boolean;
  hidden: boolean;
  badge: "KILLED" | "TEST 1-MAX" | "ACTIVE";
  ui_state: "greyed_hidden" | "test_1_max" | "active";
  max_contracts: number | null;
  profit_factor: number | null;
  win_rate_pct: number | null;
  sample_size: number | null;
  date_tested: string | null;
  last_updated: string;
}

const STATUSES: RuleStatus[] = ["ACTIVE", "KILLED", "HYPOTHESIS", "PASSED"];

export function loadRegistry(): RuleRegistry {
  return snapshot as unknown as RuleRegistry;
}

export function findRule(ruleKey: string, reg: RuleRegistry = loadRegistry()): RegistryRule | undefined {
  return (
    reg.rules.find((r) => r.rule_key === ruleKey) ??
    reg.rules.find((r) => Array.isArray(r.aliases) && r.aliases.includes(ruleKey))
  );
}

/** Same policy as /workspace/shared-trading-state/registry.mjs. Fails closed. */
export function evaluateRuleAction(
  ruleKey: string,
  requestedContracts = 1,
  callerBot = "SOPHIA Live Desk",
  reg: RuleRegistry = loadRegistry(),
): RuleDecision {
  const rule = findRule(ruleKey, reg);
  if (!rule || !STATUSES.includes(rule.status)) {
    return { ruleKey, status: "UNKNOWN", allowed: false, maxContracts: 0, decision: "REFUSED", reason: `rule ${ruleKey} is not registered; fail closed`, violation: null };
  }
  if (rule.status === "KILLED") {
    return {
      ruleKey, status: "KILLED", allowed: false, maxContracts: 0, decision: "REFUSED",
      reason: `rule ${ruleKey} is KILLED; action refused and violation logged`,
      violation: { event: `VIOLATION | ${callerBot} | ${ruleKey}`, rule_key: ruleKey, bot: callerBot, status_at_event: "KILLED", result: "REFUSED" },
    };
  }
  if (!(requestedContracts > 0)) {
    return { ruleKey, status: rule.status, allowed: false, maxContracts: 0, decision: "REFUSED", reason: "requestedContracts must be > 0", violation: null };
  }
  if (rule.status === "HYPOTHESIS") {
    const capped = requestedContracts > 1;
    return {
      ruleKey, status: "HYPOTHESIS", allowed: true, maxContracts: 1,
      decision: capped ? "CAPPED_1_MAX" : "ALLOWED",
      reason: `HYPOTHESIS: tiny test bucket, 1 contract max (requested ${requestedContracts})`, violation: null,
    };
  }
  return {
    ruleKey, status: rule.status, allowed: true, maxContracts: requestedContracts, decision: "ALLOWED",
    reason: `${rule.status}: full size per risk gates`, violation: null,
  };
}

/** KILLED greyed + hidden, HYPOTHESIS shown as TEST 1-MAX, PASSED/ACTIVE shown as active. */
export function formatUiState(reg: RuleRegistry = loadRegistry(), includeKilled = false): RuleUiRow[] {
  return reg.rules
    .map((r): RuleUiRow => {
      const killed = r.status === "KILLED";
      return {
        rule_key: r.rule_key, rule_name: r.rule_name, status: r.status,
        visible: !killed, greyed: killed, hidden: killed,
        badge: killed ? "KILLED" : r.status === "HYPOTHESIS" ? "TEST 1-MAX" : "ACTIVE",
        ui_state: killed ? "greyed_hidden" : r.status === "HYPOTHESIS" ? "test_1_max" : "active",
        max_contracts: killed ? 0 : r.status === "HYPOTHESIS" ? 1 : null,
        profit_factor: r.profit_factor ?? null, win_rate_pct: r.win_rate_pct ?? null,
        sample_size: r.sample_size ?? null, date_tested: r.date_tested ?? null, last_updated: r.last_updated,
      };
    })
    .filter((row) => includeKilled || !row.hidden);
}

export function killedRules(reg: RuleRegistry = loadRegistry()): RuleUiRow[] {
  return formatUiState(reg, true).filter((r) => r.hidden);
}
