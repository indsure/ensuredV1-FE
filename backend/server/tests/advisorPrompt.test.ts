/**
 * Consumer advisor prompt rules.
 *
 * Run:
 *   npx tsx --test backend/server/tests/advisorPrompt.test.ts
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  shouldShowAdvisorPrompt,
  isAdvisorPromptAnswer,
  cleanConnectSource,
  advisorQuestions,
  questionKeyOf,
  gapTopics,
} from "../../../shared/advisorPrompt";

const now = new Date("2026-12-14T10:00:00Z");
const daysAgo = (d: number) => new Date(now.getTime() - d * 86_400_000).toISOString();

test("first visit with no answer shows the prompt", () => {
  assert.equal(shouldShowAdvisorPrompt({ answer: null, answeredAt: null, hasOpenRequest: false, now }), true);
});

test("an open request never shows the prompt", () => {
  assert.equal(shouldShowAdvisorPrompt({ answer: null, answeredAt: null, hasOpenRequest: true, now }), false);
  assert.equal(shouldShowAdvisorPrompt({ answer: "later", answeredAt: daysAgo(30), hasOpenRequest: true, now }), false);
});

test("yes, has_advisor and no are never asked again", () => {
  assert.equal(shouldShowAdvisorPrompt({ answer: "no", answeredAt: daysAgo(400), hasOpenRequest: false, now }), false);
  assert.equal(shouldShowAdvisorPrompt({ answer: "yes", answeredAt: daysAgo(400), hasOpenRequest: false, now }), false);
  assert.equal(shouldShowAdvisorPrompt({ answer: "has_advisor", answeredAt: daysAgo(400), hasOpenRequest: false, now }), false);
});

test("later comes back once, after 14 days, then never", () => {
  assert.equal(shouldShowAdvisorPrompt({ answer: "later", answeredAt: daysAgo(13), count: 1, hasOpenRequest: false, now }), false);
  assert.equal(shouldShowAdvisorPrompt({ answer: "later", answeredAt: daysAgo(14), count: 1, hasOpenRequest: false, now }), true);
  assert.equal(shouldShowAdvisorPrompt({ answer: "later", answeredAt: daysAgo(90), count: 2, hasOpenRequest: false, now }), false);
});

test("an unknown stored answer is treated as answered, not as a reason to nag", () => {
  assert.equal(shouldShowAdvisorPrompt({ answer: "weird", answeredAt: null, hasOpenRequest: false, now }), false);
});

test("answer and source allow-lists", () => {
  assert.equal(isAdvisorPromptAnswer("later"), true);
  assert.equal(isAdvisorPromptAnswer("no"), true);
  assert.equal(isAdvisorPromptAnswer("maybe"), false);
  assert.equal(cleanConnectSource("report_prompt"), "report_prompt");
  assert.equal(cleanConnectSource("<script>"), null);
  assert.equal(cleanConnectSource(undefined), null);
});

test("question keys follow the report's own topics", () => {
  assert.equal(questionKeyOf("Room Rent Capping Penalty"), "room");
  assert.equal(questionKeyOf("Mandatory Co-payment on Every Claim"), "copay");
  assert.equal(questionKeyOf("Zone Mismatch, Extra Costs at Home"), "copay");
  assert.equal(questionKeyOf("Pre-Existing Diseases Not Covered"), "ped");
  assert.equal(questionKeyOf("No Critical Illness Cover"), "ci");
  assert.equal(questionKeyOf("Something new"), "");
});

test("questions: serious only, most severe first, one per topic, capped", () => {
  const q = advisorQuestions([
    { issue: "No OPD Cover", severity: "low" },
    { issue: "Maternity Not Covered", severity: "medium" },
    { issue: "Room Rent Capping Penalty", severity: "high" },
    { issue: "Zone Upgrade Co-payment", severity: "high" },
    { issue: "Mandatory Co-payment on Every Claim", severity: "high" },
    { issue: "Odd new finding", severity: "medium" },
    { issue: "Another odd finding", severity: "medium" },
  ]);
  assert.deepEqual(q.map((x) => x.key), ["room", "copay", "maternity", "generic"]);
});

test("no serious findings means no questions", () => {
  assert.deepEqual(advisorQuestions([{ issue: "No OPD Cover", severity: "low" }]), []);
});

test("gap topics are keys only, never finding text", () => {
  assert.deepEqual(gapTopics([
    { issue: "Pre-Existing Diseases Not Covered", severity: "high" },
    { issue: "Odd new finding", severity: "medium" },
    { issue: "Room Rent Capping Penalty", severity: "medium" },
  ]), ["ped", "room"]);
});

import { readFileSync } from "node:fs";
import { connectLeadNotes, pushedLeadWorked, CONNECT_TOPIC_INTEREST } from "../../../shared/advisorPrompt";

const req = { topic: "review", message: "Help with renewal" };
const untouched = { status: "new", next_follow_up: null, notes: connectLeadNotes(req) };

test("a pushed lead nobody has touched is unworked", () => {
  assert.equal(pushedLeadWorked(untouched, req), false);
});

test("status, follow-up or edited notes each mean the advisor worked it", () => {
  assert.equal(pushedLeadWorked({ ...untouched, status: "contacted" }, req), true);
  assert.equal(pushedLeadWorked({ ...untouched, next_follow_up: "2026-12-20" }, req), true);
  assert.equal(pushedLeadWorked({ ...untouched, notes: untouched.notes + " Called, will buy." }, req), true);
});

test("the admin app writes the same note and topic labels as shared code", () => {
  const admin = readFileSync(new URL("../../../admin-app/src/app/api/leads/[id]/route.ts", import.meta.url), "utf8");
  assert.ok(admin.includes('"From IndSure: consumer asked to talk to an advisor (consented)."'));
  assert.ok(admin.includes("want ? `Wants: ${want}.` : null"));
  assert.ok(admin.includes('r.message ? `\\n"${r.message}"` : null'));
  for (const [k, v] of Object.entries(CONNECT_TOPIC_INTEREST)) {
    assert.ok(admin.includes(`${/^[a-z]+$/.test(k) ? k : `"${k}"`}: "${v}"`), `admin TOPIC_INTEREST missing ${k}`);
  }
});
