/**
 * Which boxes the advisor is asked to check on a motor, term or life policy.
 *
 * Run:  npx tsx --test backend/server/tests/readFlags.test.ts
 */

import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { fieldsToCheck, isPension, isSinglePremium, isThirdPartyOnly, isWholeLife, labelsNotInText, notPrinted } from "../../../shared/readFlags";
import { EXTRACTION_FIELDS } from "../services/extractionFields";

const check = (type: "motor" | "term" | "life" | "travel", data: Record<string, any> | null) =>
  fieldsToCheck(type, EXTRACTION_FIELDS[type], data);

const motor = {
  policyholder_name: "Test Person", insurer: "Some General", policy_number: "P1", vehicle_registration_no: "XX01AB1234",
  make_and_model: "Some Car", idv: 500000, premium: 12000, coverage_type: "Package Policy",
  policy_start_date: "2026-03-26", policy_expiry_date: "2027-03-25",
};
const life = {
  policyholder_name: "Test Person", life_assured_name: "Test Person", insurer: "Some Life", policy_number: "L1", plan_name: "Some Plan",
  sum_assured: 500000, premium: 50000, premium_frequency: "Annual", policy_term_years: 20, premium_paying_term_years: 10,
  start_date: "2018-03-15", maturity_date: "2038-03-15",
};
const { maturity_date: _m, ...rest } = life;
const term = { ...rest, cover_end_date: "2038-03-15" };

describe("complete policies", () => {
  test("nothing to check", () => {
    assert.deepEqual(check("motor", motor), {});
    assert.deepEqual(check("life", life), {});
    assert.deepEqual(check("term", term), {});
  });

  test("optional fields left blank are not flagged", () => {
    assert.deepEqual(check("motor", { ...motor, plan_name: null, engine_number: null, ncb_percent: null, od_expiry_date: null }), {});
  });
});

describe("missing", () => {
  test("every required field is flagged when blank", () => {
    for (const [type, data] of [["motor", motor], ["life", life], ["term", term]] as const) {
      for (const key of Object.keys(data)) assert.equal(check(type, { ...data, [key]: null })[key], "missing", `${type}.${key}`);
    }
  });

  test("a policy typed in by hand, another type, or no data is not flagged", () => {
    assert.deepEqual(check("motor", { __by_hand: true }), {});
    assert.deepEqual(check("travel", {}), {});
    assert.deepEqual(check("motor", null), {});
  });
});

describe("policies that do not have a field", () => {
  test("third-party-only motor has no IDV", () => {
    for (const s of ["Third Party Only", "Liability Only Policy", "Act Only", "TP only", "Act Liability", "Third Party Liability"]) {
      assert.equal(isThirdPartyOnly({ coverage_type: s }), true, s);
      assert.deepEqual(check("motor", { ...motor, coverage_type: s, idv: null }), {}, s);
      assert.deepEqual(check("motor", { ...motor, coverage_type: s, idv: 0 }), {}, s);
    }
    for (const s of ["Package (Own Damage + Third Party)", "Bundled 1 yr OD and 3 yr TP", "Comprehensive", "Standalone Own Damage", null]) {
      assert.equal(isThirdPartyOnly({ coverage_type: s }), false, String(s));
    }
  });

  test("single premium has no paying term or frequency", () => {
    assert.deepEqual(check("life", { ...life, premium_frequency: "Single", premium_paying_term_years: null }), {});
    assert.deepEqual(check("life", { ...life, premium_frequency: null, premium_paying_term_years: null, _unparsed: { premium_paying_term_years: "Single Pay" } }), {});
    assert.equal(isSinglePremium({ plan_name: "Some Single Premium Endowment Plan" }), true);
    assert.equal(isSinglePremium({ premium_frequency: "Annual", plan_name: "Some Plan" }), false);
  });

  test("whole life has no term or end date", () => {
    const whole = { ...term, policy_term_years: null, cover_end_date: null };
    assert.deepEqual(check("term", { ...whole, _unparsed: { policy_term_years: "Whole Life" } }), {});
    assert.deepEqual(check("life", { ...life, plan_name: "Some Whole Life Plan", policy_term_years: null, maturity_date: null }), {});
    assert.equal(isWholeLife({ cover_till_age: 99 }), true);
    assert.equal(isWholeLife({ cover_till_age: 75, plan_name: "Lifetime Income Plan" }), false);
  });

  test("LIC whole-life plans whose name does not say so may leave the term and maturity date off", () => {
    const bare = { ...life, policy_term_years: null, maturity_date: null };
    for (const plan_name of ["LIC's Jeevan Tarang Policy (With Profits)", "JEEVAN UMANG"]) assert.deepEqual(check("life", { ...bare, plan_name }), {}, plan_name);
    assert.deepEqual(check("life", { ...bare, plan_name: "Jeevan Labh" }), { policy_term_years: "missing", maturity_date: "missing" });
    assert.deepEqual(check("life", { ...life, plan_name: "Jeevan Umang", maturity_date: "2008-03-15" }), { maturity_date: "before_start" });
  });

  test("a pension plan needs no sum assured, term, frequency or maturity date", () => {
    const pension = { ...life, sum_assured: null, premium_frequency: null, policy_term_years: null, premium_paying_term_years: null, maturity_date: null };
    for (const plan_name of ["LIC's New Jeevan Shanti", "Jeevan Akshay-VI", "Some Immediate Annuity Plan", "Some Pension Plus", "Click to Retire"]) {
      assert.equal(isPension({ plan_name }), true, plan_name);
      assert.deepEqual(check("life", { ...pension, plan_name }), {}, plan_name);
    }
    assert.deepEqual(check("life", { ...pension, plan_name: "Saral Pension", premium: null }), { premium: "missing" });
    for (const plan_name of ["Marriage Endowment / Educational Annuity Plan", "Jeevan Anand", "Jeevan Labh", "Lifetime Income Plan", null]) assert.equal(isPension({ plan_name }), false, String(plan_name));
  });

  test("a bundled motor policy with both end dates needs no single one", () => {
    const both = { ...motor, policy_expiry_date: null, od_expiry_date: "2027-03-25", tp_expiry_date: "2029-03-25" };
    assert.deepEqual(check("motor", both), {});
    assert.deepEqual(check("motor", { ...both, od_expiry_date: null }), { policy_expiry_date: "missing" });
  });
});

describe("not printed in the document", () => {
  const F = EXTRACTION_FIELDS.life;
  const gone = (data: Record<string, any>) => notPrinted("life", F, data);

  test("the old Jeevan Anand bond prints no maturity date: said plainly, not flagged, not worked out", () => {
    for (const plan_name of ["Jeevan Anand", "LIC's JEEVAN ANAND (With Profits)"]) {
      const bond = { ...life, plan_name, maturity_date: null };
      assert.deepEqual(gone(bond), ["maturity_date"]);
      assert.deepEqual(check("life", bond), {});
      assert.equal(bond.maturity_date, null);
    }
    const newer = { ...life, plan_name: "LIC's New Jeevan Anand", maturity_date: null };
    assert.deepEqual(gone(newer), []);
    assert.deepEqual(check("life", newer), { maturity_date: "missing" });
    assert.deepEqual(gone({ ...life, plan_name: "Jeevan Anand" }), [], "a date the advisor added is simply shown");
  });

  test("a label nowhere in the text is not printed; a label that is there stays a please check", () => {
    const filler = "Policy schedule. Life assured. Sum assured. ".repeat(10);
    const bare = { ...life, premium_paying_term_years: null, maturity_date: null };
    assert.deepEqual(labelsNotInText("life", bare, filler), ["maturity_date", "premium_paying_term_years"]);
    assert.deepEqual(labelsNotInText("life", bare, filler + "Date of Matu rity  Premium Pay ing Term"), []);
    assert.deepEqual(labelsNotInText("life", bare, "too short to tell"), []);
    assert.deepEqual(labelsNotInText("life", { ...bare, _unparsed: { maturity_date: "see page 4" } }, filler), ["premium_paying_term_years"]);
    const read = { ...bare, _not_printed: ["maturity_date", "premium_paying_term_years"] };
    assert.deepEqual(gone(read), ["premium_paying_term_years", "maturity_date"]);
    assert.deepEqual(check("life", read), {});
  });
});

describe("doubtful", () => {
  test("words we could not read, on any field", () => {
    assert.deepEqual(check("motor", { ...motor, ncb_percent: null, _unparsed: { ncb_percent: "see schedule" } }), { ncb_percent: "unread" });
    assert.deepEqual(check("life", { ...life, premium_paying_term_years: null, _unparsed: { premium_paying_term_years: "Regular" } }), { premium_paying_term_years: "unread" });
  });

  test("amounts the old cleaner damaged, without touching the stored policy", () => {
    const old = { ...motor, idv: 0.5, premium: 0, policy_expiry_date: "12/03/2027" };
    const copy = structuredClone(old);
    assert.deepEqual(check("motor", old), { idv: "unlikely", premium: "unlikely", policy_expiry_date: "unread" });
    assert.deepEqual(old, copy);
  });

  test("an end date that is not after the start", () => {
    assert.deepEqual(check("motor", { ...motor, policy_expiry_date: "2026-03-26" }), { policy_expiry_date: "before_start" });
    assert.deepEqual(check("life", { ...life, maturity_date: "2008-03-15" }), { maturity_date: "before_start" });
  });

  test("quoted words that are not in the document, or do not hold the value", () => {
    const src = (inText: boolean, valueInExcerpt: boolean | null) => ({ field_sources: { premium: { excerpt: "x", inText, valueInExcerpt } } });
    assert.deepEqual(check("life", { ...life, ...src(true, true) }), {});
    assert.deepEqual(check("life", { ...life, ...src(true, null) }), {});
    assert.deepEqual(check("life", { ...life, ...src(false, true) }), { premium: "not_confirmed" });
    assert.deepEqual(check("life", { ...life, ...src(true, false) }), { premium: "not_confirmed" });
  });

  test("an amount with paise that is in the quoted words is not doubted, even if it was stored as a mismatch", () => {
    const src = (excerpt: string) => ({ field_sources: { premium: { excerpt, inText: true, valueInExcerpt: false } } });
    assert.deepEqual(check("term", { ...term, premium: 1234.56, ...src("Installment premium including GST n 1,234.56") }), {});
    assert.deepEqual(check("term", { ...term, premium: 1234.56, ...src("Installment premium including GST n 1,334.56") }), { premium: "not_confirmed" });
    assert.deepEqual(check("term", { ...term, premium: 1234.56, ...src("no amount here") }), { premium: "not_confirmed" });
  });

  test("a value the advisor entered is not doubted, but a required blank still shows", () => {
    assert.deepEqual(check("motor", { ...motor, premium: 5, _edited: ["premium"] }), {});
    assert.deepEqual(check("motor", { ...motor, premium: null, _edited: ["premium"] }), { premium: "missing" });
  });
});

describe("values whose shape is wrong", () => {
  test("a 17-character chassis number never has I, O or Q", () => {
    assert.equal(check("motor", { ...motor, chassis_number: "MA1IXXAAA1XX00000" }).chassis_number, "letters");
    assert.deepEqual(check("motor", { ...motor, chassis_number: "MA11XXAAA1XX00000" }), {});
    // Older and imported vehicles have other lengths: no rule to apply.
    assert.deepEqual(check("motor", { ...motor, chassis_number: "OLD-IO-12345" }), {});
  });

  test("a no-claim bonus is one of the usual steps", () => {
    assert.equal(check("motor", { ...motor, ncb_percent: 30 }).ncb_percent, "bonus");
    for (const n of [0, 20, 25, 35, 45, 50]) assert.deepEqual(check("motor", { ...motor, ncb_percent: n }), {}, String(n));
  });

  test("not once the advisor has changed the box", () => {
    assert.deepEqual(check("motor", { ...motor, ncb_percent: 30, chassis_number: "MA1IXXAAA1XX00000", _edited: ["ncb_percent", "chassis_number"] }), {});
  });
});

describe("own damage and third party ending on different days", () => {
  test("a bundled policy asks for both end dates", () => {
    assert.deepEqual(check("motor", { ...motor, coverage_type: "Bundled" }), { od_expiry_date: "missing", tp_expiry_date: "missing" });
    assert.deepEqual(check("motor", { ...motor, coverage_type: "Bundled", od_expiry_date: "2027-03-25", tp_expiry_date: "2031-03-25" }), {});
  });

  test("a period over a year asks when the own-damage cover ends", () => {
    const long = { ...motor, policy_expiry_date: "2031-03-25" };
    assert.deepEqual(check("motor", long), { od_expiry_date: "missing" });
    // Three years of both covers is sold too. With the date there, nothing to ask.
    assert.deepEqual(check("motor", { ...long, od_expiry_date: "2031-03-25" }), {});
    assert.deepEqual(check("motor", { ...long, coverage_type: "Standalone Third Party", idv: 0 }), {});
  });
});

describe("the second look at the document text", () => {
  test("its doubts are shown until the advisor changes the box", () => {
    const d = { ...motor, chassis_number: null, _doubts: { premium: "not_confirmed", chassis_number: "missing" } };
    assert.deepEqual(check("motor", d), { premium: "not_confirmed", chassis_number: "missing" });
    assert.deepEqual(check("motor", { ...d, _edited: ["premium", "chassis_number"] }), {});
  });
});
