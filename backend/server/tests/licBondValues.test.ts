/**
 * LIC policies typed by hand or imported from Excel: the per-row import check.
 * Plan: docs/plans/2026-12-17-lic-hand-entry-excel.md. Synthetic numbers and names only (public repo).
 *
 * Run: npx tsx --test backend/server/tests/licBondValues.test.ts
 */

import { test } from "node:test";
import assert from "node:assert/strict";

import { planImport, countStatuses, excelMarks, EDITABLE } from "../services/lic/bondValues";

const ctx = (saved: string[] = [], onSheets: string[] = []) => ({ saved: new Set(saved), onSheets: new Set(onSheets) });

test("a complete row is ready and carries its parsed values", () => {
  const { results, ready } = planImport(
    [{ row: 2, values: { policyNo: "123456789", holderName: "  Asha   Rao ", planNo: 936, term: 21, mode: "Y", premium: 24500, sumAssured: 500000, commencement: "2015-03-28", maturity: "2036-03-28" } }],
    ctx(),
  );
  assert.equal(results[0].status, "ready");
  assert.deepEqual(results[0].checks, []);
  assert.equal(ready.length, 1);
  assert.equal(ready[0].values.holderName, "Asha Rao", "spaces tidied like hand entry");
});

test("problems: no number, no name, a value the form would refuse", () => {
  const { results, ready } = planImport(
    [
      { row: 2, values: { holderName: "Asha Rao" } },
      { row: 3, values: { policyNo: "123456789" } },
      { row: 4, values: { policyNo: "123456780", holderName: "Ravi", maturity: "31-02-2030" } },
      { row: 5, values: { policyNo: "12345", holderName: "Ravi" } },
      { row: 6, values: { policyNo: "123456781", holderName: "   " } },
    ],
    ctx(),
  );
  assert.deepEqual(results.map((r) => [r.status, r.problem, r.field]), [
    ["problem", "no_policy_no", undefined],
    ["problem", "no_name", undefined],
    ["problem", "bad_value", "maturity"],
    ["problem", "bad_value", "policyNo"],
    ["problem", "bad_value", "holderName"],
  ]);
  assert.equal(ready.length, 0);
});

test("the same number twice in one file: the second is listed against the first", () => {
  const { results, ready } = planImport(
    [
      { row: 2, values: { policyNo: "123456789", holderName: "Asha Rao" } },
      { row: 9, values: { policyNo: "123456789", holderName: "Asha Rao" } },
    ],
    ctx(),
  );
  assert.equal(results[1].status, "repeated");
  assert.equal(results[1].firstRow, 2);
  assert.equal(ready.length, 1);
});

test("D7: a policy with saved details is skipped, never replaced", () => {
  const { results, ready } = planImport([{ row: 2, values: { policyNo: "123456789", holderName: "Asha Rao" } }], ctx(["123456789"]));
  assert.equal(results[0].status, "saved_already");
  assert.equal(ready.length, 0);
});

test("checks are flags, the row still goes in; a round number off every sheet is flagged", () => {
  const { results, ready } = planImport(
    [
      { row: 2, values: { policyNo: "912346000", holderName: "Asha Rao", sumAssured: 500123 } },
      { row: 3, values: { policyNo: "912347000", holderName: "Ravi" } },
    ],
    ctx([], ["912347000"]),
  );
  assert.deepEqual(results[0].checks.sort(), ["odd_sum", "round_number"]);
  assert.deepEqual(results[1].checks, [], "on the agent's own sheet, so not suspicious");
  assert.equal(results[1].onSheet, true);
  assert.equal(ready.length, 2);
});

test("counts add up", () => {
  const { results } = planImport(
    [
      { row: 2, values: { policyNo: "123456789", holderName: "A" } },
      { row: 3, values: { policyNo: "123456789", holderName: "A" } },
      { row: 4, values: { policyNo: "123456788", holderName: "B" } },
      { row: 5, values: { holderName: "C" } },
      { row: 6, values: { policyNo: "912346000", holderName: "D" } },
    ],
    ctx(["123456788"]),
  );
  assert.deepEqual(countStatuses(results), { ready: 2, toCheck: 1, savedAlready: 1, repeated: 1, problem: 1, onSheet: 0 });
});

test("marks say every value came from the file", () => {
  assert.deepEqual(excelMarks({ policyNo: "1", holderName: "A" }), { policyNo: { from: "excel" }, holderName: { from: "excel" } });
});

test("hand entry and import share one rule: an empty name is refused", () => {
  assert.throws(() => EDITABLE.holderName.parse("   "));
  assert.equal(EDITABLE.holderName.parse(" Asha "), "Asha");
});
