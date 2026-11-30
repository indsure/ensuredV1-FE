import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { makeBot, text, pdf, settle, ADVISOR, STRANGER, AGENT, healthClient } from "./fakes.js";
import { guessType, type Inspection } from "../src/core/pdfInspect.js";

const sha = (s: string) => crypto.createHash("sha256").update(Buffer.from(`%PDF-1.4 ${s}`)).digest("hex");

test("unknown number gets one pointer reply, then silence", async () => {
  const { bot, transport } = makeBot();
  await bot.handle(text("hello", STRANGER));
  await bot.handle(text("hello again", STRANGER));
  assert.equal(transport.sent.length, 1);
  assert.match(transport.last(), /indsure\.in\/agent/);
});

test("a re-delivered message id gets no second reply", async () => {
  const { bot, transport } = makeBot();
  const m = text("help");
  await bot.handle(m);
  await bot.handle(m);
  assert.equal(transport.sent.length, 1);
});

test("LINK with the right code connects and welcomes; a wrong code is refused", async () => {
  const { bot, transport, engine } = makeBot();
  engine.pendingCodes.set(STRANGER, { code: "123456", agentId: AGENT });
  await bot.handle(text("LINK 999999", STRANGER));
  assert.match(transport.last(), /didn't work/);
  await bot.handle(text("link 123 456", STRANGER));
  assert.match(transport.texts().at(-2)!, /You're connected\. I'm your IndSure assistant/);
  assert.match(transport.last(), /IndSure AI Assistant, not a number/);
  assert.deepEqual(transport.contacts, [{ to: transport.sent.at(-1)!.to, name: "IndSure AI Assistant" }]);
});

test("a failed contact card never undoes the link", async () => {
  const { bot, transport, engine } = makeBot();
  engine.pendingCodes.set(STRANGER, { code: "123456", agentId: AGENT });
  transport.sendContact = async () => { throw new Error("offline"); };
  await bot.handle(text("LINK 123456", STRANGER));
  assert.match(transport.texts().at(-2)!, /You're connected\. I'm your IndSure assistant/);
});

test("photos, non-PDF files and oversized files get the right reply and no check", async () => {
  const { bot, transport, engine } = makeBot();
  await bot.handle({ ...text(""), kind: "image" });
  assert.match(transport.last(), /only read PDF/);
  await bot.handle({ ...pdf(transport, "x", { name: "policy.docx" }), mimeType: "application/msword" });
  assert.match(transport.last(), /only read PDF/);
  await bot.handle(pdf(transport, "x", { size: 26 * 1024 * 1024 }));
  assert.match(transport.last(), /over 25MB/);
  assert.equal(engine.analyzeCalls.length, 0);
});

test("health PDF: acknowledge, report card from stored fields, report becomes current", async () => {
  const { bot, transport, engine } = makeBot();
  await bot.handle(pdf(transport, "HEALTH", { caption: "Ramesh Kumar" }));
  await bot.handle(text("no"));
  await settle(bot);
  const all = transport.texts().join("\n---\n");
  assert.match(transport.texts()[0], /Got it, thank you\. Reading this PDF now\./);
  assert.match(transport.texts()[1], /Does \*?Ramesh Kumar\*? also have a super top-up policy\?/);
  assert.match(transport.texts()[2], /Checking it now, usually about a minute\./);
  // Answer first (who, short plan name, score), then why, then the one next action.
  assert.match(all, /📄 \*Ramesh Kumar\* · Care Supreme · 65\/100\nGood Core Coverage with Areas to Improve\. Decent base cover with a costly room rent cap\./);
  assert.match(all, /Watch out for: Room rent capped at 1% of sum insured \(₹40,000 on a ₹3L bill\); Cataract sub-limit\./);
  assert.match(all, /Reply SHARE to send it to Ramesh, or ask me anything about it\./);
  assert.match(all, /Full report: https:\/\/indsure\.in\/agent\/policies\//);
  assert.equal(engine.analyzeCalls[0].type, "health");
  assert.equal(engine.analyzeCalls[0].policyholderName, "Ramesh Kumar");
  assert.ok(engine.conv.currentClientId);
});

test("no caption: asks whose policy, and files it under the one matching customer", async () => {
  const { bot, transport, engine } = makeBot();
  engine.customers = [{ id: "c1", name: "Sunita Sharma", phone: "9811111111" }];
  await bot.handle(pdf(transport, "HEALTH"));
  await bot.handle(text("no"));
  await settle(bot);
  assert.match(transport.last(), /Whose policy is this\?/);
  await bot.handle(text("sunita"));
  assert.match(transport.last(), /Saved under Sunita Sharma/);
  assert.equal(engine.attached.length, 1);
});

test("motor PDF goes to data entry with no score", async () => {
  const { bot, transport, engine } = makeBot();
  await bot.handle(pdf(transport, "MOTOR", { caption: "Anil 9876543210" }));
  await settle(bot);
  assert.equal(engine.analyzeCalls[0].type, "motor");
  assert.match(transport.texts().join("\n"), /Saved motor policy for Anil to your book\. Scores are for health policies only/);
  assert.doesNotMatch(transport.texts().join("\n"), /\/100/);
});

test("password-protected and Hindi PDFs are refused before any check", async () => {
  const { bot, transport, engine } = makeBot();
  await bot.handle(pdf(transport, "LOCKED"));
  assert.match(transport.last(), /password-protected.*No policy check was used/s);
  await bot.handle(pdf(transport, "HINDI"));
  assert.match(transport.last(), /written in Hindi/);
  assert.equal(engine.analyzeCalls.length, 0);
});

test("unknown type with readable text: filed under Other, no question", async () => {
  const { bot, transport, engine } = makeBot();
  await bot.handle(pdf(transport, "UNKNOWN cattle Policy No 12 insured premium period of insurance sum insured insurance company exclusions"));
  await settle(bot);
  assert.equal(engine.analyzeCalls.length, 1);
  assert.equal(engine.analyzeCalls[0].type, "other");
  const all = transport.texts().join("\n");
  assert.doesNotMatch(all, /What kind of policy is this\?/);
  assert.match(all, /couldn't tell what kind of policy this is, so I'll read it as Other/);
  assert.match(all, /Saved this policy under Other to your book/);
});

test("unknown type while a top-up question is open: filed under Other, the question stays", async () => {
  const { bot, transport, engine } = makeBot();
  await bot.handle(pdf(transport, "HEALTH base"));
  assert.equal(engine.conv?.state, "AWAITING_TOPUP");
  await bot.handle(pdf(transport, "UNKNOWN other Policy No 12 insured premium period of insurance sum insured insurance company exclusions"));
  await settle(bot);
  assert.equal(engine.analyzeCalls.length, 1);
  assert.equal(engine.analyzeCalls[0].type, "other");
  assert.equal(engine.conv?.state, "AWAITING_TOPUP");
});

test("unknown type that doesn't look like a policy: asks, nothing runs, a picked type still runs", async () => {
  const { bot, transport, engine } = makeBot();
  await bot.handle(pdf(transport, "UNKNOWN GST registration certificate"));
  await settle(bot);
  assert.equal(engine.analyzeCalls.length, 0);
  assert.match(transport.last(), /doesn't look like an insurance policy to me, so I haven't saved it and nothing was used/);
  assert.match(transport.last(), /What kind of policy is this\? Reply with a number:\n1\) Health/);
  assert.equal(engine.conv.state, "AWAITING_TYPE");
  await bot.handle(text("10"));
  await settle(bot);
  assert.equal(engine.analyzeCalls[0].type, "other");
});

test("the real classifier: cattle policy -> Other, travel -> travel, GST certificate -> asks", async () => {
  const real = async (buf: Buffer): Promise<Inspection> => {
    const text = buf.toString("latin1").replace(/^%PDF-\S*\s*/, "");
    return { kind: "ok", text, hindi: false, ...guessType(text), topUp: false, names: [] };
  };
  const cattle = "Cattle and livestock insurance product policy schedule. Policy No OG-27-1201. Period of insurance from 26-Oct-26 " +
    "to 25-Oct-27. Insured name Sushil Kumar Joshi. Description: 2 cows with tag numbers. Sum insured 1,00,000. Premium 4,200. " +
    "Bajaj General Insurance Limited. Exclusions and claims procedure as per the attached wording. ".repeat(2);
  const travel = "Travel insurance policy schedule. Policy No T-1. Trip from Mumbai, destination Dubai, passport no Z123. Baggage loss, " +
    "flight delay, trip cancellation, overseas medical expenses. Hospitalisation, cashless at network hospital, ICU, pre-existing " +
    "excluded, day care, room rent. Insured name Asha Rao. Sum insured USD 50,000. Premium 2,100. Tata AIG General Insurance.";
  const gst = "Government of India. Form GST REG-06. Registration Certificate. Legal name of business: Asha Traders. Trade name. " +
    "Constitution of business: proprietorship. Address of principal place of business. Date of liability. Period of validity. ".repeat(2);
  for (const [content, want] of [[cattle, "other"], [travel, "travel"]] as const) {
    const { bot, transport, engine } = makeBot({ inspect: real });
    await bot.handle(pdf(transport, content));
    await settle(bot);
    assert.equal(engine.analyzeCalls[0]?.type, want, content.slice(0, 30));
  }
  const { bot, transport, engine } = makeBot({ inspect: real });
  await bot.handle(pdf(transport, gst));
  await settle(bot);
  assert.equal(engine.analyzeCalls.length, 0);
  assert.match(transport.last(), /doesn't look like an insurance policy/);
});

test("the same Other file again: offers the saved copy with data-entry wording, re-reads as Other on YES", async () => {
  const { bot, transport, engine } = makeBot();
  const body = "UNKNOWN cattle Policy No 12 insured premium period of insurance sum insured insurance company exclusions";
  engine.hashes.set(sha(body), "22222222-2222-4222-8222-222222222222");
  await bot.handle(pdf(transport, body));
  assert.match(transport.last(), /already sent this exact file.*Read it again\? It uses 1 data entry/s);
  assert.doesNotMatch(transport.last(), /policy check/);
  await bot.handle(text("maybe"));
  assert.match(transport.last(), /Reply YES to read it again \(it uses 1 data entry\)/);
  await bot.handle(text("yes"));
  await settle(bot);
  assert.equal(engine.analyzeCalls.length, 1);
  assert.equal(engine.analyzeCalls[0].type, "other");
});

test("unknown type on a scan (no text): still asks, then runs as the picked type", async () => {
  const { bot, transport, engine } = makeBot();
  await bot.handle(pdf(transport, "UNKNOWN SCAN"));
  assert.match(transport.last(), /What kind of policy is this\?/);
  await bot.handle(text("5"));
  await settle(bot);
  assert.equal(engine.analyzeCalls[0].type, "travel");
});

test("same file again: offers the existing report, re-runs only on YES", async () => {
  const { bot, transport, engine } = makeBot();
  engine.hashes.set(sha("HEALTH dup"), "22222222-2222-4222-8222-222222222222");
  await bot.handle(pdf(transport, "HEALTH dup"));
  assert.match(transport.last(), /already checked this exact file.*uses 1 policy check/s);
  await bot.handle(text("no"));
  assert.equal(engine.analyzeCalls.length, 0);
  await bot.handle(pdf(transport, "HEALTH dup"));
  await bot.handle(text("yes"));
  assert.match(transport.last(), /super top-up/);
  await bot.handle(text("no"));
  await settle(bot);
  assert.equal(engine.analyzeCalls.length, 1);
});

test("out of checks: tells the advisor, never uploads", async () => {
  const { bot, transport, engine } = makeBot();
  engine.checks = 0;
  await bot.handle(pdf(transport, "HEALTH"));
  await settle(bot);
  // Told before the super top-up question: no point asking for a second file.
  assert.doesNotMatch(transport.texts().join("\n"), /super top-up/);
  assert.match(transport.last(), /used all your policy checks/);
  assert.equal(engine.analyzeCalls.length, 0);
});

test("three PDFs at once: one question for all three, NO runs each, one at a time", async () => {
  const { bot, transport, engine } = makeBot();
  await Promise.all([
    bot.handle(pdf(transport, "HEALTH a", { caption: "A One" })),
    bot.handle(pdf(transport, "HEALTH b", { caption: "B Two" })),
    bot.handle(pdf(transport, "HEALTH c", { caption: "C Three" })),
  ]);
  assert.match(transport.last(), /You've sent 3 health policies:\n1\) A One\n2\) B Two\n3\) C Three/);
  assert.equal(engine.conv.pending.held.length, 3);
  assert.equal(engine.analyzeCalls.length, 0);
  await bot.handle(text("no"));
  await settle(bot);
  const all = transport.texts();
  assert.equal(all.filter((x) => /Reading this PDF now/.test(x)).length, 3);
  assert.equal(all.filter((x) => /\/100/.test(x)).length, 3);
  assert.equal(engine.analyzeCalls.length, 3);
  assert.ok(engine.analyzeCalls.every((c: any) => !c.companion));
  assert.equal(engine.maxInFlight, 1);
});

test("runs out of checks mid-queue: stops and says how many were not checked", async () => {
  const { bot, transport, engine } = makeBot();
  engine.checks = 1;
  // The up-front check counts files already in line, so only the first is accepted.
  await bot.handle(pdf(transport, "HEALTH a"));
  await bot.handle(pdf(transport, "HEALTH b"));
  await bot.handle(text("no"));
  await settle(bot);
  assert.equal(engine.analyzeCalls.length, 1);
  assert.ok(transport.texts().some((x) => /used all your policy checks/.test(x)));
});

test("a failed read goes to Needs Attention with a plain reason and fix", async () => {
  const { bot, transport, engine } = makeBot();
  engine.nextOutcome = { end: "error", error: "PDF does not appear to be a readable policy (scan)" };
  await bot.handle(pdf(transport, "HEALTH blurry"));
  await bot.handle(text("no"));
  await settle(bot);
  assert.match(transport.last(), /couldn't read this policy: the scan is too unclear to read\. Ask the customer for the insurer's original PDF\. It's waiting in Needs Attention/);
});

test("slow check: still-working at 90s, portal hand-off at 5 min, then the result", async () => {
  const { bot, transport, engine } = makeBot();
  engine.nextOutcome = { polls: 70 }; // 70 polls x 5s = 350s
  await bot.handle(pdf(transport, "HEALTH slow"));
  await bot.handle(text("no"));
  await settle(bot);
  const all = transport.texts();
  const i3 = all.findIndex((x) => /Still reading/.test(x));
  const i4 = all.findIndex((x) => /taking longer than usual/.test(x));
  const i10 = all.findIndex((x) => /\/100/.test(x));
  assert.ok(i3 > 0 && i4 > i3 && i10 > i4, all.join(" | "));
});

test("questions: rules answer from stored fields with no model call", async () => {
  const { bot, transport, engine } = makeBot();
  await bot.handle(pdf(transport, "HEALTH"));
  await bot.handle(text("no"));
  await settle(bot);
  await bot.handle(text("skip"));
  await bot.handle(text("what's the room rent limit?"));
  assert.match(transport.last(), /Room rent limit: 1% of sum insured per day\./);
  assert.match(transport.last(), /Full report: https:\/\/indsure\.in\/agent\/policies\//);
  await bot.handle(text("any co-pay?"));
  assert.match(transport.last(), /No co-pay found/);
  assert.equal(engine.llmPhraseCalls, 0);
});

test("a question no rule covers: model phrasing, else the not-in-report reply", async () => {
  const { bot, transport, engine } = makeBot();
  await bot.handle(pdf(transport, "HEALTH"));
  await bot.handle(text("no"));
  await settle(bot);
  await bot.handle(text("skip"));
  await bot.handle(text("does it cover dental implants abroad?"));
  assert.equal(engine.llmPhraseCalls, 1);
  assert.match(transport.last(), /The report doesn't cover that/);
  engine.phraseAnswer = { answer: "Yes, restoration is unlimited." };
  await bot.handle(text("is restoration any good for a second admission?"));
  assert.match(transport.last(), /restoration is unlimited\.\n\nFull report:/);
});

test("SHARE: language pick, tracked share link on indsure.in, wa.me to the customer, nothing sent to the customer", async () => {
  const { bot, transport, engine } = makeBot();
  await bot.handle(pdf(transport, "HEALTH", { caption: "Ramesh Kumar" }));
  await bot.handle(text("no"));
  await settle(bot);
  await bot.handle(text("share"));
  assert.match(transport.last(), /Which language/);
  await bot.handle(text("2"));
  const reply = transport.last();
  assert.match(reply, /https:\/\/wa\.me\/919812345678\?text=/);
  assert.match(reply, /Namaste Ramesh ji, aapki Care Supreme policy ki report yahan hai: https:\/\/indsure\.in\/shared\/report\/tok-/);
  assert.doesNotMatch(reply, /localhost/);
  assert.equal(engine.shared.length, 1);
  // Every message went to the advisor's own chat.
  assert.ok(transport.sent.every((s) => s.to === `${ADVISOR}@s.whatsapp.net`));
});

test("share with the language in the message skips the question", async () => {
  const { bot, transport, engine } = makeBot();
  const id = "33333333-3333-4333-8333-333333333333";
  engine.clients.set(id, healthClient(id, { policyholderName: "Meena Iyer", customerPhone: null }));
  await bot.handle(text("share Meena's report in hindi"));
  assert.match(transport.last(), /नमस्ते Meena जी/);
  assert.match(transport.last(), /https:\/\/wa\.me\/\?text=/);
  assert.match(transport.last(), /pick the chat/);
});

test("RENEWALS: both lists, soonest first, capped at 10 with a portal link; REMIND drafts the portal template", async () => {
  const { bot, transport, engine } = makeBot();
  const row = (i: number, d: number) => ({ id: `r${i}`, name: `Lead ${i}`, phone: "9800011111", insurance_type: "health", insurer: "Niva Bupa", policy_name: null, premium: 12000, due_date: "2026-10-01", days_left: d });
  engine.renewalData = {
    leads: [row(1, -2), ...Array.from({ length: 8 }, (_, i) => row(i + 2, i))],
    customers: [{ ...row(20, 12), name: "Kavita Rao" }, { ...row(21, 20), name: "Suresh Nair" }],
  };
  await bot.handle(text("renewals this week"));
  const r = transport.last();
  assert.match(r, /^🔄 11 renewals to handle, soonest first:/);
  assert.match(r, /Leads, overdue:\n\*Lead 1\* · health, Niva Bupa · Thu 1 Oct \(overdue 2d\) · ₹12,000/);
  assert.match(r, /and 1 more: https:\/\/indsure\.in\/agent\/renewals/);
  await bot.handle(text("remind kavita"));
  assert.match(transport.last(), /Here's a message for Kavita Rao/);
  assert.match(transport.last(), /https:\/\/wa\.me\/919800011111\?text=/);
});

test("cancel from a pending question returns to idle", async () => {
  const { bot, transport, engine } = makeBot();
  await bot.handle(pdf(transport, "UNKNOWN"));
  await bot.handle(text("cancel"));
  assert.match(transport.last(), /I've stopped/);
  assert.equal(engine.conv.state, "IDLE");
});

test("a pending question lapses after 15 minutes", async () => {
  const { bot, transport, engine } = makeBot();
  engine.conv = { state: "AWAITING_TYPE", currentClientId: null, pending: { to: `${ADVISOR}@s.whatsapp.net` }, updatedAt: new Date(0).toISOString() };
  await bot.handle(text("5"));
  // "5" is no longer a type pick; with no report and no rule it falls to the help menu.
  assert.match(transport.last(), /Reply with a number, or just tell me what you need/);
});

test("unrecognised text with no report: help menu", async () => {
  const { bot, transport } = makeBot();
  await bot.handle(text("what's up with the market"));
  assert.match(transport.last(), /Reply with a number, or just tell me what you need/);
});

test("house copy rules: no em dash, never 'AI' or 'credits' in anything sent", async () => {
  const { bot, transport, engine } = makeBot();
  engine.renewalData.leads = [{ id: "x", name: "Lead", phone: null, insurance_type: "health", insurer: null, policy_name: null, premium: null, due_date: "2026-10-01", days_left: 1 }];
  for (const m of [text("hi"), text("renewals"), text("remind lead")]) await bot.handle(m);
  await bot.handle(pdf(transport, "HEALTH", { caption: "Ramesh" }));
  await bot.handle(text("no"));
  await settle(bot);
  await bot.handle(text("skip"));
  await bot.handle(text("share in english"));
  await bot.handle(pdf(transport, "LOCKED"));
  await bot.handle(text("UNKNOWN thing?"));
  for (const s of transport.texts()) {
    assert.doesNotMatch(s, /—/, s);
    assert.doesNotMatch(s, /\bAI\b/, s);
    assert.doesNotMatch(s, /\bcredits?\b/i, s);
  }
});

test("SHARE with a number: the link goes to that number, even with none on file", async () => {
  const { bot, transport, engine } = makeBot();
  const id = "44444444-4444-4444-8444-444444444444";
  engine.clients.set(id, healthClient(id, { customerPhone: null }));
  engine.conv = { state: "REPORT_READY", currentClientId: id, pending: {}, updatedAt: null };
  await bot.handle(text("Share to +919987148125"));
  assert.match(transport.last(), /Which language/);
  await bot.handle(text("1"));
  assert.match(transport.last(), /https:\/\/wa\.me\/919987148125\?text=/);
  assert.doesNotMatch(transport.last(), /pick the chat/);
  await bot.handle(text("share to 98765 43210 in hindi"));
  assert.match(transport.last(), /https:\/\/wa\.me\/919876543210\?text=/);
});

test("a forwarded PDF whose caption is its file name is not filed under that name", async () => {
  const { bot, transport, engine } = makeBot();
  await bot.handle(pdf(transport, "HEALTH", { caption: "Policy Kit_PROHLV050040281.pdf", name: "Policy Kit_PROHLV050040281.pdf" }));
  await bot.handle(text("no"));
  await settle(bot);
  assert.equal(engine.analyzeCalls[0].policyholderName, null);
  assert.match(transport.last(), /Whose policy is this\?/);
});
