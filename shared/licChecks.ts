// Notes on what an agent typed for an LIC policy. Moved here from the server's bondFields.ts
// (2026-12-21) so the form can show them as the agent types, before anything is saved.
// Flags only: the agent may still save. Never corrects a value.

import { getLicPlan } from "./licPlans";

export type BondCheckField =
  | "policyNo" | "commencement" | "planNo" | "term" | "payingTerm" | "sumAssured" | "mode" | "premium" | "maturity" | "dob";

export interface BondValues {
  policyNo?: string | null;
  commencement?: string | null;
  planNo?: number | null;
  term?: number | null;
  payingTerm?: number | null;
  sumAssured?: number | null;
  mode?: string | null;
  premium?: number | null;
  maturity?: string | null;
  dob?: string | null;
}

/**
 * What to flag on a field, as a code the browser turns into words (English or Hindi, key
 * `lic_add.check_<code>`).
 */
export type BondCheck =
  | "not_9_digits" | "unknown_plan" | "odd_sum" | "bad_mode"
  | "dob_after_start" | "maturity_before_start" | "maturity_term_mismatch" | "paying_term_too_long";

export const BOND_CHECKS: readonly BondCheck[] = [
  "not_9_digits", "unknown_plan", "odd_sum", "bad_mode",
  "dob_after_start", "maturity_before_start", "maturity_term_mismatch", "paying_term_too_long",
];

/** Problems per field. Empty object = nothing to flag. */
export function checkBond(v: BondValues): Partial<Record<BondCheckField, BondCheck>> {
  const p: Partial<Record<BondCheckField, BondCheck>> = {};
  if (v.policyNo && !/^\d{9}$/.test(v.policyNo)) p.policyNo = "not_9_digits";
  if (v.planNo != null && !getLicPlan(v.planNo)) p.planNo = "unknown_plan";
  if (v.sumAssured != null && (v.sumAssured < 1000 || v.sumAssured % 1000 !== 0)) p.sumAssured = "odd_sum";
  if (v.mode && !["Y", "H", "Q", "M", "S"].includes(v.mode)) p.mode = "bad_mode";
  const y = (s?: string | null) => (s ? Number(s.slice(0, 4)) : null);
  if (v.dob && v.commencement && v.dob >= v.commencement) p.dob = "dob_after_start";
  if (v.commencement && v.maturity) {
    if (v.maturity <= v.commencement) p.maturity = "maturity_before_start";
    else if (v.term != null && Math.abs((y(v.maturity)! - y(v.commencement)!) - v.term) > 1) p.maturity = "maturity_term_mismatch";
  }
  if (v.payingTerm != null && v.term != null && v.payingTerm > v.term) p.payingTerm = "paying_term_too_long";
  return p;
}
