// 2026-12-03: the bot talks first (docs/plans/2026-12-03-wa-nudges.md).
import { test } from "node:test";
import assert from "node:assert/strict";
import { makeBot, text, AGENT, ADVISOR } from "./fakes.js";
import { composeBrief, daysSinceBrief, endOfIstDay, inNudgeWindow, reachedMilestone, viewNudge } from "../src/core/morning.js";
import { localise } from "../src/core/i18n.js";

/** Wed 30 Sep 2026, 9:30 AM IST; Mon 5 Oct 2026, 9:30 AM IST. */
const WED_0930 = Date.parse("2026-09-30T04:00:00Z");
const MON_0930 = Date.parse("2026-10-05T04:00:00Z");
const at = (t: ReturnType<typeof makeBot>, ms: number) => t.advance(ms - t.bot["now"]());

const up = (name: string, daysLeft: number, kind: "client" | "lead" = "client", dueDate = "2026-10-20") =>
  ({ id: "u-" + name, kind, name, insurer: "Star", insuranceType: "health", dueDate, daysLeft });
const extras = (over: any = {}) => ({ renewals: [], lastWeek: { checked: 0, opened: 0, leads: 0 }, lastBriefAt: null, lastInboundAt: null, ...over });
const empty = { name: "Yogesh Thaker", followups: [], renewals: { leads: [], customers: [] }, views: [], claims: [], sinceMs: 0 };

/* ── The quiet-day brief ── */

test("quiet day with a renewal later this month: a short brief, not silence", () => {
  const b = composeBrief({ ...empty, extras: extras({ renewals: [up("Ramesh Shah", 16, "client", "2026-12-19"), up("Sunita Rao", 25)] }) })!;
  assert.equal(b.light, true);
  assert.match(b.text, /^☀️ Good morning Yogesh\. Nothing due today\.\n\n\*In the next 30 days:\* 2 renewals, first Ramesh Shah on Sat 19 Dec/);
  assert.deepEqual(b.options.map((o) => o.command), ["remind Ramesh Shah", "renewals"]);
  assert.match(b.text, /Reply with a number:\n1\) Reminder message for Ramesh Shah\n2\) Renewals due$/);
});

test("quiet day with nothing coming up: still no message (as before)", () => {
  assert.equal(composeBrief({ ...empty, extras: extras() }), null);
  assert.equal(composeBrief(empty), null, "and without the extras");
});

test("a lead renewing 20 days out is not offered as a reminder (REMIND only finds leads up to 7 days)", () => {
  const b = composeBrief({ ...empty, extras: extras({ renewals: [up("Lead Person", 20, "lead")] }) })!;
  assert.deepEqual(b.options.map((o) => o.command), ["renewals"]);
});

/* ── 30 and 15 days out ── */

test("milestones: reached since the last brief, weekends included", () => {
  assert.equal(reachedMilestone(up("A", 30), 1), 30);
  assert.equal(reachedMilestone(up("A", 29), 1), null, "was already inside 30 yesterday");
  assert.equal(reachedMilestone(up("A", 28), 3), 30, "Monday catches Saturday's crossing");
  assert.equal(reachedMilestone(up("A", 15), 1), 15);
  assert.equal(reachedMilestone(up("A", 7), 1), null, "7 days out is on the this-week line");
  assert.equal(daysSinceBrief(MON_0930, "2026-10-02T03:31:00Z"), 3);
  assert.equal(daysSinceBrief(MON_0930, null), 1);
  assert.equal(daysSinceBrief(MON_0930, "2026-09-01T03:31:00Z"), 7, "capped at a week");
});

test("time to remind line, with the reminder offered", () => {
  const b = composeBrief({ ...empty, gap: 1, extras: extras({ renewals: [up("Ramesh Shah", 30, "client", "2026-10-30")] }) })!;
  assert.equal(b.light, false);
  assert.match(b.text, /Here's your to-do:\n\n\*Time to remind:\* Ramesh Shah \(renews Fri 30 Oct, 30 days\)/);
  assert.equal(b.options[0].command, "remind Ramesh Shah");
});

/* ── Mondays ── */

test("Monday opens with last week's numbers; zero items are left out", () => {
  const b = composeBrief({ ...empty, monday: true, extras: extras({ lastWeek: { checked: 5, opened: 1, leads: 0 } }) })!;
  assert.match(b.text, /^☀️ Good morning Yogesh\. Nothing due today\.\n\n\*Last week:\* 5 policies added, 1 report open$/);
  const tue = composeBrief({ ...empty, monday: false, extras: extras({ lastWeek: { checked: 5, opened: 1, leads: 0 } }) });
  assert.equal(tue, null, "not on other days");
});

/* ── Languages ── */

test("every new line has Hindi and Hinglish", () => {
  const b = composeBrief({
    ...empty, monday: true, gap: 1,
    followups: [{ id: "l1", name: "Amit Jain", phone: null, status: "new", insurance_interest: null, next_follow_up: null, notes: null, days: 0 } as any],
    views: [{ name: "Neha Jain", lastViewed: new Date().toISOString() }],
    extras: extras({ renewals: [up("Ramesh Shah", 30)], lastWeek: { checked: 2, opened: 3, leads: 1 } }),
  })!;
  const light = composeBrief({ ...empty, extras: extras({ renewals: [up("Ramesh Shah", 16)] }) })!;
  const nudge = viewNudge("Ramesh Shah", "Star").text;
  for (const lang of ["hindi", "hinglish"] as const) {
    for (const t of [b.text, light.text, nudge, viewNudge(null, null).text, "When you're free, just send: renewals"]) {
      const out = localise(t, lang).split("\n");
      t.split("\n").forEach((line, i) => {
        if (line && out[i] === line) assert.fail(`${lang} missing: ${line}`);
        if (/\b(renews|days|In the next 30 days|Last week|Reminder message|policies added|report opens|Someone just)\b/.test(out[i])) assert.fail(`${lang} half English: ${out[i]}`);
      });
    }
  }
});

/* ── The 9 AM run ── */

test("9 AM: the quiet-day brief goes to an advisor who uses the bot, and its numbers work at 11", async () => {
  const t = makeBot();
  at(t, WED_0930);
  t.engine.morningList = [{ agentId: AGENT, waNumber: ADVISOR, name: "Yogesh Thaker" }];
  t.engine.extrasData = extras({ renewals: [up("Ramesh Shah", 16)], lastInboundAt: new Date(WED_0930 - 3 * 86_400_000).toISOString() });
  assert.equal(await t.bot.morningTick(), 1);
  assert.match(t.transport.last(), /Nothing due today/);
  assert.equal(t.engine.messages.filter((m: any) => m.intent === "morning_brief").length, 1, "same intent, so a restart never resends");
  t.advance(90 * 60_000); // read at 11 AM
  await t.bot.handle(text("2"));
  assert.equal(t.engine.messages.filter((m: any) => m.direction === "out").at(-1).intent, "renewals", "'2' ran RENEWALS");
});

test("9 AM: no quiet-day brief for someone who has not written in 14 days (full briefs still go)", async () => {
  const t = makeBot();
  at(t, WED_0930);
  t.engine.morningList = [{ agentId: AGENT, waNumber: ADVISOR, name: "Yogesh Thaker" }];
  t.engine.extrasData = extras({ renewals: [up("Ramesh Shah", 16)], lastInboundAt: new Date(WED_0930 - 20 * 86_400_000).toISOString() });
  assert.equal(await t.bot.morningTick(), 0);
  const u = makeBot();
  at(u, WED_0930);
  u.engine.morningList = [{ agentId: AGENT, waNumber: ADVISOR, name: "Yogesh Thaker" }];
  u.engine.extrasData = extras({ renewals: [up("Ramesh Shah", 3)], lastInboundAt: null });
  assert.equal(await u.bot.morningTick(), 1, "something due this week: sent as before");
});

test("the brief never steals a number from a question the advisor is answering", async () => {
  const t = makeBot();
  at(t, WED_0930);
  t.engine.conv = { state: "AWAITING_SHARE_LANG", currentClientId: null, pending: { clientId: "c1" }, updatedAt: new Date(WED_0930 - 60_000).toISOString() };
  t.engine.morningList = [{ agentId: AGENT, waNumber: ADVISOR, name: "Yogesh Thaker" }];
  t.engine.extrasData = extras({ renewals: [up("Ramesh Shah", 3)] });
  await t.bot.morningTick();
  assert.equal(t.engine.conv.state, "AWAITING_SHARE_LANG", "question still open");
  assert.doesNotMatch(t.transport.last(), /Reply with a number/);
  assert.match(t.transport.last(), /When you're free, just send: remind Ramesh Shah \/ renewals/);
});

test("the brief does not replace a list the advisor asked for a minute ago", async () => {
  const t = makeBot();
  at(t, WED_0930);
  await t.bot.handle(text("hi")); // the help menu, numbers remembered
  const menu = JSON.stringify(t.engine.conv.pending.options);
  t.engine.morningList = [{ agentId: AGENT, waNumber: ADVISOR, name: "Yogesh Thaker" }];
  t.engine.extrasData = extras({ renewals: [up("Ramesh Shah", 3)] });
  t.advance(60_000);
  await t.bot.morningTick();
  assert.equal(JSON.stringify(t.engine.conv.pending.options), menu);
});

test("TODAY on demand gets the same numbered choices", async () => {
  const t = makeBot();
  at(t, WED_0930);
  t.engine.extrasData = extras({ renewals: [up("Ramesh Shah", 3)] });
  await t.bot.handle(text("today"));
  assert.match(t.transport.last(), /Renewals this week:\* 1 \(Ramesh Shah/);
  await t.bot.handle(text("1"));
  assert.equal(t.engine.messages.filter((m: any) => m.direction === "out").at(-1).intent?.startsWith("remind"), true, "'1' ran REMIND");
});

/* ── Report-opened nudge ── */

test("nudge: honest wording, logged with its own id, one choice that works", async () => {
  const t = makeBot();
  at(t, Date.parse("2026-09-30T08:00:00Z")); // 1:30 PM IST
  t.engine.nudgeList = [{ agentId: AGENT, waNumber: ADVISOR, clientId: "c-123", name: "RAMESH SHAH", insurer: "Star" }];
  assert.equal(await t.bot.nudgeTick(), 1);
  assert.match(t.transport.last(), /^👀 Someone just opened the report for Ramesh Shah \(Star\)\. A good moment to call\.\n\nReply with a number:\n1\) Follow-up message for Ramesh Shah$/);
  const logged = t.engine.messages.find((m: any) => m.intent === "nudge_view");
  assert.equal(logged.waMessageId, "nudge:c-123:2026-09-30");
  t.advance(2 * 3600_000);
  await t.bot.handle(text("1"));
  const reply = t.engine.messages.filter((m: any) => m.direction === "out").at(-1).intent;
  assert.ok(!["unknown", "help"].includes(reply), `'1' ran the follow-up draft, got ${reply}`);
});

test("nudge: the insurer is shown short", () => {
  assert.equal(viewNudge("Dhyanesh Jani", "Care Health Insurance Limited").text, "👀 Someone just opened the report for Dhyanesh Jani (Care). A good moment to call.");
});

test("nudge: only Mon-Sat 9:30 AM to 8 PM IST, never while the brief runs", async () => {
  assert.equal(inNudgeWindow(Date.parse("2026-09-30T03:59:00Z")), false, "9:29 IST");
  assert.equal(inNudgeWindow(Date.parse("2026-09-30T04:00:00Z")), true, "9:30 IST");
  assert.equal(inNudgeWindow(Date.parse("2026-09-30T14:30:00Z")), false, "8 PM IST");
  assert.equal(inNudgeWindow(Date.parse("2026-10-03T06:00:00Z")), true, "Saturday");
  assert.equal(inNudgeWindow(Date.parse("2026-10-04T06:00:00Z")), false, "Sunday");
  const t = makeBot();
  at(t, Date.parse("2026-10-04T06:00:00Z"));
  t.engine.nudgeList = [{ agentId: AGENT, waNumber: ADVISOR, clientId: "c-1", name: "A", insurer: null }];
  assert.equal(await t.bot.nudgeTick(), 0);
  at(t, Date.parse("2026-10-05T05:00:00Z"));
  t.bot["morningRunning"] = true;
  assert.equal(await t.bot.nudgeTick(), 0);
});

test("numbers on a brief stop at the end of the IST day", () => {
  assert.equal(endOfIstDay(WED_0930), Date.parse("2026-09-30T18:30:00Z"));
});

/* ── Numbered choices on everyday replies ── */

const rrow = (name: string, d: number) => ({ id: "r-" + name, name, phone: "9800011111", insurance_type: "health", insurer: "Niva Bupa", policy_name: null, premium: 12000, due_date: "2026-10-01", days_left: d });

test("RENEWALS ends with a ready reminder for the first two; '2' writes it", async () => {
  const { bot, transport, engine } = makeBot();
  engine.renewalData = { leads: [rrow("Lead One", 1)], customers: [rrow("Kavita Rao", 12)] };
  await bot.handle(text("renewals"));
  assert.match(transport.last(), /Reply with a number:\n1\) Reminder message for Lead One\n2\) Reminder message for Kavita Rao$/);
  assert.doesNotMatch(transport.last(), /Reply REMIND and a name/);
  await bot.handle(text("2"));
  assert.match(transport.last(), /Here's a message for Kavita Rao/);
});

test("FOLLOW UPS offers a follow-up message; an empty list offers nothing", async () => {
  const { bot, transport, engine } = makeBot();
  engine.followupRows = [{ id: "l1", name: "Sunita Rao", phone: "9812345678", status: "new", insurance_interest: "Health", next_follow_up: null, notes: null, days: 0 } as any];
  await bot.handle(text("follow ups"));
  assert.match(transport.last(), /Reply with a number:\n1\) Follow-up message for Sunita Rao$/);
  engine.followupRows = [];
  await bot.handle(text("follow ups"));
  assert.doesNotMatch(transport.last(), /Reply with a number/);
});

/* ── Stored misses from the live log (2026-10/11) ── */

test("'What to fix' is about the current report even when it is not fresh; 'Answer in english' switches language", async () => {
  const { isReportQuestion } = await import("../src/core/intents.js");
  const { langCommand } = await import("../src/core/i18n.js");
  assert.equal(isReportQuestion("What to fix", false), true);
  assert.equal(isReportQuestion("what's wrong", false), true);
  assert.equal(isReportQuestion("kya kami hai", false), true);
  assert.equal(isReportQuestion("call Ramesh tomorrow", false), false);
  assert.equal(langCommand("ANswer in english"), "english");
  assert.equal(langCommand("answer in hindi"), "hindi");
});

test("only things coming up: not sent to an advisor quiet for 14 days, even with a 'time to remind' line", async () => {
  const t = makeBot();
  at(t, WED_0930);
  t.engine.morningList = [{ agentId: AGENT, waNumber: ADVISOR, name: "Yogesh Thaker" }];
  t.engine.extrasData = extras({ renewals: [up("Ramesh Shah", 30)], lastInboundAt: new Date(WED_0930 - 20 * 86_400_000).toISOString() });
  assert.equal(await t.bot.morningTick(), 0);
});

test("a nudge never renumbers the brief's choices; it says what to send instead", async () => {
  const t = makeBot();
  at(t, WED_0930);
  t.engine.morningList = [{ agentId: AGENT, waNumber: ADVISOR, name: "Yogesh Thaker" }];
  t.engine.extrasData = extras({ renewals: [up("Ramesh Shah", 3)] });
  await t.bot.morningTick();
  const brief = JSON.stringify(t.engine.conv.pending.options);
  t.advance(2 * 3600_000);
  t.engine.nudgeList = [{ agentId: AGENT, waNumber: ADVISOR, clientId: "c-9", name: "Sunita Rao", insurer: null }];
  assert.equal(await t.bot.nudgeTick(), 1);
  assert.equal(JSON.stringify(t.engine.conv.pending.options), brief);
  assert.match(t.transport.last(), /When you're free, just send: follow up message for Sunita Rao$/);
});

test("nudge: the same report or advisor is not nudged twice even if the log failed", async () => {
  const t = makeBot();
  at(t, Date.parse("2026-09-30T08:00:00Z"));
  t.engine.logMessage = async () => { throw new Error("backend down"); };
  t.engine.nudgeList = [{ agentId: AGENT, waNumber: ADVISOR, clientId: "c-1", name: "Ramesh Shah", insurer: null }];
  assert.equal(await t.bot.nudgeTick(), 1);
  t.advance(10 * 60_000);
  assert.equal(await t.bot.nudgeTick(), 0, "same report");
  t.engine.nudgeList = [{ agentId: AGENT, waNumber: ADVISOR, clientId: "c-2", name: "Sunita Rao", insurer: null }];
  assert.equal(await t.bot.nudgeTick(), 0, "same advisor within 2 hours");
});
