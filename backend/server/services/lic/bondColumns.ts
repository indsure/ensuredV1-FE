// What to read from lic_policy_bonds, before and after migration 054 (docs/plans/
// 2026-12-21-lic-pension-illustrator.md, section 4.2).
//
// One server answers beta and production, so it can be running before 054 is run, and 054 can be
// undone while it runs. Nothing that works today may stop because of that: every query here has two
// forms, with and without 054's columns, and `run` picks the right one.

import { BENEFIT_EDITABLE } from "./bondValues";
import type { BenefitField } from "../../../../shared/licBenefits";

export interface Db {
  query(text: string, params?: unknown[]): Promise<{ rows: any[]; rowCount?: number | null }>;
}

const NUMERIC = new Set<BenefitField>(["payoutAmount", "yearlyIncreasePct", "deathAmount", "maturityAmount", "accruedAmount"]);
const DATES = new Set<BenefitField>(["payoutStart", "payoutEnd", "accruedAsOf", "stateDate"]);

/** ", payout_amount::float8 AS "payoutAmount", ..." for these fields, or nothing before 054. */
function benefitCols(has054: boolean, only?: readonly BenefitField[]): string {
  if (!has054) return "";
  return (only ?? (Object.keys(BENEFIT_EDITABLE) as BenefitField[]))
    .map((k) => {
      const col = BENEFIT_EDITABLE[k].col;
      const read = NUMERIC.has(k) ? `${col}::float8` : DATES.has(k) ? `to_char(${col}, 'YYYY-MM-DD')` : col;
      return `, ${read} AS "${k}"`;
    })
    .join("");
}

/** One entry on the form (licBondRoutes.ts). */
export const bondCols = (has054: boolean) => `id, status, source, photo_count AS "photoCount", policy_no AS "policyNo", holder_name AS "holderName",
  plan_no AS "planNo", term, paying_term AS "payingTerm", sum_assured::float8 AS "sumAssured", mode,
  premium::float8 AS premium, to_char(commencement, 'YYYY-MM-DD') AS commencement,
  to_char(maturity, 'YYYY-MM-DD') AS maturity, to_char(dob, 'YYYY-MM-DD') AS dob,
  nominee_name AS "nomineeName", nominee_relation AS "nomineeRelation", marks,
  error, created_at AS "createdAt", updated_at AS "updatedAt", confirmed_at AS "confirmedAt"${benefitCols(has054)}`;

/** Every detail of one saved policy ($2) or all of them ($2 null): the policy page and the export. */
export const savedDetailsSql = (has054: boolean) => `
  SELECT id, policy_no AS "policyNo", holder_name AS "holderName", plan_no AS "planNo", term,
         paying_term AS "payingTerm", sum_assured::float8 AS "sumAssured", mode, premium::float8 AS premium,
         to_char(commencement, 'YYYY-MM-DD') AS commencement, to_char(maturity, 'YYYY-MM-DD') AS maturity,
         to_char(dob, 'YYYY-MM-DD') AS dob, nominee_name AS "nomineeName", nominee_relation AS "nomineeRelation",
         source, marks, to_char(confirmed_at, 'YYYY-MM-DD') AS "confirmedAt"${benefitCols(has054)}
    FROM lic_policy_bonds WHERE agent_id = $1 AND status = 'saved' AND ($2::text IS NULL OR policy_no = $2)
   ORDER BY policy_no`;

/**
 * What the lists, totals and family report need: how much is paid and what comes back. Never the
 * date of birth, the nominee, the option printed on the bond or the built-up amount.
 */
const LIST_BENEFITS: readonly BenefitField[] = [
  "benefitKind", "defermentYears", "payoutAmount", "payoutEveryMonths", "payoutStart", "payoutUntil", "payoutEnd",
  "guaranteedYears", "yearlyIncreasePct", "secondName", "secondShare", "deathKind", "deathAmount",
  "policyState", "stateDate",
];
export const savedListSql = (has054: boolean) => `
  SELECT policy_no AS "policyNo", holder_name AS "holderName", plan_no AS "planNo", term,
         paying_term AS "payingTerm", sum_assured::float8 AS "sumAssured", mode, premium::float8 AS premium,
         to_char(commencement, 'YYYY-MM-DD') AS commencement, to_char(maturity, 'YYYY-MM-DD') AS maturity,
         source, to_char(confirmed_at, 'YYYY-MM-DD') AS "confirmedAt"${benefitCols(has054, LIST_BENEFITS)}
    FROM lic_policy_bonds WHERE agent_id = $1 AND status = 'saved'`;

/**
 * Has 054 been run? Asked once a minute, never inside a transaction (a failed query there would end
 * it). `run` also survives 054 being undone between the question and the query: the column error
 * is caught, the answer forgotten, and the older query used.
 */
export function benefitProbe(db: Db, everyMs = 60_000) {
  let known: { has: boolean; at: number } | null = null;
  async function has(): Promise<boolean> {
    if (known && Date.now() - known.at < everyMs) return known.has;
    const r = await db.query(
      `SELECT count(*)::int AS n FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'lic_policy_bonds' AND column_name = ANY($1::text[])`,
      [Object.values(BENEFIT_EDITABLE).map((x) => x.col)],
    );
    known = { has: r.rows[0]?.n === Object.keys(BENEFIT_EDITABLE).length, at: Date.now() };
    return known.has;
  }
  async function run<T>(fn: (has054: boolean) => Promise<T>): Promise<T> {
    const yes = await has();
    try {
      return await fn(yes);
    } catch (e: any) {
      if (!yes || e?.code !== "42703") throw e;
      known = { has: false, at: Date.now() };
      return fn(false);
    }
  }
  return { has, run, forget: () => { known = null; } };
}
export type BenefitProbe = ReturnType<typeof benefitProbe>;
