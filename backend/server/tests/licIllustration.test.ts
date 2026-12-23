/** The LIC illustrator's figures (plan 2026-12-21, section 5). Invented people, known answers. */
import { describe, test } from "node:test";
import assert from "node:assert/strict";

import { ageOn, firstNameGuess, licSheet, type LicSheet, type LicSheetInput } from "../../../shared/licIllustration";

const TODAY = "2026-12-22";
/** The founder's example: 10 lakh once in June 2021, 10,000 a year for life, the price back on death. */
const RAMESH: LicSheetInput = {
  benefitKind: "pension", mode: "S", premium: 1000000, commencement: "2021-06-15", defermentYears: 0, planNo: 857,
  payoutAmount: 10000, payoutEveryMonths: 12, payoutStart: "2022-06-15", payoutUntil: "life",
  deathKind: "exact", deathAmount: 1000000, dob: "1960-03-10",
};
const sheet = (raw: LicSheetInput, till?: number, today = TODAY): LicSheet => {
  const r = licSheet(raw, today, { name: "Ramesh", till });
  assert.ok(r.sheet, JSON.stringify(r));
  return r.sheet;
};
const reason = (raw: LicSheetInput) => { const r = licSheet(raw, TODAY, { name: "x" }); return r.sheet ? null : r.reason; };

describe("the founder's example", () => {
  test("today: 50,000 + 10,00,000 - 10,00,000 = + 50,000", () => {
    const s = sheet(RAMESH);
    assert.deepEqual([s.paidIn, s.received, s.receivedCount, s.death.amount, s.net], [1000000, 50000, 5, 1000000, 50000]);
    assert.equal(s.next?.date, "2027-06-15");
    assert.equal(s.age, 66);
  });
  test("lives till 85: 23 payments, and a row every 5 years", () => {
    const s = sheet(RAMESH);
    assert.deepEqual(s.till, { by: "age", value: 85, min: 75, max: 100 });
    assert.deepEqual(s.rows.map((r) => r.age), [70, 75, 80, 85]);
    // Turns 85 on 10 Mar 2045: June 2022 to June 2044 is 23 payments.
    assert.deepEqual(s.rows.at(-1), { age: 85, year: 2045, paidIn: 1000000, received: 230000, death: 1000000, net: 230000 });
  });
  test("the slider is held between 75 and 100", () => {
    assert.equal(sheet(RAMESH, 78).rows.at(-1)!.received, 160000); // March 2038: June 2022 to June 2037
    assert.equal(sheet(RAMESH, 100).till!.value, 100);
    assert.equal(sheet(RAMESH, 60).till!.value, 75);
    assert.equal(sheet(RAMESH, 2050).till!.value, 85, "a year saved before the date of birth was added is not an age");
  });
  test("someone already 88 starts from the next birthday", () => {
    const s = sheet({ ...RAMESH, dob: "1938-03-10" });
    assert.deepEqual(s.till, { by: "age", value: 89, min: 89, max: 100 });
    assert.equal(s.rows.length, 1);
  });
});

describe("no date of birth", () => {
  test("runs on years", () => {
    const s = sheet({ ...RAMESH, dob: null });
    assert.equal(s.age, null);
    assert.deepEqual(s.till, { by: "year", value: 2041, min: 2027, max: 2066 });
    assert.deepEqual(s.rows.map((r) => r.year), [2031, 2036, 2041]);
    assert.equal(s.rows.at(-1)!.received, 200000); // June 2022 to June 2041
    assert.equal(sheet({ ...RAMESH, dob: null }, 80).till!.value, 2041, "an age is not a year");
  });
});

describe("what the shared page must never carry", () => {
  test("no date of birth, person, number or exact future day", () => {
    const s = sheet({ ...RAMESH, secondName: "SITA DEVI", secondShare: 50, annuityOption: "Option J", policyNo: "900000001", nomineeName: "MOHAN" } as LicSheetInput);
    const text = JSON.stringify(s);
    for (const bad of ["1960", "03-10", "SITA", "Option J", "900000001", "MOHAN", "2021-06-15"]) assert.ok(!text.includes(bad), bad);
    assert.equal(s.afterBoth, true);
    assert.equal(s.secondShare, 50);
  });
});

describe("only what can be stood behind", () => {
  test("'at least' on death shows today and nothing for the future", () => {
    const s = sheet({ ...RAMESH, deathKind: "at_least" });
    assert.equal(s.till, null);
    assert.deepEqual(s.rows, []);
    assert.equal(s.net, 50000);
  });
  test("nothing on death counts as nothing", () => {
    const s = sheet({ ...RAMESH, deathKind: "none", deathAmount: 700000 });
    assert.equal(s.net, 50000 - 1000000);
  });
  test("other kinds, closed, paid-up, waiting and half-typed policies have no page", () => {
    assert.equal(reason({ ...RAMESH, benefitKind: "lump_sum" }), "kind");
    assert.equal(reason({ ...RAMESH, benefitKind: null }), "kind");
    assert.equal(reason({ ...RAMESH, policyState: "surrendered", stateDate: "2025-01-01" }), "closed");
    assert.equal(reason({ ...RAMESH, policyState: "paid_up", stateDate: "2025-01-01" }), "paid_up");
    assert.equal(reason({ ...RAMESH, defermentYears: 10, payoutStart: "2032-06-15" }), "not_started");
    const r = licSheet({ ...RAMESH, deathKind: null, commencement: null }, TODAY, { name: "x" });
    assert.ok(!r.sheet && r.reason === "missing" && r.missing.includes("deathKind") && r.missing.includes("commencement"));
  });
  test("an immediate pension in its first year is shown, with nothing received yet", () => {
    const s = sheet({ ...RAMESH, commencement: "2026-11-01", payoutStart: "2027-11-01" });
    assert.deepEqual([s.received, s.net], [0, 0]);
  });
});

describe("other shapes", () => {
  test("a rising pension adds the same amount every year", () => {
    const s = sheet({ ...RAMESH, yearlyIncreasePct: 3 });
    assert.equal(s.received, 10000 + 10300 + 10600 + 10900 + 11200);
    assert.equal(s.pays.amount, 11500);
  });
  test("payments that stop on a date: the slider stops there too", () => {
    const s = sheet({ ...RAMESH, payoutUntil: "date", payoutEnd: "2041-06-15" });
    assert.equal(s.till!.max, 81); // turns 81 in March 2041, 82 after the last payment
    assert.equal(s.till!.value, 81);
    assert.equal(s.rows.at(-1)!.received, 190000);
  });
  test("an income plan still taking premiums: later premiums count as paid in", () => {
    const s = sheet({
      benefitKind: "income", mode: "Y", premium: 50000, payingTerm: 15, term: 40, commencement: "2015-04-01", maturity: "2055-04-01", sumAssured: 500000,
      payoutAmount: 20000, payoutEveryMonths: 12, payoutStart: "2021-04-01", payoutUntil: "life", deathKind: "exact", deathAmount: 600000, dob: "1975-01-05",
      maturityKind: "exact", maturityAmount: 500000,
    });
    assert.deepEqual([s.paidIn, s.paidCount, s.received], [600000, 12, 120000]);
    assert.equal(s.rows[0].age, 55); // January 2030
    assert.equal(s.rows[0].paidIn, 750000, "15 premiums, never 16");
    assert.equal(s.till!.max, 80, "maturity in April 2055, aged 80");
    assert.deepEqual(s.maturity, { date: "2055-04-01", kind: "exact", amount: 500000 });
    assert.deepEqual(s.bar, { by: "age", from: 40, paidTill: 55, paysFrom: 46, now: 51, to: 80 });
  });
  test("born on 29 February", () => {
    const s = sheet({ ...RAMESH, dob: "1960-02-29" });
    assert.equal(s.rows.at(-1)!.received, 230000);
    assert.equal(ageOn("1960-02-29", "2025-02-28"), 64);
  });
});

test("the suggested name skips initials", () => {
  assert.equal(firstNameGuess("S RAMESH KUMAR"), "RAMESH");
  assert.equal(firstNameGuess("Ravi K"), "Ravi");
  assert.equal(firstNameGuess("A B"), "A B");
  assert.equal(firstNameGuess("रमेश कुमार"), "रमेश");
});
