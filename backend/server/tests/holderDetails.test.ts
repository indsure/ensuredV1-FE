/**
 * Customer details read from policies, and the auto-attach rule.
 *
 * Run:
 *   npx tsx --test backend/server/tests/holderDetails.test.ts
 *
 * All names and numbers below are made up. The repo is public.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  normaliseMobile,
  normaliseEmail,
  normaliseDob,
  dobAgreesWithAge,
  holderFromDataEntry,
  takeHolderFromHealthIdentity,
  currentPeriodStart,
} from "../../../shared/holderDetails";
import { sameName, nameTokens } from "../../../shared/personNames";
import { certainCustomer } from "../services/customerLink";
import { buildExtractionPrompt, EXTRACTION_FIELDS } from "../services/extractionFields";
import { MASTER_AUDIT_PROMPT } from "../promptTemplate";

const DOC = "Proposer Ramesh Kumar Mobile No : 98765 43210 Email: ramesh.k@example.com Call 1800 266 9725";

test("mobile: a real one, with prefixes, and only if it is in the document", () => {
  assert.equal(normaliseMobile("9876543210", DOC), "9876543210");
  assert.equal(normaliseMobile("+91 98765 43210", DOC), "9876543210");
  assert.equal(normaliseMobile("09876543210", DOC), "9876543210");
  assert.equal(normaliseMobile("9123456789", DOC), null, "not in the document");
});

test("mobile: toll-free, landline, masked and short numbers are rejected", () => {
  assert.equal(normaliseMobile("1800 266 9725", DOC), null);
  assert.equal(normaliseMobile("18002669725"), null);
  assert.equal(normaliseMobile("022 6783 7800"), null);
  assert.equal(normaliseMobile("98******10"), null);
  assert.equal(normaliseMobile("98765"), null);
  assert.equal(normaliseMobile(null), null);
});

test("email: valid and in the document; masked ones are rejected", () => {
  assert.equal(normaliseEmail("Ramesh.K@Example.com", DOC), "ramesh.k@example.com");
  assert.equal(normaliseEmail("ra*****@example.com", DOC), null);
  assert.equal(normaliseEmail("other@example.com", DOC), null);
});

test("dob: real dates only, not future, not before 1900", () => {
  const today = new Date("2026-11-30T00:00:00Z");
  assert.equal(normaliseDob("1990-03-05", today), "1990-03-05");
  assert.equal(normaliseDob("2001-02-29", today), null);
  assert.equal(normaliseDob("1899-12-31", today), null);
  assert.equal(normaliseDob("2027-01-01", today), null);
  assert.equal(normaliseDob("05/03/1990", today), null);
});

test("dob must agree with the printed age, within a year", () => {
  assert.equal(dobAgreesWithAge("1976-03-27", 49, "2025-12-05"), true);
  assert.equal(dobAgreesWithAge("1976-03-27", 50, "2025-12-05"), true, "age next birthday");
  assert.equal(dobAgreesWithAge("1976-03-27", 30, "2025-12-05"), false);
  assert.equal(dobAgreesWithAge("1976-03-27", null, "2025-12-05"), true, "nothing to compare");
});

test("life/term: details come out, a wrong DOB is dropped", () => {
  const ok = holderFromDataEntry(
    { proposer_dob: "1990-03-05", life_assured_dob: "1990-03-05", proposer_mobile: "9876543210", proposer_email: "ramesh.k@example.com" },
    DOC,
    { policyholder_name: "Ramesh Kumar", life_assured_name: "Ramesh Kumar", age_at_entry: 35, start_date: "2025-06-01" },
  );
  assert.deepEqual(ok, { name: "Ramesh Kumar", dob: "1990-03-05", mobile: "9876543210", email: "ramesh.k@example.com", life_assured_dob: "1990-03-05" });

  const wrong = holderFromDataEntry(
    { proposer_dob: "1980-01-12", life_assured_dob: "1980-01-12", proposer_mobile: "1800 266 9725" },
    DOC,
    { policyholder_name: "Ramesh Kumar", age_at_entry: 25, start_date: "2025-06-01" },
  );
  assert.equal(wrong, null, "DOB off by 20 years and a toll-free number leave nothing");
});

test("health: details are taken out of identity, so the stored report never has them", () => {
  const identity: any = {
    insured_names: ["Sunita Rao", "Kiran Rao"],
    ages: [48, 20],
    members: [
      { name: "Sunita Rao", dob: "1977-05-02", relation: "self" },
      { name: "Kiran Rao", dob: "1990-01-01", relation: "Son" },
    ],
    proposer_name: "Sunita Rao",
    proposer_dob: "1977-05-02",
    proposer_mobile: "9876543210",
    proposer_email: null,
  };
  const h = takeHolderFromHealthIdentity(identity, DOC, "2025-06-01", new Date("2026-11-30T00:00:00Z"));
  assert.equal(h?.dob, "1977-05-02");
  assert.equal(h?.mobile, "9876543210");
  assert.deepEqual(h?.members, [
    { name: "Sunita Rao", dob: "1977-05-02", relation: "self" },
    { name: "Kiran Rao", dob: null, relation: "son" }, // printed age 20, DOB says 35: dropped
  ]);
  for (const k of ["members", "proposer_name", "proposer_dob", "proposer_mobile", "proposer_email"]) {
    assert.equal(k in identity, false, `${k} must be deleted from identity`);
  }
  assert.deepEqual(identity.insured_names, ["Sunita Rao", "Kiran Rao"], "the rest of identity is untouched");
});

test("names: titles, initials and word order do not matter; extra words do", () => {
  assert.equal(sameName("Mr. Vikas Shah", "SHAH VIKAS"), true);
  assert.equal(sameName("Ravi Kumar A", "Ravi Kumar"), true);
  assert.equal(sameName("Vikas Shah", "Vikas Kumar Shah"), false);
  assert.equal(sameName("Vikas", "Vikas"), false, "one word is never certain");
  assert.deepEqual(nameTokens("Smt. Sri Baby Asha"), ["asha"]);
});

test("auto-attach: phone alone never attaches; phone + name does; two matches attach none", () => {
  const book = [
    { id: "father", name: "Girish Mehta", phone: "9876543210", email: null, dob: null },
    { id: "son", name: "Rohan Girish Mehta", phone: null, email: null, dob: "2001-04-04" },
  ];
  assert.equal(certainCustomer(book, "Rohan Girish Mehta", { name: null, dob: null, mobile: "9876543210", email: null }), null,
    "the son's policy with the father's phone stays unfiled");
  assert.equal(certainCustomer(book, "Girish Mehta", { name: null, dob: null, mobile: "9876543210", email: null }), "father");
  assert.equal(certainCustomer(book, "Mr Rohan Girish Mehta", { name: null, dob: "2001-04-04", mobile: null, email: null }), "son");
  assert.equal(certainCustomer(book, "Rohan Girish Mehta", null), null, "name alone never attaches");
  const twins = [...book, { id: "dup", name: "Girish Mehta", phone: "9876543210", email: null, dob: null }];
  assert.equal(certainCustomer(twins, "Girish Mehta", { name: null, dob: null, mobile: "9876543210", email: null }), null);
});

test("prompts ask for the details, and life/term never store them in extracted_data", () => {
  const term = buildExtractionPrompt("term");
  for (const k of ["proposer_dob", "life_assured_dob", "proposer_mobile", "proposer_email"]) {
    assert.ok(term.includes(`"${k}"`), `term prompt asks for ${k}`);
    assert.equal(EXTRACTION_FIELDS.term.some((f) => f.key === k), false, `${k} is not an extracted_data field`);
    assert.equal(EXTRACTION_FIELDS.life.some((f) => f.key === k), false);
  }
  assert.equal(buildExtractionPrompt("motor").includes("proposer_mobile"), false);
  assert.ok(MASTER_AUDIT_PROMPT.includes('"proposer_mobile"'));
  assert.ok(MASTER_AUDIT_PROMPT.includes("toll-free"));
});

test("health ages are checked against THIS policy year, not the first year of cover", () => {
  // A renewed floater: cover began 2022, this year's schedule runs 15 Jun 2026 to 14 Jun 2027.
  assert.equal(currentPeriodStart("2027-06-14", 1), "2026-06-15");
  assert.equal(currentPeriodStart("2027-06-14", 3), "2024-06-15");
  assert.equal(currentPeriodStart(null, 1), null);
  const identity: any = {
    insured_names: ["Asha Rao"],
    ages: [49],
    members: [{ name: "Asha Rao", dob: "1977-05-02", relation: "self" }],
    proposer_name: "Asha Rao",
    proposer_dob: "1977-05-02",
  };
  const h = takeHolderFromHealthIdentity(identity, DOC, currentPeriodStart("2027-06-14", 1));
  assert.equal(h?.dob, "1977-05-02", "age 49 on 15 Jun 2026 agrees with 1977");
});

test("floater birthdays: members only, not the holder, not someone who is already a customer", async () => {
  const { floaterBirthdays } = await import("../../../shared/holderDetails");
  const customers = new Map([
    ["c1", { name: "Sunita Rao", phone: "9876543210" }],
    ["c2", { name: "Kiran Rao", phone: null }],
  ]);
  const members = [
    { name: "Sunita Rao", dob: "1977-05-02", relation: "self" },
    { name: "Kiran Rao", dob: "2001-01-01", relation: "son" },
    { name: "Meera Rao", dob: "2015-08-09", relation: "daughter" },
    { name: "Baby Rao", dob: null, relation: "daughter" },
  ];
  const pol = (id: string) => ({ id, customer_id: "c1", client_phone: null, holder_details: { name: "Sunita Rao", dob: null, mobile: null, email: null, members } });
  const out = floaterBirthdays([pol("p1"), pol("p2")], customers, sameName);
  assert.deepEqual(out, [{ id: "p1:2", name: "Meera Rao", dob: "2015-08-09", relation: "daughter", holder: "Sunita Rao", phone: "9876543210" }]);
});
