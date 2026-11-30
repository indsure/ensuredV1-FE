import { test } from "node:test";
import assert from "node:assert/strict";
import { parseExtra, licPlanReply, ridersReply, monthName, licTotalsLines } from "../src/core/extras.js";
import { ruleIntent } from "../src/core/intents.js";

test("parseExtra: LIC plan, LIC policy, LIC list", () => {
  assert.deepEqual(parseExtra("LIC plan 945"), { kind: "lic_plan", no: 945 });
  assert.deepEqual(parseExtra("plan no 936"), { kind: "lic_plan", no: 936 });
  assert.deepEqual(parseExtra("what is plan 149/77?"), { kind: "lic_plan", no: 149 });
  assert.deepEqual(parseExtra("945 plan kya hai"), { kind: "lic_plan", no: 945 });
  assert.deepEqual(parseExtra("lic policy 912345678"), { kind: "lic_policy", policyNo: "912345678" });
  assert.deepEqual(parseExtra("LIC 912345678"), { kind: "lic_policy", policyNo: "912345678" });
  for (const s of ["lic", "LIC due", "lic pending", "my lic premium due list", "lic ka baaki", "show lic dues"]) {
    assert.deepEqual(parseExtra(s), { kind: "lic_due" }, s);
  }
});

test("parseExtra: riders, birthdays, family", () => {
  assert.deepEqual(parseExtra("critical illness riders"), { kind: "riders", type: "Critical Illness", company: null, word: null });
  assert.equal((parseExtra("room rent riders from Care") as any).company, "Care Health");
  assert.equal((parseExtra("room rent riders from Care") as any).type, "Room Rent Waiver");
  assert.equal(parseExtra("add a rider")?.kind, undefined);
  for (const s of ["birthdays", "upcoming birthdays", "whose birthday is this week?", "birthdays this month", "janmdin"]) {
    assert.deepEqual(parseExtra(s), { kind: "birthdays" }, s);
  }
  assert.deepEqual(parseExtra("Sunita's family"), { kind: "family", name: "sunita" });
  assert.deepEqual(parseExtra("Ramesh Kumar ki family"), { kind: "family", name: "ramesh kumar" });
  assert.deepEqual(parseExtra("family of Sunita"), { kind: "family", name: "sunita" });
  // "weakest policies" / "lowest scores" already belong to the book view (bookAsk).
  assert.equal(parseExtra("weakest policies"), null);
  assert.equal(ruleIntent("lowest scores"), "book");
});

test("parseExtra: change type and retry; never steals a person edit", () => {
  assert.deepEqual(parseExtra("change type to motor"), { kind: "retype", to: "motor" });
  assert.deepEqual(parseExtra("change the policy type to term"), { kind: "retype", to: "term" });
  assert.deepEqual(parseExtra("this is a travel policy"), { kind: "retype", to: "travel" });
  assert.deepEqual(parseExtra("it's a car policy, not health"), { kind: "retype", to: "motor" });
  assert.deepEqual(parseExtra("set as other"), { kind: "retype", to: "other" });
  assert.equal(parseExtra("change Amit's phone to 98123 45678"), null);
  assert.equal(parseExtra("this is Ramesh's policy"), null);
  assert.deepEqual(parseExtra("retry"), { kind: "retry" });
  assert.deepEqual(parseExtra("try again please"), { kind: "retry" });
  assert.equal(parseExtra("check it again"), null);
});

test("existing phrasings keep their intents", () => {
  assert.equal(ruleIntent("birthday message for Ramesh"), "draft");
  assert.equal(ruleIntent("wish Aniket happy birthday"), "draft");
  assert.equal(ruleIntent("renewals"), "renewals");
  assert.equal(ruleIntent("compare Optima Secure vs Care Supreme"), "compare");
  assert.equal(ruleIntent("find Sunita"), "lookup");
  assert.equal(ruleIntent("my motor policies"), "clients");
  assert.equal(ruleIntent("LIC due"), "extra");
  assert.equal(ruleIntent("critical illness riders"), "extra");
});

test("LIC plan reply: known plan with details, unknown plan, sibling numbers", () => {
  const r = licPlanReply(936);
  assert.match(r, /LIC plan 936: \*.+\*/);
  assert.match(licPlanReply(999), /don't have LIC plan 999/);
});

test("riders reply: filtered, capped, with the confirm line", () => {
  const r = ridersReply({ type: "Critical Illness", company: null, word: null });
  assert.match(r, /^🧩 Riders critical illness \(\d+\):/);
  assert.match(r, /confirm with the insurer/);
  assert.ok(r.split("\n").filter((l) => l.startsWith("• ")).length <= 8);
  assert.match(ridersReply({ type: null, company: null, word: null }), /Which rider\?/);
});

test("LIC helpers: month names and totals lines", () => {
  assert.equal(monthName("2026-11-01T00:00:00.000Z"), "November 2026");
  assert.equal(monthName("11/2026"), "November 2026");
  const z = { count: 0, amount: 0 };
  const lines = licTotalsLines({ due: { count: 73, amount: 3400000 }, paid: { count: 19, amount: 866876 }, notPaid: { count: 54, amount: 2533124 }, pastGrace: { count: 33, amount: 1200000 }, inGrace: z, notYetDue: z });
  assert.equal(lines[2], "Still to pay: 54, ₹25,33,124");
  assert.match(lines[3], /Past grace period: 33/);
});

test("insurer word: 'my Star policies' names an insurer, 'my motor policies' does not", async () => {
  const { insurerWord } = await import("../src/core/extras.js");
  assert.equal(insurerWord("my Star policies"), "star");
  assert.equal(insurerWord("show Care policies"), "care");
  assert.equal(insurerWord("my motor policies"), null);
  assert.equal(insurerWord("my policies"), null);
  assert.equal(insurerWord("show Ramesh policies"), null);
});

test("family never takes a calculator or message request", async () => {
  assert.equal(parseExtra("calculator for Ramesh's family"), null);
  assert.equal(parseExtra("health policy for Sunita's family"), null);
  assert.equal(ruleIntent("calculator for Ramesh's family"), "calc");
});
