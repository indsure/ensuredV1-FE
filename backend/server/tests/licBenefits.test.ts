/**
 * What an LIC policy pays: the maths every page, the PDF and the totals share (shared/licBenefits.ts).
 * Plan: docs/plans/2026-12-21-lic-pension-illustrator.md. Invented figures only (public repo).
 *
 * Run: npx tsx --test backend/server/tests/licBenefits.test.ts
 */

import { test } from "node:test";
import assert from "node:assert/strict";

import {
  addMonths, BENEFIT_KINDS, checkBenefits, fieldApplies, howPaid, incomingTotals, licIncoming, licStatement, licView,
  suggestFirstPayout, type LicFacts,
} from "../../../shared/licBenefits";
import { suggestBenefitKind, getLicPlan } from "../../../shared/licPlans";
import { LIC_EXPORT_PAYS, LIC_HEADER_WORDS, normHeader } from "../../../frontend/client/src/lib/licColumns";

const TODAY = "2026-12-21";

/** T1: the founder's example. 10 lakh once, 10,000 a year for life, 10 lakh back on death. */
const pension: LicFacts = {
  benefitKind: "pension", mode: "S", premium: 1_000_000, commencement: "2021-06-15",
  payoutAmount: 10_000, payoutEveryMonths: 12, payoutStart: "2022-06-15", payoutUntil: "life",
  deathKind: "exact", deathAmount: 1_000_000,
};

test("T1 single premium pension: paid in, received so far, next payout, on death", () => {
  const s = licStatement(pension, TODAY)!;
  assert.deepEqual(s.paidIn, { amount: 1_000_000, count: 1, single: true });
  assert.deepEqual(s.received, { amount: 50_000, count: 5 });
  assert.deepEqual(s.next, { date: "2027-06-15", amount: 10_000 });
  assert.deepEqual(s.death, { kind: "exact", amount: 1_000_000 });
  assert.deepEqual(s.missing, []);
});

test("T2 payouts add up over the years", () => {
  const b = { ...pension, commencement: "2010-01-10", payoutStart: "2011-01-10", payoutAmount: 65_400 };
  assert.equal(licStatement(b, "2020-01-10")!.received!.amount, 654_000, "10 payouts, the one due today included");
  assert.equal(licStatement(b, "2020-01-09")!.received!.count, 9, "the day before, it has not been paid");
  assert.ok(licStatement(b, "2026-01-10")!.received!.amount > 1_000_000, "passes the price at the 16th payout");
  assert.ok(licStatement(b, "2026-01-09")!.received!.amount < 1_000_000);
});

test("T3 a rising pension adds the same amount each year (simple, not compound)", () => {
  const b = { ...pension, payoutAmount: 56_200, yearlyIncreasePct: 3, payoutStart: "2024-06-15" };
  const at = (d: string) => licStatement(b, d)!.next!.amount;
  assert.equal(at("2024-06-14"), 56_200);
  assert.equal(at("2024-06-15"), 57_886);
  assert.equal(at("2025-06-15"), 59_572);
  // Monthly: the rise comes after twelve payouts, not every payout.
  const m = { ...b, payoutEveryMonths: 1, payoutAmount: 1_000, yearlyIncreasePct: 5, payoutStart: "2025-01-01" };
  assert.equal(licStatement(m, "2025-11-30")!.next!.amount, 1_000);
  assert.equal(licStatement(m, "2025-12-31")!.next!.amount, 1_050);
});

test("T4 month ends: 31 Jan, 28 Feb, 31 Mar, never drifting to the 28th", () => {
  assert.deepEqual([0, 1, 2, 3].map((n) => addMonths("2027-01-31", n)), ["2027-01-31", "2027-02-28", "2027-03-31", "2027-04-30"]);
  assert.equal(addMonths("2024-02-29", 12), "2025-02-28");
  assert.equal(addMonths("2024-02-29", 48), "2028-02-29");
  assert.equal(addMonths("2026-12-05", 1), "2027-01-05");
});

test("T5 a guaranteed period is a date of its own, never added to the amount on death", () => {
  const s = licStatement({ ...pension, guaranteedYears: 10, deathKind: "none", deathAmount: null }, TODAY)!;
  assert.equal(s.guaranteedTill, "2031-06-15", "the 10th yearly payout");
  assert.deepEqual(s.death, { kind: "none", amount: null });
  assert.equal(licStatement({ ...pension, guaranteedYears: 5, payoutEveryMonths: 1, payoutStart: "2021-07-15" }, TODAY)!.guaranteedTill, "2026-06-15", "the 60th monthly payout");
});

test("T6 limited premiums: 15 years is 15 premiums, not 16", () => {
  const b: LicFacts = {
    benefitKind: "income", mode: "Y", premium: 50_000, payingTerm: 15, term: 60, commencement: "2011-12-21", maturity: "2071-12-21",
    payoutAmount: 40_000, payoutEveryMonths: 12, payoutStart: "2027-12-21", sumAssured: 500_000, deathKind: "at_least", deathAmount: 500_000,
  };
  const s = licStatement(b, TODAY)!;
  assert.deepEqual(s.paidIn, { amount: 750_000, count: 15, single: false }, "the day the paying term ends is not a 16th premium");
  assert.deepEqual(s.received, { amount: 0, count: 0 });
  assert.equal(s.next!.date, "2027-12-21");
  assert.equal(licStatement(b, "2025-12-20")!.paidIn!.count, 14);
  assert.equal(licStatement(b, "2025-12-21")!.paidIn!.count, 15);
  assert.equal(licStatement(b, "2060-01-01")!.paidIn!.count, 15);
  assert.equal(licStatement({ ...b, mode: "M" }, "2060-01-01")!.paidIn!.count, 180);
  assert.equal(licView(b, "2026-12-20").yearly, 50_000);
  assert.equal(licView(b, TODAY).yearly, null, "premiums have ended");
  assert.equal(licView(b, TODAY).nothingDue, true, "and it is not 'no premium on file'");
});

test("a pension still being paid for has a yearly premium; a pension bought once has none", () => {
  const paying: LicFacts = { benefitKind: "pension", mode: "Q", premium: 10_000, payingTerm: 10, defermentYears: 10, commencement: "2024-01-01", payoutAmount: 60_000, payoutEveryMonths: 12, payoutStart: "2035-01-01" };
  const v = licView(paying, TODAY);
  assert.equal(v.yearly, 40_000);
  assert.equal(v.cover, null);
  assert.equal(v.noCoverToShow, true);
  assert.equal(v.nothingDue, false);
  const once = licView(pension, TODAY);
  assert.deepEqual([once.yearly, once.once, once.nothingDue, once.closed], [null, null, true, false]);
});

test("changing the answer: old values in hidden boxes never count, in either direction", () => {
  const all: LicFacts = {
    mode: "S", premium: 900_000, commencement: "2020-01-01", sumAssured: 1_000_000, term: 16, maturity: "2024-01-01",
    payoutAmount: 60_000, payoutEveryMonths: 12, payoutStart: "2021-01-01", payoutUntil: "life", guaranteedYears: 10,
    secondShare: 100, deathKind: "exact", deathAmount: 900_000,
  };
  const asPension = licView({ ...all, benefitKind: "pension" }, TODAY);
  assert.equal(asPension.closed, false, "an endowment's old maturity date does not end a pension");
  assert.equal(asPension.cover, null, "nor does its old sum assured count as cover");
  const asLump = { ...all, benefitKind: "lump_sum" as const, maturity: "2036-01-01" };
  assert.equal(licView(asLump, TODAY).cover, 1_000_000);
  assert.equal(licView(asLump, TODAY).once, 900_000);
  assert.equal(licIncoming(asLump, TODAY), null, "no income left over from the pension answer");
  const s = licStatement(asLump, TODAY)!;
  assert.deepEqual([s.received, s.next, s.guaranteedTill, s.afterBoth], [null, null, null, false]);
  // Question not answered: exactly the details that existed before 054.
  const old = licView({ ...all, maturity: "2036-01-01", policyState: "surrendered", stateDate: "2022-01-01" }, TODAY);
  assert.deepEqual([old.kind, old.state, old.cover, old.once], [null, "running", 1_000_000, 900_000]);
  assert.equal(licStatement(all, TODAY), null);
});

test("policies saved before 054 keep today's rules", () => {
  assert.equal(licView({ premium: 5_000, mode: "H", maturity: "2030-01-01", sumAssured: 200_000 }, TODAY).yearly, 10_000);
  assert.equal(licView({ premium: 5_000, mode: "H", maturity: "2030-01-01", sumAssured: 200_000 }, TODAY).cover, 200_000);
  const matured = licView({ premium: 5_000, mode: "H", maturity: "2026-12-20", sumAssured: 200_000 }, TODAY);
  assert.deepEqual([matured.state, matured.closed, matured.yearly, matured.cover, matured.stateDate], ["ended", true, null, null, "2026-12-20"]);
  assert.equal(licView({ premium: 5_000, mode: "H", maturity: TODAY }, TODAY).closed, false, "in force on its last day");
  assert.equal(licView({}, TODAY).nothingDue, false, "nothing typed is still 'no premium on file'");
  assert.equal(licView({ mode: "S" }, TODAY).nothingDue, false);
});

test("paid-up: premiums stop; cover, payouts and the amount on death are LIC's to say", () => {
  const b: LicFacts = {
    benefitKind: "money_back", mode: "Y", premium: 20_000, payingTerm: 20, term: 20, commencement: "2016-05-01", maturity: "2036-05-01",
    sumAssured: 400_000, payoutAmount: 80_000, payoutEveryMonths: 60, payoutStart: "2021-05-01", deathKind: "at_least", deathAmount: 400_000,
    maturityKind: "at_least", maturityAmount: 160_000, policyState: "paid_up", stateDate: "2024-05-01",
  };
  const v = licView(b, TODAY);
  assert.deepEqual([v.state, v.closed, v.cover, v.yearly, v.nothingDue], ["paid_up", false, null, null, true]);
  const s = licStatement(b, TODAY)!;
  assert.equal(s.askLic, true);
  assert.deepEqual(s.paidIn, { amount: 160_000, count: 8, single: false }, "2016 to 2023: none on the day it became paid-up");
  assert.deepEqual([s.received, s.next, s.death, s.maturity!.amount], [null, null, null, null]);
  assert.equal(licIncoming(b, TODAY), null);
  const noDate = licStatement({ ...b, stateDate: null }, TODAY)!;
  assert.equal(noDate.paidIn, null, "no date: not known, never a guess");
  assert.ok(noDate.missing.includes("stateDate"));
});

test("surrendered and claimed: payouts and premiums stop on that date, nothing more is coming", () => {
  for (const policyState of ["surrendered", "claimed"] as const) {
    const b = { ...pension, policyState, stateDate: "2024-06-15" };
    const v = licView(b, TODAY);
    assert.deepEqual([v.closed, v.state, v.stateDate, v.yearly, v.once], [true, policyState, "2024-06-15", null, null]);
    const s = licStatement(b, TODAY)!;
    assert.deepEqual(s.received, { amount: 30_000, count: 3 }, "2022, 2023 and 2024");
    assert.deepEqual([s.next, s.death], [null, null]);
    assert.equal(licIncoming(b, TODAY), null);
  }
});

test("payouts that stop on a date", () => {
  const b: LicFacts = { ...pension, payoutUntil: "date", payoutEnd: "2027-06-15" };
  assert.equal(licStatement(b, TODAY)!.next!.date, "2027-06-15", "the last date is still paid");
  assert.equal(licView(b, "2027-06-16").state, "ended");
  assert.equal(licStatement(b, "2030-01-01")!.received!.count, 6);
  const noEnd = licStatement({ ...b, payoutEnd: null }, TODAY)!;
  assert.equal(noEnd.received, null);
  assert.ok(noEnd.missing.includes("payoutEnd"));
  // An income that has finished while the policy runs on: open, but nothing more coming from it.
  const income: LicFacts = { ...b, benefitKind: "income", mode: "Y", payingTerm: 5, premium: 1000, payoutEnd: "2025-06-15", maturity: "2040-01-01", sumAssured: 100_000 };
  assert.equal(licView(income, TODAY).closed, false);
  assert.equal(licIncoming(income, TODAY), null);
});

test("joint pension: the amount on death is after both", () => {
  assert.equal(licStatement(pension, TODAY)!.afterBoth, false);
  assert.equal(licStatement({ ...pension, secondName: "Asha Rao", secondShare: 100 }, TODAY)!.afterBoth, true);
  assert.equal(licStatement({ ...pension, secondShare: 50 }, TODAY)!.afterBoth, true);
});

test("missing details are named, never counted as zero", () => {
  const s = licStatement({ benefitKind: "pension", mode: "S", premium: 500_000 }, TODAY)!;
  assert.deepEqual([s.received, s.next, s.death], [null, null, null]);
  assert.deepEqual(s.missing, ["payoutAmount", "payoutEveryMonths", "payoutStart", "deathKind"]);
  const noTerm = licStatement({ benefitKind: "lump_sum", mode: "Y", premium: 10_000, commencement: "2020-01-01" }, TODAY)!;
  assert.equal(noTerm.paidIn, null);
  assert.ok(noTerm.missing.includes("payingTerm"));
  assert.equal(licStatement({ ...pension, commencement: "2027-01-01" }, TODAY)!.paidIn!.amount, 0, "starts next month");
});

test("money coming in: now, later, and payouts too rare for a yearly total", () => {
  const now = licIncoming(pension, TODAY)!;
  assert.deepEqual([now.starts, now.perYear, now.date, now.forLife], ["now", 10_000, "2027-06-15", true]);
  const monthly = licIncoming({ ...pension, payoutEveryMonths: 1, payoutAmount: 5_000, payoutStart: "2021-07-15" }, TODAY)!;
  assert.equal(monthly.perYear, 60_000);
  const later = licIncoming({ ...pension, payoutStart: "2035-06-15" }, TODAY)!;
  assert.equal(later.starts, "later");
  const rare = licIncoming({ benefitKind: "money_back", payoutAmount: 80_000, payoutEveryMonths: 60, payoutStart: "2028-05-01", maturity: "2040-05-01" }, TODAY)!;
  assert.equal(rare.perYear, null);
  const noDate = licIncoming({ ...pension, payoutStart: null }, TODAY)!;
  assert.deepEqual([noDate.starts, noDate.amount, noDate.date, noDate.perYear], ["unknown", 10_000, null, null]);
  assert.deepEqual(incomingTotals([now, monthly, later, rare, noDate]), { now: 70_000, later: 10_000 });
});

test("how it was paid for is worked out, not stored", () => {
  assert.equal(howPaid({ mode: "S", payingTerm: 10 }), "single");
  assert.equal(howPaid({ mode: "Y", payingTerm: 15, term: 25 }), "limited");
  assert.equal(howPaid({ mode: "Y", payingTerm: 25, term: 25 }), "regular");
  assert.equal(howPaid({ mode: "Y" }), null);
  assert.equal(howPaid({ benefitKind: "pension", mode: "Y", payingTerm: 10, defermentYears: 10, term: 5 }), "regular");
});

test("the first pension is suggested one gap after the start or the waiting years", () => {
  const b: LicFacts = { benefitKind: "pension", commencement: "2020-03-31", payoutEveryMonths: 1 };
  assert.equal(suggestFirstPayout(b), "2020-04-30");
  assert.equal(suggestFirstPayout({ ...b, defermentYears: 5, payoutEveryMonths: 12 }), "2026-03-31");
  assert.equal(suggestFirstPayout({ ...b, benefitKind: "income" }), null, "only pensions follow this rule");
});

test("notes: only what is likely to be a typing mistake", () => {
  assert.deepEqual(checkBenefits(pension, TODAY), {}, "the founder's own 1% example raises nothing");
  assert.equal(checkBenefits({ ...pension, payoutStart: "2021-06-15" }, TODAY).payoutStart, "payout_before_start");
  assert.equal(checkBenefits({ ...pension, payoutStart: "2021-12-15" }, TODAY).payoutStart, "payout_too_early");
  assert.equal(checkBenefits({ ...pension, payoutAmount: 70_000, payoutEveryMonths: 1, payoutStart: "2021-07-15" }, TODAY).payoutAmount, "payout_high");
  assert.equal(checkBenefits({ ...pension, payoutUntil: "date", payoutEnd: "2020-01-01" }, TODAY).payoutEnd, "payout_end_before_start");
  assert.equal(checkBenefits({ ...pension, policyState: "claimed", stateDate: "2027-01-01" }, TODAY).stateDate, "state_future");
  assert.equal(checkBenefits({ ...pension, policyState: "claimed", stateDate: "2019-01-01" }, TODAY).stateDate, "state_before_start");
});

test("each kind asks only for its own boxes", () => {
  assert.equal(fieldApplies("pension", "sumAssured"), false);
  assert.equal(fieldApplies("pension", "guaranteedYears"), true);
  assert.equal(fieldApplies("cover_only", "payoutAmount"), false);
  assert.equal(fieldApplies("lump_sum", "maturityAmount"), true);
  assert.equal(fieldApplies(null, "payoutAmount"), false);
  assert.equal(fieldApplies(null, "maturity"), true);
});

test("no export column for what a policy pays is read back in as something else", () => {
  const known = new Set(Object.values(LIC_HEADER_WORDS).flat());
  for (const h of Object.values(LIC_EXPORT_PAYS)) assert.equal(known.has(normHeader(h)), false, h);
});

test("plan suggestions name only plans we know, once each", () => {
  const seen = new Set<number>();
  for (let no = 1; no < 1000; no++) {
    const k = suggestBenefitKind(no);
    if (!k) continue;
    assert.ok(BENEFIT_KINDS.includes(k));
    assert.ok(getLicPlan(no), `plan ${no} is in the directory`);
    seen.add(no);
  }
  assert.ok(seen.size > 40);
  assert.equal(suggestBenefitKind(758), "pension");
  assert.equal(suggestBenefitKind(871), "income");
  assert.equal(suggestBenefitKind(803), null, "a market linked pension fund is not suggested");
});
