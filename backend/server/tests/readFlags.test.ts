/**
 * Which boxes the advisor is asked to check on a motor, term or life policy.
 *
 * Run:  npx tsx --test backend/server/tests/readFlags.test.ts
 */

import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { fieldsToCheck, isSinglePremium, isThirdPartyOnly, isWholeLife } from "../../../shared/readFlags";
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
    assert.deepEqual(check("life", { ...bare, plan_name: "Jeevan Anand" }), { policy_term_years: "missing", maturity_date: "missing" });
    assert.deepEqual(check("life", { ...life, plan_name: "Jeevan Umang", maturity_date: "2008-03-15" }), { maturity_date: "before_start" });
  });

  test("a bundled motor policy with both end dates needs no single one", () => {
    const both = { ...motor, policy_expiry_date: null, od_expiry_date: "2027-03-25", tp_expiry_date: "2029-03-25" };
    assert.deepEqual(check("motor", both), {});
    assert.deepEqual(check("motor", { ...both, od_expiry_date: null }), { policy_expiry_date: "missing" });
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

  test("a value the advisor entered is not doubted, but a required blank still shows", () => {
    assert.deepEqual(check("motor", { ...motor, premium: 5, _edited: ["premium"] }), {});
    assert.deepEqual(check("motor", { ...motor, premium: null, _edited: ["premium"] }), { premium: "missing" });
  });
});
