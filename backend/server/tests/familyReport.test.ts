/**
 * Family report model.
 *
 * Run:
 *   npx tsx --test backend/server/tests/familyReport.test.ts
 *
 * Names are made up.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildCard, buildFamilyReport, buildTodo, joinNames, problemsOf, renewingOn, safeMembers, type FamilyReportInput } from "../../../shared/familyReport";

const capped = {
  final_verdict: { summary: "Big bills get cut.", key_failure_points: ["a", "b", "c", "d"] },
  recommendations: {
    critical_actions: [{ action: "Port it" }, { action: "Add top-up" }, { action: "Third" }],
    should_port_to_better_policy: { recommendation: "Yes", reason: "Room rent cap." },
  },
  claim_risk_analysis: {
    room_rent: { limit_type: "percentage" },
    co_payment: { exists: false },
    sub_limits: { exists: true },
  },
  supplementary_coverage: { modern_treatments: { covered: true } },
};

const health = (id: string, holder: string, score: number | null, renews: string | null, report: any = capped): FamilyReportInput => ({
  id, type: "health", holder, insurer: "National", plan: "Mediclaim", cover: 1000000, renews, score, report,
});

test("health card: caps, verdict, port", () => {
  const c = buildCard(health("p1", "Rajesh Mehta", 30, "2026-12-13"));
  assert.equal(c.advice, "switch");
  assert.deepEqual(c.pains, ["a", "b", "c"]);
  assert.deepEqual(c.actions, ["Port it", "Add top-up"]);
  assert.deepEqual(c.port, { rec: "yes", reason: "Room rent cap." });
  assert.equal(c.noFindings, false);
});

test("score 70 is keep, 69 is switch (same rule as the Policies list)", () => {
  assert.equal(buildCard(health("p", "A", 70, null)).advice, "keep");
  assert.equal(buildCard(health("p", "A", 69, null)).advice, "switch");
  assert.equal(buildCard(health("p", "A", null, null)).advice, null);
});

test("non-health: no Keep/Switch and no port, even with a score and report", () => {
  const motor = buildCard({ id: "m", type: "motor", holder: "A", insurer: null, plan: null, cover: 500000, renews: null, score: 18, motorVerdict: "Own damage only, no add-ons", report: capped });
  assert.equal(motor.advice, null);
  assert.equal(motor.port, null);
  assert.equal(motor.motorVerdict, "Own damage only, no add-ons");
  const term = buildCard({ id: "t", type: "term", holder: "A", insurer: null, plan: null, cover: null, renews: null, score: null, report: null });
  assert.equal(term.noFindings, false);
  assert.equal(term.motorVerdict, null);
});

test("health with no report says so instead of showing blanks", () => {
  const c = buildCard(health("p", "A", 55, null, null));
  assert.equal(c.noFindings, true);
  assert.deepEqual(c.pains, []);
});

test("members keep name and relation only", () => {
  const m = safeMembers([{ name: "Asha", relation: "spouse", dob: "1980-01-01", mobile: "9999999999" }, { dob: "x" }, "junk"]);
  assert.deepEqual(m, [{ name: "Asha", relation: "spouse" }]);
  assert.equal(JSON.stringify(m).includes("1980"), false);
  assert.deepEqual(safeMembers(null), []);
});

test("structured problems only; modern treatments only when not covered", () => {
  assert.deepEqual(problemsOf(capped), ["room_rent", "sub_limits"]);
  assert.deepEqual(problemsOf({ claim_risk_analysis: { room_rent: { limit_type: "none" }, co_payment: { exists: true, applies_to: "seniors_only" } }, supplementary_coverage: { modern_treatments: { covered: false } } }), ["co_payment_seniors", "modern_not_covered"]);
  assert.deepEqual(problemsOf(null), []);
  assert.deepEqual(problemsOf({ claim_risk_analysis: { room_rent: { limit_type: "unclear" } } }), []);
  // The spellings stored reports actually carry (found on the local dev database, 2026-12-02).
  assert.deepEqual(problemsOf({ claim_risk_analysis: { room_rent: { limit_type: "specific_amount" } } }), ["room_rent"]);
  assert.deepEqual(problemsOf({ claim_risk_analysis: { room_rent: { limit_type: "percentage_of_si" } } }), ["room_rent"]);
  // A room category paid in full, with no deduction, is not a cap.
  assert.deepEqual(problemsOf({ claim_risk_analysis: { room_rent: { limit_type: "room_category", penalty_type: "none" } } }), []);
  // A co-pay on a few named treatments is not a family-wide problem.
  assert.deepEqual(problemsOf({ claim_risk_analysis: { co_payment: { exists: true, applies_to: "specific_treatments" } } }), []);
  assert.deepEqual(problemsOf({ claim_risk_analysis: { co_payment: { exists: true, applies_to: "all_claims" } } }), ["co_payment"]);
});

test("family: shared problems need two policies; switch groups by renewal date", () => {
  const m = buildFamilyReport([
    health("p1", "Rajesh Mehta", 65, "2026-12-13"),
    health("p2", "Amit Mehta", 30, "2026-12-13"),
    health("p3", "Rohan Mehta", 25, "2027-01-05", { ...capped, claim_risk_analysis: { room_rent: { limit_type: "none" } } }),
    health("p4", "Old One", 80, "2027-03-01"),
  ]);
  assert.equal(m.healthScored, 4);
  assert.equal(m.switchCount, 3);
  assert.deepEqual(m.switchGroups, [
    { renews: "2026-12-13", holders: ["Amit Mehta", "Rajesh Mehta"] },
    { renews: "2027-01-05", holders: ["Rohan Mehta"] },
  ]);
  const room = m.shared.find((s) => s.key === "room_rent");
  assert.deepEqual(room, { key: "room_rent", holders: ["Rajesh Mehta", "Amit Mehta", "Old One"], count: 3, of: 4 });
  assert.equal(m.firstRenewal, "2026-12-13");
  // Switch cards come first, earliest renewal first.
  assert.deepEqual(m.cards.map((c) => c.id), ["p2", "p1", "p3", "p4"]);
  assert.deepEqual(m.notOnFile, ["term", "life", "motor"]);
});

test("a problem in one policy only is not 'shared'", () => {
  const m = buildFamilyReport([health("p1", "A", 30, null), health("p2", "B", 30, null, { ...capped, claim_risk_analysis: {} })]);
  assert.equal(m.shared.length, 0);
});

test("LIC counts as life on file, and its due date can be the first renewal", () => {
  const m = buildFamilyReport([health("p1", "A", 30, "2027-02-01")], { licCount: 1, licNextDue: "2026-12-20" });
  assert.equal(m.notOnFile.includes("life"), false);
  assert.equal(m.firstRenewal, "2026-12-20");
});

test("empty family", () => {
  const m = buildFamilyReport([]);
  assert.equal(m.cards.length, 0);
  assert.equal(m.switchGroups.length, 0);
  assert.equal(m.firstRenewal, null);
  assert.deepEqual(m.notOnFile, ["health", "term", "life", "motor"]);
});

test("joinNames", () => {
  assert.equal(joinNames([]), "");
  assert.equal(joinNames(["A"]), "A");
  assert.equal(joinNames(["A", "B"]), "A and B");
  assert.equal(joinNames(["A", "B", "C"]), "A, B and C");
});

test("card order: health to switch, other health, then other types", () => {
  const m = buildFamilyReport([
    { id: "m", type: "motor", holder: "A", insurer: null, plan: null, cover: 1, renews: "2026-12-05", score: 18, report: null },
    health("k", "B", 82, "2027-04-01"),
    health("s", "C", 40, "2027-06-01"),
  ]);
  assert.deepEqual(m.cards.map((c) => c.id), ["s", "k", "m"]);
});

test("action plan: one switch line per date with its shared problem, then ask, never empty", () => {
  const m = buildFamilyReport([
    health("p1", "Rajesh Mehta", 65, "2026-12-13"),
    health("p2", "Amit Mehta", 30, "2026-12-13"),
    health("p3", "Rohan Mehta", 25, "2027-01-05"),
  ]);
  const todo = buildTodo(m);
  assert.deepEqual(todo[0], { kind: "switch", renews: "2026-12-13", holders: ["Amit Mehta", "Rajesh Mehta"], reason: "room_rent" });
  assert.equal(todo[1].kind, "switch");
  assert.deepEqual(todo[2], { kind: "ask", types: ["term", "life", "motor"] });
  assert.deepEqual(renewingOn(m, "2026-12-13"), ["Amit Mehta", "Rajesh Mehta"]);
  assert.deepEqual(renewingOn(m, null), []);
  const all = buildFamilyReport([
    health("k", "A", 90, null, { ...capped, claim_risk_analysis: {} }),
    { id: "t", type: "term", holder: "A", insurer: null, plan: null, cover: 1, renews: null, score: null, report: null },
    { id: "l", type: "life", holder: "A", insurer: null, plan: null, cover: 1, renews: null, score: null, report: null },
    { id: "m", type: "motor", holder: "A", insurer: null, plan: null, cover: 1, renews: null, score: null, report: null },
  ]);
  assert.deepEqual(buildTodo(all), [{ kind: "none" }]);
});
