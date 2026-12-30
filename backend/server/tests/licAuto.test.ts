/** The illustrator that opens from LIC's sheet (plan 2026-12-29). Rules read on real bonds; people invented. */
import { describe, test } from "node:test";
import assert from "node:assert/strict";

import { fillAuto, licStatement, type LicFacts } from "../../../shared/licBenefits";
import { licSheet, type LicSheetInput } from "../../../shared/licIllustration";
import { autoInput, autoStart, autoValues, type AutoSource } from "../../../shared/licAutoStart";

const TODAY = "2026-12-29";
const TARANG: LicSheetInput = { planNo: 178, benefitKind: "income", mode: "Y", premium: 40000, commencement: "2009-10-12", term: 57, payingTerm: 15, sumAssured: 550000 };
const UMANG: LicSheetInput = { planNo: 845, benefitKind: "income", mode: "Y", premium: 100000, commencement: "2019-09-19", term: 81, payingTerm: 15, sumAssured: 1300000 };
const sheet = (raw: LicSheetInput, till?: number) => { const r = licSheet(raw, TODAY, { name: "Asha", till }); assert.ok(r.sheet, JSON.stringify(r)); return r.sheet; };

describe("dates and amounts printed on real bonds", () => {
  test("Tarang from 12/10/2009 for 15 years: first income 12/10/2025, 5.5%", () => {
    const f = fillAuto(TARANG as LicFacts);
    assert.deepEqual([f.payoutStart, f.payoutAmount, f.deathKind, f.deathAmount], ["2025-10-12", 30250, "at_least", 550000]);
  });
  test("Umang from 19/09/2019 for 15 years, term 81: first income 19/09/2034, ends 19/09/2100", () => {
    const f = fillAuto(UMANG as LicFacts);
    assert.deepEqual([f.payoutStart, f.payoutAmount, f.maturity], ["2034-09-19", 104000, "2100-09-19"]);
  });
  test("what the agent typed wins; other plans, kinds and terms are left alone", () => {
    assert.equal(fillAuto({ ...TARANG, payoutAmount: 999 } as LicFacts).payoutAmount, 999);
    for (const x of [{ planNo: 936 }, { benefitKind: null }, { mode: "S" as const }, { payingTerm: 6 }, { sumAssured: null }]) {
      assert.equal(fillAuto({ ...TARANG, ...x } as LicFacts).payoutAmount, undefined, JSON.stringify(x));
    }
    assert.equal(licStatement({ ...TARANG, planNo: 936 }, TODAY)!.received, null);
  });
});

describe("the page", () => {
  test("income running: two payments so far, 15 premiums, ages from LIC's term", () => {
    const s = sheet(TARANG);
    assert.deepEqual([s.paidIn, s.received, s.receivedCount, s.net], [600000, 60500, 2, 10500]);
    assert.deepEqual([s.age, s.auto!.from, s.auto!.ageFromSheet, s.auto!.premiumsLeft], [60, null, true, false]); // 43 in 2009
    // 85 on 12 Oct 2051: payments 2025 to 2051 are 27.
    assert.deepEqual(s.rows.at(-1), { age: 85, year: 2051, paidIn: 600000, received: 816750, death: 550000, net: 766750 });
  });
  test("income not begun is shown, and ends the year before 100", () => {
    const s = sheet(UMANG, 100);
    assert.deepEqual([s.received, s.auto!.from, s.till!.max], [0, "2034-09", 99]);
    // 2034 to 2099 is 66 payments: none at 100, when the sum assured is paid instead.
    assert.equal(s.rows.at(-1)!.received, 66 * 104000);
  });
  test("a Tarang bonus moves from death to received when premiums end", () => {
    const s = sheet({ ...TARANG, commencement: "2013-09-09", accruedKind: "bonus", accruedAmount: 300000 });
    assert.deepEqual([s.received, s.death.amount], [0, 850000]);
    const last = s.rows.at(-1)!;
    assert.equal(last.death, 550000);
    assert.equal((last.received - 300000) % 30250, 0);
    assert.deepEqual(s.auto!.bonus, { amount: 300000, paid: "2028-09" });
  });
  test("an Umang bonus stays with the amount on death", () => {
    const s = sheet({ ...UMANG, accruedKind: "bonus", accruedAmount: 200000 });
    assert.ok(s.rows.every((r) => r.death === 1500000) && s.rows.at(-1)!.received % 104000 === 0);
  });
  test("a typed exact amount on death never gets a bonus added again", () => {
    assert.equal(sheet({ ...TARANG, deathKind: "exact", deathAmount: 700000, accruedKind: "bonus", accruedAmount: 99999 }).death.amount, 700000);
  });
  test("a young person gets ten-year steps, so the table stays short", () => {
    assert.deepEqual(sheet(UMANG, 99).rows.map((r) => r.age), [30, 40, 50, 60, 70, 80, 90, 99]);
  });
  test("a small child has no page", () => {
    const r = licSheet({ ...UMANG, planNo: 745, commencement: "2025-01-01", term: 97 }, TODAY, { name: "x" });
    assert.ok(!r.sheet && r.reason === "young");
  });
});

describe("from LIC's sheet", () => {
  const row = { policyNo: "900000001", holderName: "ASHA RAO", doc: "2013-09-09", planNo: 178, licTerm: 57, mode: "Y", instPrem: 202028, flag: null, status: "due", dueDate: "2026-09-09", chosenTerm: null };
  const detail = (p: object, more: object = {}) => ({ policy: { ...row, ...p }, payments: [], today: TODAY, bond: null, older: null, dueList: null, ...more }) as unknown as AutoSource;

  test("ten years is ruled out while LIC still asks for premiums", () => {
    assert.deepEqual(autoStart(detail({}))!.terms, [15, 20]);
    assert.equal(autoStart(detail({ chosenTerm: 20 }))!.typed.payingTerm, 20);
  });
  test("the client's link, drawn from what is saved, equals the advisor's page", () => {
    const a = autoStart(detail({}))!;
    const typed = { sumAssured: 3000000, payingTerm: 15, entryAge: null, bonus: 500000 };
    const page = licSheet(autoInput(a, typed), TODAY, { name: "Asha", till: 90 });
    const saved = licSheet(autoValues(a, typed) as LicSheetInput, TODAY, { name: "Asha", till: 90 });
    assert.ok(page.sheet);
    assert.deepEqual(saved, page);
    assert.ok(!("payoutAmount" in autoValues(a, typed)) && !("dob" in autoValues(a, typed)), "worked-out values are not saved as typed");
  });
  test("other plans, single premium, a six-year term and amounts typed on the full form are left alone", () => {
    for (const p of [{ planNo: 936 }, { mode: "S" }, { chosenTerm: 6 }]) assert.equal(autoStart(detail(p)), null);
    assert.equal(autoStart(detail({}, { bond: { planNo: 178, benefitKind: "income", payoutAmount: 27500 } })), null);
  });
  test("nothing typed gives no figures", () => {
    const a = autoStart(detail({}))!;
    const r = licSheet(autoInput(a, a.typed), TODAY, { name: "x" });
    assert.ok(!r.sheet && r.reason === "missing");
  });
});
