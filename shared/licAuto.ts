// LIC plans whose yearly income follows from the sum assured, so the illustrator can open from LIC's
// own sheet (docs/plans/2026-12-29-lic-auto-illustrator.md, which lists where each rule was read).
//
// Figures only, no dates or words: shared/licBenefits.ts turns them into a policy's empty boxes.

export interface LicAutoPlan {
  /** Yearly income as a percent of the basic sum assured. */
  ratePct: number;
  /** Read on a bond. When false the agent is asked to check it. */
  rateOnBond: boolean;
  /** Months from the end of the premium term to the first income. */
  firstAfterMonths: 0 | 12;
  /** Premium terms sold, in years. For Tarang it is also the accumulation period. */
  payingTerms: readonly number[];
  /** Bonuses are paid in one sum when premiums end (Tarang), or stay till death or 100 (Umang). */
  bonusPaidWhenPremiumsEnd: boolean;
}

const TARANG: LicAutoPlan = { ratePct: 5.5, rateOnBond: true, firstAfterMonths: 12, payingTerms: [10, 15, 20], bonusPaidWhenPremiumsEnd: true };
const UMANG: LicAutoPlan = { ratePct: 8, rateOnBond: false, firstAfterMonths: 0, payingTerms: [15, 20, 25, 30], bonusPaidWhenPremiumsEnd: false };
const PLANS = new Map<number, LicAutoPlan>([[178, TARANG], [745, UMANG], [845, UMANG], [945, UMANG]]);

export const licAutoPlan = (planNo: number | null | undefined): LicAutoPlan | null => (planNo == null ? null : PLANS.get(planNo) ?? null);

/** These plans run to 100, so the term LIC prints on its sheet is 100 less the age at the start. */
export const AUTO_END_AGE = 100;
