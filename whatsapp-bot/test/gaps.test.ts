// The 2026-11-30 gap list, end to end through the bot (docs/plans/2026-11-30-wa-bot-gaps.md).
import { test } from "node:test";
import assert from "node:assert/strict";
import { makeBot, text, pdf, settle, healthClient } from "./fakes.js";

const z = { count: 0, amount: 0 };
const TOTALS = { due: { count: 73, amount: 3400000 }, paid: { count: 19, amount: 866876 }, notPaid: { count: 54, amount: 2533124 }, pastGrace: { count: 2, amount: 50000 }, inGrace: z, notYetDue: z };
const DUE_SHEET = "Premium Due List For The Agent 01234567 For 11/2026 Policy No Name DOC Pln/Tm Mode FUP Grand Total";
const ID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

/* ── LIC sheets ── */

test("an LIC Premium Due PDF is saved to Policies > LIC with the totals, never checked as a policy", async () => {
  const { bot, transport, engine } = makeBot();
  engine.licUploadAnswer = { ok: true, body: { upload: { kind: "due", period: "2026-11", batch: null, rowCount: 73, totals: {} }, totals: TOTALS } };
  await bot.handle(pdf(transport, DUE_SHEET, { name: "Premdue-202611.pdf" }));
  await settle(bot);
  assert.deepEqual(engine.licUploads, [{ kind: "due", name: "Premdue-202611.pdf" }]);
  assert.equal(engine.analyzeCalls.length, 0);
  const last = transport.last();
  assert.match(last, /Saved your LIC Premium Due list for November 2026: 73 policies/);
  assert.match(last, /Still to pay: 54, ₹25,33,124/);
  assert.match(last, /\/agent\/lic/);
});

test("the same LIC sheet again: says so and shows the list as it stands", async () => {
  const { bot, transport, engine } = makeBot();
  engine.licUploadAnswer = { ok: false, status: 409, error: "ALREADY_UPLOADED", message: "You have already uploaded this sheet." };
  engine.licOverviewAnswer = { dueList: { period: "2026-11" }, latestCommission: { period: "2026-11", batch: 1 }, rows: [], totals: TOTALS };
  await bot.handle(pdf(transport, DUE_SHEET));
  await settle(bot);
  assert.match(transport.last(), /already saved this LIC sheet.*LIC premium due, November 2026/s);
});

test("a PDF the portal says is not an LIC sheet carries on as a policy", async () => {
  const { bot, transport, engine } = makeBot();
  engine.licUploadAnswer = { ok: false, status: 422, error: "NOT_LIC_SHEET", message: "This is not an LIC Premium Due list." };
  await bot.handle(pdf(transport, "MOTOR " + DUE_SHEET));
  await settle(bot);
  assert.equal(engine.licUploads.length, 1);
  assert.equal(engine.analyzeCalls[0]?.type, "motor");
});

test("a health wording that mentions agency commission is not an LIC sheet", async () => {
  const { bot, transport, engine } = makeBot();
  await bot.handle(pdf(transport, "HEALTH policy wording. Agency commission is paid as per IRDAI rules."));
  await settle(bot);
  assert.equal(engine.licUploads.length, 0);
});

test("LIC DUE, LIC policy and LIC plan commands", async () => {
  const { bot, transport, engine } = makeBot();
  await bot.handle(text("lic due"));
  assert.match(transport.last(), /No LIC Premium Due list saved yet/);
  engine.licOverviewAnswer = {
    dueList: { period: "2026-11" }, latestCommission: null, totals: TOTALS,
    rows: [{ policyNo: "912345678", holderName: "Asha Mehta", planNo: 936, mode: "Y", status: "past_grace", stillDue: 36030, totalPrem: 36030, dueDate: "2026-07-28", graceEnds: "2026-08-27" }],
  };
  await bot.handle(text("LIC pending"));
  assert.match(transport.last(), /LIC premium due, November 2026/);
  assert.match(transport.last(), /No Commission sheet saved yet/);
  assert.match(transport.last(), /\*Asha Mehta\*, 912345678: ₹36,030, grace ended 27 Aug/);
  engine.licPolicies.set("912345678", { policy: engine.licOverviewAnswer.rows[0], payments: [{ dueDate: "2025-07-28", adjDate: "2025-07-20", premium: 36030 }] });
  await bot.handle(text("lic policy 912345678"));
  assert.match(transport.last(), /Asha Mehta\* · LIC 912345678\nPlan 936, .+ · yearly premium\nThis month: past grace period, ₹36,030 still to pay/);
  await bot.handle(text("lic 123456789"));
  assert.match(transport.last(), /not in your LIC sheets/);
  await bot.handle(text("lic plan 936"));
  assert.match(transport.last(), /LIC plan 936: \*/);
});

/* ── Change type / retry ── */

test("change type: a saved motor policy read as Other, after YES, with the honest cost", async () => {
  const { bot, transport, engine } = makeBot();
  engine.clients.set(ID, healthClient(ID, { insuranceType: "motor", report: null as any, score: null }));
  await bot.handle(text("find Ramesh"));
  await bot.handle(text("this is a fire policy"));
  assert.match(transport.last(), /Read Ramesh Kumar's motor policy again as fire\. It uses 1 data entry, only if the reading works\. Details you corrected by hand will be read again from the PDF/);
  assert.equal(engine.reruns.length, 0);
  await bot.handle(text("yes"));
  assert.deepEqual(engine.reruns, [{ clientId: ID, type: "fire" }]);
  assert.match(transport.texts().join("\n"), /Reading it again as fire now/);
  await settle(bot);
  assert.match(transport.texts().join("\n"), /Saved fire policy for Ramesh Kumar/);
});

test("change type: refused on a checked health policy and on a move to health", async () => {
  const { bot, transport, engine } = makeBot();
  engine.clients.set(ID, healthClient(ID));
  await bot.handle(text("find Ramesh"));
  await bot.handle(text("change type to motor"));
  assert.match(transport.last(), /has a report on it, so I won't change it from WhatsApp/);
  engine.clients.set(ID, healthClient(ID, { insuranceType: "life", report: null as any }));
  await bot.handle(text("this is a health policy"));
  assert.match(transport.last(), /would clear the details saved on it/);
  assert.equal(engine.reruns.length, 0);
});

test("life to term: the free switch, no re-read", async () => {
  const { bot, transport, engine } = makeBot();
  engine.clients.set(ID, healthClient(ID, { insuranceType: "life", report: null as any }));
  await bot.handle(text("find Ramesh"));
  await bot.handle(text("this is a term policy"));
  assert.match(transport.last(), /It doesn't read the PDF again and uses nothing/);
  await bot.handle(text("yes"));
  assert.deepEqual(engine.lifeTermCalls, [{ clientId: ID, to: "term" }]);
  assert.equal(engine.reruns.length, 0);
  assert.match(transport.last(), /now saved as term life/);
});

test("retry: only a failed policy, after YES; a finished one is refused", async () => {
  const { bot, transport, engine } = makeBot();
  engine.clients.set(ID, healthClient(ID, { status: "error", errorMessage: "timeout", report: null as any }));
  await bot.handle(text("find Ramesh"));
  await bot.handle(text("retry"));
  assert.match(transport.last(), /Try Ramesh Kumar's health policy again\. It uses 1 policy check, only if the check works/);
  await bot.handle(text("yes"));
  assert.deepEqual(engine.reruns, [{ clientId: ID, type: "health" }]);
  const { bot: b2, transport: t2, engine: e2 } = makeBot();
  e2.clients.set(ID, healthClient(ID));
  await b2.handle(text("find Ramesh"));
  await b2.handle(text("retry"));
  assert.match(t2.last(), /already checked\. I can't check a finished policy again from WhatsApp/);
  assert.equal(e2.reruns.length, 0);
});

test("retry with no policy in view asks which one", async () => {
  const { bot, transport } = makeBot();
  await bot.handle(text("retry"));
  assert.match(transport.last(), /Which policy should I try again\?/);
});

/* ── Birthdays, family, lead policies, riders ── */

test("birthdays: day and month only, never the year", async () => {
  const { bot, transport, engine } = makeBot();
  engine.birthdayRows = [
    { name: "Sunita Rao", holder: null, relation: null, phone: "9800000000", date: "2026-12-01", days: 0 },
    { name: "Asha Rao", holder: "Ramesh Rao", relation: "daughter", phone: null, date: "2026-12-03", days: 2 },
  ];
  await bot.handle(text("birthdays"));
  const r = transport.last();
  assert.match(r, /Birthdays in the next 7 days:\n• Today: \*Sunita Rao\*\n• 3 Dec: \*Asha Rao\* \(Ramesh's daughter\)/);
  assert.doesNotMatch(r, /\b(19|20)\d\d\b|years? old|\bage\b/i);
  assert.match(r, /birthday message for Sunita/);
  await bot.handle(text("birthdays this month"));
  assert.deepEqual(engine.birthdayDays, [7, 30]);
});

test("family: one customer's family with relations", async () => {
  const { bot, transport, engine } = makeBot();
  engine.customers = [{ id: "c1", name: "Sunita Rao", phone: "9800000000" }];
  engine.families.set("c1", { family: "Rao family", members: [
    { id: "c1", name: "Sunita Rao", phone: "9800000000", relation: "self", self: true },
    { id: "c2", name: "Vikram Rao", phone: null, relation: "spouse", self: false },
  ] });
  await bot.handle(text("Sunita's family"));
  assert.match(transport.last(), /👪 \*Rao family\* \(2\):\n• \*Sunita Rao\*, main member · 98000 00000\n• \*Vikram Rao\*, spouse/);
  await bot.handle(text("Kavya's family"));
  assert.match(transport.last(), /couldn't find a customer called "kavya"/);
});

test("a lead in a lookup shows the policies they hold today", async () => {
  const { bot, transport, engine } = makeBot();
  engine.leadRows = [{ id: "l1", name: "Amit Shah", phone: "9812345678", status: "new", insurance_interest: "Motor", next_follow_up: null, notes: null }];
  engine.leadPolicyRows.set("l1", [{ id: "p1", insurance_type: "motor", insurer: "ICICI Lombard", policy_name: null, policyholder_name: "Amit Shah", premium: 12000, due_date: "2026-12-12", spoken_to: false }]);
  await bot.handle(text("find Amit"));
  assert.match(transport.last(), /• Lead: \*Amit Shah\*[^\n]*\n(?:   [^\n]*\n)*   Policies they have now:\n   - Motor, ICICI Lombard, ₹12,000, due 12 Dec/);
});

test("riders: a type and an insurer", async () => {
  const { bot, transport } = makeBot();
  await bot.handle(text("critical illness riders"));
  assert.match(transport.last(), /^🧩 Riders critical illness \(\d+\):/);
  await bot.handle(text("restoration riders from Care"));
  assert.match(transport.last(), /Riders restoration from Care Health \(1\):\n• \*Unlimited Care\*, Care Health/);
  await bot.handle(text("room rent riders from Care"));
  assert.match(transport.last(), /don't have a room rent waiver rider from Care Health in my list\. Care Health riders I know: /);
});

test("change type that fails to read: says it is still as before, never 'saved'", async () => {
  const { bot, transport, engine } = makeBot();
  engine.clients.set(ID, healthClient(ID, { insuranceType: "motor", report: null as any, score: null }));
  engine.rerunReadFails = true;
  await bot.handle(text("find Ramesh"));
  await bot.handle(text("this is a fire policy"));
  await bot.handle(text("yes"));
  await settle(bot);
  assert.match(transport.last(), /couldn't read it as fire, so it's still saved as motor, exactly as before/);
  assert.doesNotMatch(transport.texts().join("\n"), /Saved fire policy/);
});

test("while the type question is open, 'this is a motor policy' answers it", async () => {
  const { bot, transport, engine } = makeBot();
  engine.clients.set(ID, healthClient(ID, { insuranceType: "life", report: null as any }));
  await bot.handle(text("find Ramesh"));
  await bot.handle(pdf(transport, "UNKNOWN SCAN"));
  assert.match(transport.last(), /What kind of policy is this\?/);
  await bot.handle(text("this is a motor policy"));
  await settle(bot);
  assert.equal(engine.analyzeCalls[0]?.type, "motor");
  assert.equal(engine.reruns.length, 0);
  assert.equal(engine.lifeTermCalls.length, 0);
});

test("while the type question is open, a type word answers it too", async () => {
  const { bot, transport, engine } = makeBot();
  await bot.handle(pdf(transport, "UNKNOWN SCAN"));
  await bot.handle(text("travel"));
  await settle(bot);
  assert.equal(engine.analyzeCalls[0]?.type, "travel");
});

test("'my Star policies' lists by insurer; 'find Ali' stays a name search", async () => {
  const { bot, transport, engine } = makeBot();
  engine.clients.set(ID, healthClient(ID, { insurer: "Star Health", policyName: "Star Comprehensive" }));
  await bot.handle(text("my Star policies"));
  assert.match(transport.last(), /1 policy and 0 leads for "star"/);
  await bot.handle(text("find Ali"));
  assert.match(transport.last(), /Nothing in your book for "Ali"/);
});

test("a rider question about a policy still goes to the report", async () => {
  const { ruleIntent } = await import("../src/core/intents.js");
  assert.notEqual(ruleIntent("any riders in Santosh's policy?"), "extra");
  assert.notEqual(ruleIntent("does it have riders?"), "extra");
  assert.notEqual(ruleIntent("what riders does this policy have"), "extra");
});
