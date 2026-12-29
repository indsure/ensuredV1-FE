// What the illustrator starts from for a plan whose income follows from the sum assured: LIC's own
// sheet, then the details the agent saved (docs/plans/2026-12-29-lic-auto-illustrator.md).

import { AUTO_END_AGE, licAutoPlan, type LicAutoPlan } from "./licAuto";
import { addMonths, type BenefitField, type LicFacts, type LicPremiumMode } from "./licBenefits";
import type { LicSheetInput } from "./licIllustration";

/** The parts of one policy's page (GET /api/lic/policies/:no) that are read here. */
export interface AutoSource {
  policy: { holderName: string; doc: string; planNo: number; licTerm: number; mode: LicPremiumMode; instPrem: number; flag: string | null; status: string; dueDate: string; chosenTerm: number | null } | null;
  older?: { holderName: string; planNo: number; mode: LicPremiumMode | null; instPrem: number; term: number | null; commenced: string; flag: string | null } | null;
  payments: { holderName: string; planNo: number; term: number; riskDate: string; premium: number }[];
  bond?: (LicFacts & { holderName: string | null; dob: string | null }) | null;
}
type SavedKey = BenefitField | "holderName" | "planNo" | "mode" | "premium" | "commencement" | "term" | "payingTerm" | "sumAssured";

export interface AutoTyped {
  sumAssured: number | null;
  payingTerm: number | null;
  /** Age when the policy began: asked only when no sheet gives it. */
  entryAge: number | null;
  bonus: number | null;
}

export interface AutoStart {
  plan: LicAutoPlan;
  planNo: number;
  holderName: string;
  /** From the sheets or the saved details; never typed here. */
  base: LicSheetInput;
  typed: AutoTyped;
  askAge: boolean;
  /** Premium terms still possible. One only when it is known. */
  terms: number[];
  /** Unpaid past the grace period, or marked by LIC: cover may have stopped. */
  overdue: boolean;
}

/** Null when this policy is not one of these plans, or the agent typed something the rule does not fit. */
export function autoStart(d: AutoSource): AutoStart | null {
  const { policy: p, older: o, bond: b } = d;
  const pay = d.payments[0] ?? null;
  const planNo = b?.planNo ?? p?.planNo ?? o?.planNo ?? pay?.planNo ?? null;
  const plan = licAutoPlan(planNo);
  if (!plan || planNo == null) return null;
  if (b?.benefitKind && b.benefitKind !== "income") return null;
  // Amounts typed from the bond on the full form stay as typed: that form is the place to change them.
  if (b && (b.payoutAmount != null || b.payoutStart || b.deathKind || b.policyState)) return null;
  const mode = b?.mode ?? p?.mode ?? o?.mode ?? null;
  const commencement = b?.commencement ?? p?.doc ?? o?.commenced ?? pay?.riskDate ?? null;
  const premium = b?.premium ?? p?.instPrem ?? o?.instPrem ?? pay?.premium ?? null;
  if (!mode || mode === "S" || !commencement || premium == null) return null;
  const known = b?.payingTerm ?? p?.chosenTerm ?? pay?.term ?? o?.term ?? null;
  if (known != null && !plan.payingTerms.includes(known)) return null;
  // LIC still asks for a premium on this day, so a term that ended by then is not this policy's.
  const lastDue = p?.dueDate ?? null;
  const terms = known != null ? [known] : plan.payingTerms.filter((y) => !lastDue || addMonths(commencement, y * 12) > lastDue);
  if (!terms.length) return null;
  const term = b?.term ?? p?.licTerm ?? null;
  return {
    plan, planNo, terms, askAge: term == null,
    holderName: b?.holderName ?? p?.holderName ?? o?.holderName ?? pay?.holderName ?? "",
    base: { ...(b ?? {}), planNo, benefitKind: "income", mode, commencement, premium, term },
    typed: {
      sumAssured: b?.sumAssured || null, payingTerm: known ?? (terms.length === 1 ? terms[0] : null), entryAge: null,
      bonus: b?.accruedKind === "bonus" ? b.accruedAmount ?? null : null,
    },
    overdue: p?.status === "past_grace" || (p?.flag ?? o?.flag) === "LP",
  };
}

export const incomeOf = (plan: LicAutoPlan, sum: number) => Math.round(sum * plan.ratePct) / 100;
export const sumOf = (plan: LicAutoPlan, income: number) => Math.round((income * 100) / plan.ratePct);

/** What the page draws, from the same fields that are saved: the client's link can never differ. */
export function autoInput(s: AutoStart, v: AutoTyped): LicSheetInput {
  return {
    ...s.base, sumAssured: v.sumAssured, payingTerm: v.payingTerm,
    term: s.base.term ?? (v.entryAge != null ? AUTO_END_AGE - v.entryAge : null),
    ...(v.bonus ? { accruedKind: "bonus" as const, accruedAmount: v.bonus } : s.base.accruedKind === "bonus" ? { accruedKind: null, accruedAmount: null } : {}),
  };
}

/** Only what LIC's sheet says or the agent typed. The income and dates follow from these every time. */
export function autoValues(s: AutoStart, v: AutoTyped): Partial<Record<SavedKey, string | number | null>> {
  const x = autoInput(s, v);
  return {
    ...(s.holderName ? { holderName: s.holderName.slice(0, 120) } : {}),
    planNo: s.planNo, mode: x.mode ?? null, premium: x.premium ?? null, commencement: x.commencement ?? null,
    term: x.term ?? null, payingTerm: x.payingTerm ?? null, sumAssured: x.sumAssured ?? null, benefitKind: "income",
    ...(v.bonus || s.base.accruedKind === "bonus" ? { accruedKind: x.accruedKind ?? null, accruedAmount: x.accruedAmount ?? null } : {}),
  };
}
