// Shared Trading Rule Registry panel for SOPHIA Live Desk (Frederick order t22u, Dec 23 2026).
// Drop-in: render <RuleRegistryPanel /> inside command-center.tsx (or talos-tab.tsx).
// Killed rules are hidden by default and shown greyed when "Show killed" is toggled.
import { useMemo, useState } from "react";
import { Card } from "@/components/ui/card";
import { formatUiState, killedRules, loadRegistry } from "@/lib/sophia/rule-registry";

const BADGE_CLASS: Record<string, string> = {
  ACTIVE: "text-up",
  "TEST 1-MAX": "text-warn",
  KILLED: "text-down",
};

const num = (v: number | null, digits = 2) => (v == null ? "—" : v.toFixed(digits));

export function RuleRegistryPanel() {
  const [showKilled, setShowKilled] = useState(false);
  const reg = loadRegistry();
  const rows = useMemo(() => formatUiState(reg, showKilled), [reg, showKilled]);
  const killedCount = killedRules(reg).length;

  return (
    <Card className="min-w-0">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-medium">Shared Rule Registry</h2>
        <button type="button" className="text-xs underline" onClick={() => setShowKilled((v) => !v)}>
          {showKilled ? "Hide killed" : `Show killed (${killedCount})`}
        </button>
      </div>
      <p className="mt-1 text-xs opacity-70">
        Source of truth: Notion Trading Rule Registry · snapshot {reg.synced_at_ct} CT
      </p>
      <table className="mt-3 w-full text-xs">
        <thead>
          <tr className="text-left opacity-70">
            <th className="py-1 pr-2">Rule</th>
            <th className="py-1 pr-2">State</th>
            <th className="py-1 pr-2">PF</th>
            <th className="py-1 pr-2">Win %</th>
            <th className="py-1 pr-2">n</th>
            <th className="py-1 pr-2">Tested</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.rule_key} className={r.greyed ? "opacity-40 line-through" : ""} aria-hidden={r.hidden}>
              <td className="py-1 pr-2">{r.rule_name}</td>
              <td className={`py-1 pr-2 font-medium ${BADGE_CLASS[r.badge] ?? ""}`}>{r.badge}</td>
              <td className="py-1 pr-2">{num(r.profit_factor)}</td>
              <td className="py-1 pr-2">{num(r.win_rate_pct, 1)}</td>
              <td className="py-1 pr-2">{r.sample_size ?? "—"}</td>
              <td className="py-1 pr-2">{r.date_tested ?? "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-2 text-xs opacity-70">
        KILLED = no cards. HYPOTHESIS = tiny test bucket, 1 contract max. PASSED / ACTIVE = full size per risk gates. Paper only.
      </p>
    </Card>
  );
}
