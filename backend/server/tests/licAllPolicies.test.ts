/**
 * Every LIC policy shows once, from its newest sheet. Run:
 *   npx tsx --test backend/server/tests/licAllPolicies.test.ts
 * Made-up names and numbers only.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { olderPolicies, previousDuePeriods, uploadChanges, type DueWithSheet, type PaidWithSheet } from "../services/lic/allPolicies";

const due = (uploadId: number, period: string, policyNo: string, o: Partial<DueWithSheet> = {}): DueWithSheet => ({
  uploadId, period, batch: null, createdAt: `2026-12-22T11:${String(uploadId).padStart(2, "0")}:00Z`,
  policyNo, holderName: `NAME ${policyNo}`, doc: "2020-04-17", planNo: 945, licTerm: 70, mode: "Y", fup: "2026-04", flag: null,
  instPrem: 1000, dueCount: 1, totalPrem: 1000, estComm: 50, ...o,
});
const paid = (uploadId: number, period: string, policyNo: string, o: Partial<PaidWithSheet> = {}): PaidWithSheet => ({
  uploadId, period, batch: 1, createdAt: `2026-12-22T11:${String(uploadId).padStart(2, "0")}:00Z`,
  policyNo, holderName: `NAME ${policyNo}`, planNo: 955, term: 20, dueDate: `${period}-06`, riskDate: "2024-01-06", adjDate: `${period}-08`,
  premium: 8900, commission: 445, ...o,
});

test("six lists and a one-policy newest list: every other policy still shows, once", () => {
  const rows = [
    due(10, "2026-04", "A"), due(10, "2026-04", "B"), due(11, "2026-05", "A"), due(11, "2026-05", "C"),
    due(14, "2026-11", "A", { totalPrem: 3000 }), due(14, "2026-11", "M"), due(15, "2026-12", "M"),
  ];
  const r = olderPolicies(rows, [paid(9, "2026-01", "P"), paid(9, "2026-01", "M")], 15);
  assert.deepEqual(r.map((x) => x.policyNo), ["A", "C", "B", "P"]);
  const a = r[0];
  assert.deepEqual(a.lastSheet, { kind: "due", period: "2026-11", batch: null });
  assert.equal(a.lastDue?.totalPrem, 3000);
  assert.equal(a.sheetCount, 3);
  assert.deepEqual(r[3].lastSheet, { kind: "commission", period: "2026-01", batch: 1 });
  assert.equal(r[3].mode, null);
  for (const x of r) assert.ok(!("status" in x), "an older policy is never called paid or overdue");
});

test("the sheet's month decides, not the upload order", () => {
  // October was uploaded after November.
  const r = olderPolicies([due(20, "2026-11", "A", { instPrem: 2 }), due(21, "2026-10", "A", { instPrem: 1 }), due(1, "2026-12", "Z")], [], 1);
  assert.equal(r[0].lastSheet.period, "2026-11");
  assert.equal(r[0].instPrem, 2);
  // The same month twice: the later upload.
  const s = olderPolicies([due(21, "2026-11", "A", { instPrem: 2 }), due(20, "2026-11", "A", { instPrem: 1 })], [], null);
  assert.equal(s.length, 1);
  assert.equal(s[0].instPrem, 2);
});

test("no due list at all: commission-sheet policies still show", () => {
  const r = olderPolicies([], [paid(9, "2026-01", "P"), paid(12, "2026-02", "P", { dueDate: "2026-02-06" })], null);
  assert.equal(r.length, 1);
  assert.equal(r[0].lastPaid?.dueDate, "2026-02-06");
});

test("a policy on the newest list knows the month it was on before; the same month is not an update", () => {
  const m = previousDuePeriods([due(1, "2026-10", "A"), due(2, "2026-11", "A"), due(3, "2026-12", "A"), due(4, "2026-12", "A"), due(4, "2026-12", "B")], 4);
  assert.equal(m.get("A"), "2026-11");
  assert.equal(m.has("B"), false);
});

test("an upload says new, updated or kept for each policy", () => {
  const rows = ["A", "B", "S", "N", "N"].map((policyNo) => ({ policyNo, holderName: policyNo }));
  const before = [{ policyNo: "A", period: "2026-10" }, { policyNo: "B", period: "2026-12" }];
  const c = uploadChanges({ kind: "due", period: "2026-11", rows }, before, [], new Set(["S"]));
  assert.deepEqual(c.map((x) => [x.policyNo, x.change, x.from]), [["A", "updated", "2026-10"], ["B", "kept", "2026-12"], ["S", "updated", null], ["N", "new", null]]);
  // A payment is always added, even from an older month.
  const p = uploadChanges({ kind: "commission", period: "2026-11", rows }, before, [], new Set());
  assert.equal(p[1].change, "updated");
});
