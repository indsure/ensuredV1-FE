// LIC policy details typed by the agent or imported from Excel (migrations 047 + 052).
// Plan: docs/plans/2026-12-17-lic-hand-entry-excel.md (sections 12 and 13 win).
//
// One set of value rules for both: a value the hand-entry form would refuse is refused in an
// import too. Pure code, no database, so the import check can be tested without one.

import { BENEFIT_KINDS, PAYOUT_GAPS, type BenefitField } from "../../../../shared/licBenefits";
import { checkBond, type BondCheck, type BondFieldKey, type BondValues } from "./bondFields";

export class BadValue extends Error {}
function bad(): never { throw new BadValue(); }
const text = (v: unknown, max: number) => { const s = String(v).trim().replace(/\s+/g, " "); return s.length <= max ? s : bad(); };
const int = (v: unknown, lo: number, hi: number) => { const n = Number(v); return Number.isInteger(n) && n >= lo && n <= hi ? n : bad(); };
const money = (v: unknown) => { const n = Math.round(Number(v) * 100) / 100; return Number.isFinite(n) && n >= 0 && n < 1e12 ? n : bad(); };
const date = (v: unknown) => {
  const s = String(v);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) bad();
  const d = new Date(s + "T00:00:00Z");
  return !isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s && s >= "1900-01-01" && s <= "2130-12-31" ? s : bad();
};

/** Editable fields: request key -> column, with the parser that makes a request value safe. */
export const EDITABLE: Record<string, { col: string; parse: (v: unknown) => unknown }> = {
  policyNo: { col: "policy_no", parse: (v) => (/^\d{6,12}$/.test(String(v)) ? String(v) : bad()) },
  holderName: { col: "holder_name", parse: (v) => { const s = text(v, 120); return s ? s : bad(); } },
  planNo: { col: "plan_no", parse: (v) => int(v, 1, 9999) },
  term: { col: "term", parse: (v) => int(v, 1, 100) },
  payingTerm: { col: "paying_term", parse: (v) => int(v, 1, 100) },
  sumAssured: { col: "sum_assured", parse: (v) => money(v) },
  mode: { col: "mode", parse: (v) => (["Y", "H", "Q", "M", "S"].includes(String(v)) ? String(v) : bad()) },
  premium: { col: "premium", parse: (v) => money(v) },
  commencement: { col: "commencement", parse: (v) => date(v) },
  maturity: { col: "maturity", parse: (v) => date(v) },
  dob: { col: "dob", parse: (v) => date(v) },
  nomineeName: { col: "nominee_name", parse: (v) => text(v, 120) },
  nomineeRelation: { col: "nominee_relation", parse: (v) => text(v, 40) },
};
export const FIELD_KEYS = Object.keys(EDITABLE);

const oneOf = (v: unknown, allowed: readonly string[]) => (allowed.includes(String(v)) ? String(v) : bad());
const oneOfInt = (v: unknown, allowed: readonly number[]) => (allowed.includes(Number(v)) ? Number(v) : bad());
/** A percent with up to two decimals. */
const percent = (v: unknown, hi: number) => { const n = Number(v); return Number.isFinite(n) && n >= 0 && n <= hi ? Math.round(n * 100) / 100 : bad(); };

/**
 * What the policy pays (migration 054). Kept apart from EDITABLE because the Excel import does not
 * take these, and because they can only be saved once 054 has been run. Each rule is at least as
 * strict as its column's CHECK: a refused CHECK would be reported as "type the name".
 */
export const BENEFIT_EDITABLE: Record<BenefitField, { col: string; parse: (v: unknown) => unknown }> = {
  benefitKind: { col: "benefit_kind", parse: (v) => oneOf(v, BENEFIT_KINDS) },
  annuityOption: { col: "annuity_option", parse: (v) => text(v, 60) },
  defermentYears: { col: "deferment_years", parse: (v) => int(v, 0, 40) },
  payoutAmount: { col: "payout_amount", parse: (v) => money(v) },
  payoutEveryMonths: { col: "payout_every_months", parse: (v) => oneOfInt(v, PAYOUT_GAPS) },
  payoutStart: { col: "payout_start", parse: (v) => date(v) },
  payoutUntil: { col: "payout_until", parse: (v) => oneOf(v, ["life", "date"]) },
  payoutEnd: { col: "payout_end", parse: (v) => date(v) },
  guaranteedYears: { col: "guaranteed_years", parse: (v) => int(v, 0, 40) },
  yearlyIncreasePct: { col: "yearly_increase_pct", parse: (v) => percent(v, 20) },
  secondName: { col: "second_name", parse: (v) => text(v, 120) },
  secondShare: { col: "second_share", parse: (v) => oneOfInt(v, [50, 100]) },
  deathKind: { col: "death_kind", parse: (v) => oneOf(v, ["none", "exact", "at_least"]) },
  deathAmount: { col: "death_amount", parse: (v) => money(v) },
  maturityKind: { col: "maturity_kind", parse: (v) => oneOf(v, ["exact", "at_least"]) },
  maturityAmount: { col: "maturity_amount", parse: (v) => money(v) },
  accruedKind: { col: "accrued_kind", parse: (v) => oneOf(v, ["additions", "bonus", "income_left"]) },
  accruedAmount: { col: "accrued_amount", parse: (v) => money(v) },
  accruedAsOf: { col: "accrued_as_of", parse: (v) => date(v) },
  policyState: { col: "policy_state", parse: (v) => oneOf(v, ["paid_up", "surrendered", "claimed"]) },
  stateDate: { col: "state_date", parse: (v) => date(v) },
};

export const MAX_IMPORT_ROWS = 2000;

/** One row as the browser read it from the file. `row` is the spreadsheet row number. */
export interface ImportRowIn {
  row: number;
  values: Record<string, unknown>;
}

/** Import-only flag: a number like 912346000 may have been shortened by Excel. */
export type ImportCheck = BondCheck | "round_number";

export type ImportRowStatus = "ready" | "saved_already" | "repeated" | "problem";
export type ImportProblem = "bad_value" | "no_policy_no" | "no_name";

export interface ImportRowOut {
  row: number;
  policyNo: string | null;
  holderName: string | null;
  status: ImportRowStatus;
  problem?: ImportProblem;
  /** The field whose value could not be read (problem = bad_value). */
  field?: string;
  /** The earlier row with the same policy number (status = repeated). */
  firstRow?: number;
  checks: ImportCheck[];
  /** On one of the agent's LIC sheets: the details will show on that policy. */
  onSheet: boolean;
}

export interface ReadyRow {
  row: number;
  values: Record<string, unknown>;
}

/**
 * Decide, row by row, what an import would do. `saved` = policy numbers that already have saved
 * details (never replaced, D7); `onSheets` = numbers on any of the agent's LIC sheets.
 */
export function planImport(
  rows: ImportRowIn[],
  ctx: { saved: Set<string>; onSheets: Set<string> },
): { results: ImportRowOut[]; ready: ReadyRow[] } {
  const results: ImportRowOut[] = [];
  const ready: ReadyRow[] = [];
  const firstRowOf = new Map<string, number>();
  for (const r of rows) {
    const parsed: Record<string, unknown> = {};
    let badField: string | undefined;
    for (const k of FIELD_KEYS) {
      const raw = r.values?.[k];
      if (raw === undefined || raw === null || raw === "") continue;
      try {
        parsed[k] = EDITABLE[k].parse(raw);
      } catch {
        badField = badField ?? k;
      }
    }
    const policyNo = typeof parsed.policyNo === "string" ? parsed.policyNo : null;
    const holderName = typeof parsed.holderName === "string" ? parsed.holderName : null;
    const out: ImportRowOut = { row: r.row, policyNo, holderName, status: "ready", checks: [], onSheet: !!policyNo && ctx.onSheets.has(policyNo) };
    if (badField) {
      out.status = "problem";
      out.problem = "bad_value";
      out.field = badField;
    } else if (!policyNo) {
      out.status = "problem";
      out.problem = "no_policy_no";
    } else if (!holderName) {
      out.status = "problem";
      out.problem = "no_name";
    }
    if (policyNo) {
      const first = firstRowOf.get(policyNo);
      if (first !== undefined && out.status !== "problem") {
        out.status = "repeated";
        out.firstRow = first;
      } else if (first === undefined) {
        firstRowOf.set(policyNo, r.row);
      }
    }
    if (out.status === "ready" && policyNo && ctx.saved.has(policyNo)) out.status = "saved_already";
    if (out.status === "ready") {
      out.checks = Object.values(checkBond(parsed as BondValues)) as ImportCheck[];
      if (policyNo && /000$/.test(policyNo) && !out.onSheet) out.checks.push("round_number");
      ready.push({ row: r.row, values: parsed });
    }
    results.push(out);
  }
  return { results, ready };
}

export function countStatuses(results: ImportRowOut[]) {
  const c = { ready: 0, toCheck: 0, savedAlready: 0, repeated: 0, problem: 0, onSheet: 0 };
  for (const r of results) {
    if (r.status === "ready") {
      c.ready++;
      if (r.checks.length) c.toCheck++;
      if (r.onSheet) c.onSheet++;
    } else if (r.status === "saved_already") c.savedAlready++;
    else if (r.status === "repeated") c.repeated++;
    else c.problem++;
  }
  return c;
}

/** Marks for an imported row: every value it carries came from the agent's file. */
export function excelMarks(values: Record<string, unknown>): Record<string, { from: "excel" }> {
  const m: Record<string, { from: "excel" }> = {};
  for (const k of Object.keys(values)) m[k] = { from: "excel" };
  return m;
}

export type { BondFieldKey };
