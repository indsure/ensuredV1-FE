/**
 * Reading LIC policies from an agent's Excel / CSV table (frontend/client/src/lib/licSheetImport.ts).
 * Plan: docs/plans/2026-12-17-lic-hand-entry-excel.md. Synthetic numbers and names only (public repo).
 *
 * Run: npx tsx --test backend/server/tests/licSheetImport.test.ts
 */

import { test } from "node:test";
import assert from "node:assert/strict";

import {
  rowsFromTable, readDate, readMoney, readMode, readPlan, readPlanTerm, readPolicyNo, LicSheetError, type Cell,
} from "../../../frontend/client/src/lib/licSheetImport";
import { LIC_EXPORT, LIC_MODE_WORDS, LIC_TEMPLATE_HEADERS } from "../../../frontend/client/src/lib/licColumns";
import { planImport } from "../services/lic/bondValues";

const t = (rows: unknown[][]): Cell[][] => rows.map((r) => r.map((v) => ({ v })));

test("our own template reads back", () => {
  const rows = rowsFromTable(t([
    [...LIC_TEMPLATE_HEADERS],
    ["123456789", "Asha Rao", 936, 21, 16, "Yearly", "24,500", "5,00,000", "28/03/2015", "28-03-2036", "05.07.1980", "Ravi Rao", "Husband"],
  ]));
  assert.deepEqual(rows, [{
    row: 2,
    values: {
      policyNo: "123456789", holderName: "Asha Rao", planNo: 936, term: 21, payingTerm: 16, mode: "Y",
      premium: 24500, sumAssured: 500000, commencement: "2015-03-28", maturity: "2036-03-28", dob: "1980-07-05",
      nomineeName: "Ravi Rao", nomineeRelation: "Husband",
    },
  }]);
});

test("our own export's LIC sheet reads back (export -> fill in -> import)", () => {
  const head = [LIC_EXPORT.name, LIC_EXPORT.policyNo, LIC_EXPORT.plan, LIC_EXPORT.mode, LIC_EXPORT.premium,
    "Premiums owed", "Status", LIC_EXPORT.term, LIC_EXPORT.commencement, LIC_EXPORT.sumAssured, LIC_EXPORT.maturity];
  const rows = rowsFromTable(t([
    head,
    ["Asha Rao", "123456789", "Jeevan Labh (936)", LIC_MODE_WORDS.H, 12250, 1, "Paid", 21, "2015-03-28", 500000, ""],
    ["Ravi Rao", "123456788", "Single Premium Endowment (917)", LIC_MODE_WORDS.S, 90000, 0, "Paid", 12, "2014-01-02", "", ""],
  ]));
  assert.equal(rows[0].values.planNo, 936);
  assert.equal(rows[0].values.mode, "H");
  assert.equal(rows[0].values.holderName, "Asha Rao");
  assert.equal(rows[0].values.sumAssured, 500000);
  assert.equal(rows[1].values.mode, "S");
  // and the server accepts what the reader produced
  const plan = planImport(rows, { saved: new Set(), onSheets: new Set() });
  assert.deepEqual(plan.results.map((r) => r.status), ["ready", "ready"]);
});

test("an agent's own sheet: title rows above, Pln/Tm in one cell, totals line under", () => {
  const rows = rowsFromTable(t([
    ["My LIC customers 2026"],
    [""],
    ["S.No", "Pol No.", "Name of Policy Holder", "Pln/Tm", "Mode", "Inst Prem", "S.A.", "DOC"],
    [1, 123456789, "ASHA RAO", "936-21-16", "Qly", "Rs. 6,125/-", "500000", "28 Mar 2015"],
    [2, 123456788, "RAVI RAO", "149/21", "SSS", 1200, 200000, "01-Sep-2010"],
    ["", "", "Total", "", "", 7325, "", ""],
  ]));
  assert.equal(rows.length, 2, "totals line skipped");
  assert.equal(rows[0].row, 4, "row numbers as Excel shows them");
  assert.deepEqual(
    { ...rows[0].values },
    { policyNo: "123456789", holderName: "ASHA RAO", planNo: 936, term: 21, payingTerm: 16, mode: "Q", premium: 6125, sumAssured: 500000, commencement: "2015-03-28" },
  );
  assert.equal(rows[1].values.mode, "M", "SSS is monthly");
  assert.equal(rows[1].values.commencement, "2010-09-01");
  assert.equal(rows[1].values.payingTerm, undefined);
});

test("header words match exactly: 'Premium paying term' is not Premium, 'Nominee name' is not Name", () => {
  const rows = rowsFromTable(t([
    ["Policy No", "Nominee Name", "Premium Paying Term", "Name", "Premium"],
    ["123456789", "Ravi", 16, "Asha", 5000],
  ]));
  assert.equal(rows[0].values.holderName, "Asha");
  assert.equal(rows[0].values.nomineeName, "Ravi");
  assert.equal(rows[0].values.payingTerm, 16);
  assert.equal(rows[0].values.premium, 5000);
});

test("no policy number column -> no_header; nothing under the header -> empty", () => {
  assert.throws(() => rowsFromTable(t([["Name", "Phone"], ["Asha", "98"]])), (e: unknown) => e instanceof LicSheetError && e.code === "no_header");
  assert.throws(() => rowsFromTable(t([["Policy number", "Name"]])), (e: unknown) => e instanceof LicSheetError && e.code === "empty");
});

test("policy numbers Excel shortened are caught", () => {
  assert.deepEqual(readPolicyNo({ v: 912346000, z: "0.00E+00" }), { value: "912346000", shortened: true });
  assert.deepEqual(readPolicyNo({ v: "9.12346E+08" }), { value: "9.12346E+08", shortened: true });
  assert.deepEqual(readPolicyNo({ v: 123456789, z: "General" }), { value: "123456789", shortened: false });
  assert.deepEqual(readPolicyNo({ v: " 123 456 789 " }), { value: "123456789", shortened: false });
  // the server refuses the shortened text form
  const plan = planImport([{ row: 2, values: { policyNo: "9.12346E+08", holderName: "Asha" } }], { saved: new Set(), onSheets: new Set() });
  assert.equal(plan.results[0].problem, "bad_value");
});

test("dates: day first, future dates allowed, two-digit years and nonsense left for the server to refuse", () => {
  assert.equal(readDate("05/06/1980"), "1980-06-05");
  assert.equal(readDate("2096-06-23"), "2096-06-23");
  assert.equal(readDate("28-Sept-2015"), "2015-09-28");
  assert.equal(readDate("31/02/2020"), "31/02/2020");
  assert.equal(readDate("05/06/80"), "05/06/80");
  assert.equal(readDate(""), null);
  assert.equal(readDate(new Date(1980, 5, 5)), "1980-06-05");
});

test("money, plan, mode", () => {
  assert.equal(readMoney("1,00,000"), 100000);
  assert.equal(readMoney("₹ 24,500.50"), 24500.5);
  assert.equal(readMoney("Rs.12000/-"), 12000);
  assert.equal(readMoney("about 5000"), "about 5000");
  assert.equal(readPlan("Jeevan Anand (915)"), 915);
  assert.equal(readPlan("915"), 915);
  assert.deepEqual(readPlanTerm("936 / 21 / 16"), { planNo: 936, term: 21, payingTerm: 16 });
  assert.equal(readMode("Half-Yearly"), "H");
  assert.equal(readMode("ECS"), "M");
  assert.equal(readMode("Weekly"), "Weekly", "unknown words go to the server, which refuses them");
});
