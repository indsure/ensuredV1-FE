/**
 * The second look: do the values agree with the document's own text?
 *
 * Every policy here is made up.
 *
 * Run:  npx tsx --test backend/server/tests/textCheck.test.ts
 */

import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { amountsIn, datesIn, doubtsFromText } from "../../../shared/textCheck";

const PAD = "Certificate of insurance cum policy schedule for a private car. ".repeat(4);
const TEXT = `${PAD}Policy No. AB/12/000123  Registration No. XX 01 AB 1234  Engine No. ENG12345  Chassis No. MAT00000000000001
  From 05/03/2026 to Midnight of 04-Mar-2027  Total IDV 4,50,000  NCB (%) 25  Net Premium 10,000.00  CGST 900.00  SGST 900.00  Total Premium Payable 11,800.00`;
const GOOD = {
  policy_number: "AB/12/000123", vehicle_registration_no: "XX01AB1234", engine_number: "ENG12345", chassis_number: "MAT00000000000001",
  idv: 450000, premium: 11800, ncb_percent: 25, policy_start_date: "2026-03-05", policy_expiry_date: "2027-03-04",
};
const motor = (change: Record<string, unknown>, text = TEXT) => doubtsFromText("motor", { ...GOOD, ...change }, text);

describe("motor", () => {
  test("values that match raise nothing", () => assert.deepEqual(motor({}), {}));

  test("a value the document does not print", () => {
    assert.deepEqual(motor({ policy_number: "AB/12/000128" }), { policy_number: "not_confirmed" });
    assert.deepEqual(motor({ engine_number: "ENGI2345" }), { engine_number: "not_confirmed" });
    assert.deepEqual(motor({ idv: 45000 }), { idv: "not_confirmed" });
    assert.deepEqual(motor({ policy_start_date: "2026-05-03" }), { policy_start_date: "not_confirmed" });
  });

  test("the premium before GST is printed too, and is still caught", () => {
    assert.deepEqual(motor({ premium: 10000 }), { premium: "not_confirmed" });
  });

  test("the bonus of the policy before this one", () => {
    assert.deepEqual(motor({ ncb_percent: 20 }), { ncb_percent: "not_confirmed" });
    const t = `${PAD}\nEXPIRING NCB | 25 | NCB % | 35\n`;
    assert.equal(doubtsFromText("motor", { ncb_percent: 25 }, t).ncb_percent, "not_confirmed");
    assert.deepEqual(doubtsFromText("motor", { ncb_percent: 35 }, t), {});
    assert.deepEqual(doubtsFromText("motor", { ncb_percent: 20 }, `${PAD} no bonus printed`), {});
  });

  test("the scan that was saved with the wrong bonus", () => {
    const scan = readFileSync(join(process.cwd(), "backend/server/tests/fixtures/motor_car_universal_sompo_scan_vision.txt"), "utf-8");
    assert.equal(doubtsFromText("motor", { ncb_percent: 20, premium: 4840, idv: 99900 }, scan).ncb_percent, "not_confirmed");
    assert.deepEqual(doubtsFromText("motor", { ncb_percent: 35, premium: 4840, idv: 99900, chassis_number: "XXX0XXXXX0XX00000", engine_number: "XX00000" }, scan), {});
  });

  test("an empty chassis box when the document has one", () => {
    assert.deepEqual(motor({ chassis_number: null }), { chassis_number: "missing" });
  });
});

describe("term", () => {
  const T = `${PAD}Policy number 000111222  Sum assured 1 Crore  Commencement date 01/04/2026  Policy term 35 years  Premium 25,000`;
  const good = { policy_number: "000111222", sum_assured: 10000000, premium: 25000, start_date: "2026-04-01", policy_term_years: 35 };

  test("a sum in crore matches, and a wrong one does not", () => {
    assert.deepEqual(doubtsFromText("term", good, T), {});
    assert.deepEqual(doubtsFromText("term", { ...good, sum_assured: 1000000 }, T), { sum_assured: "not_confirmed" });
  });

  test("an end date that follows from the term is right though it is not printed", () => {
    assert.deepEqual(doubtsFromText("term", { ...good, cover_end_date: "2061-04-01" }, T), {});
    assert.deepEqual(doubtsFromText("term", { ...good, cover_end_date: "2061-03-31" }, T), {});
    assert.deepEqual(doubtsFromText("term", { ...good, cover_end_date: "2060-04-01" }, T), { cover_end_date: "not_confirmed" });
  });
});

describe("limits", () => {
  test("other types and documents without text are left alone", () => {
    assert.deepEqual(doubtsFromText("health", { premium: 1 }, TEXT), {});
    assert.deepEqual(doubtsFromText("life", { premium: 1 }, TEXT), {});
    assert.deepEqual(doubtsFromText("motor", { premium: 1 }, "too short"), {});
  });

  test("dates and amounts as insurers write them", () => {
    for (const d of ["05/03/2026", "05-Mar-2026", "5 March 2026", "Mar 05, 2026", "2026-03-05", "05.03.26"]) assert.ok(datesIn(` ${d} `).has("2026-03-05"), d);
    assert.ok(amountsIn("Rs. 50 lakh").includes(5000000));
  });
});
