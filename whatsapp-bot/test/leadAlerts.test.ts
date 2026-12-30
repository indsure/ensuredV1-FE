// 2026-12-30: "You have a new lead from IndSure" (docs/plans/2026-12-30-advisor-lead-alert.md).
// Who is listed and the 30-minute rule live in the backend: backend/server/tests/leadAlerts.test.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { makeBot, text, AGENT, ADVISOR } from "./fakes.js";
import { leadAlertText, MORNING } from "../src/core/morning.js";
import { localise } from "../src/core/i18n.js";

const WED_1400 = Date.parse("2026-09-30T08:30:00Z"); // Wed 30 Sep 2026, 2 PM IST
const ist = (day: string, time: string) => Date.parse(`${day}T${time}:00+05:30`);
const at = (t: ReturnType<typeof makeBot>, ms: number) => t.advance(ms - t.bot["now"]());
const B = "00000000-0000-0000-0000-0000000000bb";
const lead = (n: number) => ({ requestId: `r${n}`, assignedAt: "2026-09-30 08:00:00.123456+00" });
const forAgent = (agentId: string, ...n: number[]) => ({ agentId, waNumber: agentId === B ? "919800000002" : ADVISOR.replace(/\D/g, ""), leads: n.map(lead) });
function setup(ms = WED_1400) { const t = makeBot(); at(t, ms); return t; }
const last = (t: ReturnType<typeof makeBot>) => t.transport.sent.at(-1)!.text;

test("one lead: one message with a link, marked, and not again", async () => {
  const t = setup();
  t.engine.leadAlertList = [forAgent(AGENT, 1)];
  assert.equal(await t.bot.leadTick(), 1);
  assert.match(last(t), /^🔔 You have a new lead from IndSure\./);
  assert.match(last(t), /https:\/\/indsure\.in\/agent\/leads/);
  assert.doesNotMatch(last(t), /Reply|1\)/);
  assert.deepEqual(t.engine.leadAlertsMarked, [{ agentId: AGENT, leads: [lead(1)] }]);
  assert.equal(await t.bot.leadTick(), 0);
});

test("two leads make one message; two advisors are 20 to 40 seconds apart", async () => {
  const t = setup();
  t.engine.leadAlertList = [forAgent(AGENT, 1, 2), forAgent(B, 3)];
  const from = t.bot["now"]();
  assert.equal(await t.bot.leadTick(), 2);
  assert.match(t.transport.sent[0].text, /You have 2 new leads from IndSure/);
  assert.match(t.transport.sent[1].text, /You have a new lead/);
  const gap = t.bot["now"]() - from;
  assert.ok(gap >= 20_000 && gap <= 41_000, String(gap));
});

test("hours: Monday to Saturday, 9:30 AM to 8 PM", async () => {
  for (const [day, time, n] of [
    ["2026-09-30", "09:29", 0], ["2026-09-30", "09:30", 1], ["2026-09-30", "19:59", 1], ["2026-09-30", "20:00", 0],
    ["2026-10-03", "12:00", 1], ["2026-10-04", "12:00", 0],
  ] as const) {
    const t = setup(ist(day, time));
    t.engine.leadAlertList = [forAgent(AGENT, 1)];
    assert.equal(await t.bot.leadTick(), n, `${day} ${time}`);
  }
});

test("cancelled during the pause: the second advisor is not told", async () => {
  const t = setup();
  t.engine.leadAlertList = [forAgent(AGENT, 1), forAgent(B, 2)];
  const sleep = t.bot["sleep"].bind(t.bot);
  (t.bot as any).sleep = async (ms: number) => { if (ms >= 20_000) t.engine.leadAlertList = []; await sleep(ms); };
  assert.equal(await t.bot.leadTick(), 1);
  assert.equal(t.transport.sent.length, 1);
});

test("the morning messages start during the pause: stop, and send later", async () => {
  const t = setup();
  t.engine.leadAlertList = [forAgent(AGENT, 1), forAgent(B, 2)];
  const sleep = t.bot["sleep"].bind(t.bot);
  (t.bot as any).sleep = async (ms: number) => { if (ms >= 20_000) (t.bot as any).morningRunning = true; await sleep(ms); };
  assert.equal(await t.bot.leadTick(), 1);
  assert.equal(await t.bot.leadTick(), 0);
  (t.bot as any).morningRunning = false;
  assert.equal(await t.bot.leadTick(), 1);
});

test("never together with report notes, either way round, nor twice at once", async () => {
  const t = setup();
  t.engine.leadAlertList = [forAgent(AGENT, 1)];
  t.engine.nudgeList = [{ agentId: AGENT, waNumber: "919800000001", clientId: "c1", name: "Ramesh Shah", insurer: null }];
  (t.bot as any).nudgeRunning = true;
  assert.equal(await t.bot.leadTick(), 0);
  (t.bot as any).nudgeRunning = false; (t.bot as any).leadRunning = true;
  assert.equal(await t.bot.nudgeTick(), 0);
  (t.bot as any).leadRunning = false;
  assert.deepEqual((await Promise.all([t.bot.leadTick(), t.bot.leadTick()])).sort(), [0, 1]);
});

test("WhatsApp down: not marked, left alone for 30 minutes, then sent", async () => {
  const t = setup();
  t.engine.leadAlertList = [forAgent(AGENT, 1)];
  const send = t.transport.sendText.bind(t.transport);
  t.transport.sendText = async () => { throw new Error("down"); };
  assert.equal(await t.bot.leadTick(), 0);
  assert.deepEqual(t.engine.leadAlertsMarked, []);
  t.transport.sendText = send;
  t.advance(20 * 60_000);
  assert.equal(await t.bot.leadTick(), 0);
  t.advance(11 * 60_000);
  assert.equal(await t.bot.leadTick(), 1);
});

test("sent but not marked: only the marking is tried again, even after 30 minutes; others still get theirs", async () => {
  const t = setup();
  t.engine.leadAlertList = [forAgent(AGENT, 1)];
  const mark = t.engine.leadAlertsSent.bind(t.engine);
  t.engine.leadAlertsSent = async (a: string, l: any[]) => { if (a === AGENT) throw new Error("no"); return mark(a, l); };
  assert.equal(await t.bot.leadTick(), 1);
  t.advance(40 * 60_000);
  t.engine.leadAlertList.push(forAgent(B, 5));
  assert.equal(await t.bot.leadTick(), 1);
  assert.equal(t.transport.sent.length, 2);
  // A newer lead for the first advisor is announced alone, as one.
  t.engine.leadAlertList[0].leads.push(lead(2));
  t.advance(40 * 60_000);
  assert.equal(await t.bot.leadTick(), 1);
  assert.match(last(t), /a new lead/);
  t.engine.leadAlertsSent = mark;
  await t.bot.leadTick();
  assert.deepEqual(t.engine.leadAlertsMarked.at(-1), { agentId: AGENT, leads: [lead(1), lead(2)] });
  assert.equal(t.transport.sent.length, 3);
});

test("an advisor who unlinked right after does not hold the others up", async () => {
  const t = setup();
  t.engine.leadAlertList = [forAgent(AGENT, 1)];
  let calls = 0;
  t.engine.leadAlertsSent = async () => { calls++; throw Object.assign(new Error("x"), { status: 403 }); };
  await t.bot.leadTick();
  t.engine.leadAlertList = [];
  await t.bot.leadTick();
  assert.equal(calls, 1);
});

test("a backend without the route: nothing sent, nothing thrown", async () => {
  const t = setup();
  t.engine.leadAlerts = async () => { throw Object.assign(new Error("404"), { status: 404 }); };
  assert.equal(await t.bot.leadTick(), 0);
  assert.equal(await t.bot.leadTick(), 0);
});

test("the morning message's numbers still work after a lead message", async () => {
  const t = setup();
  const options = [{ label: "Your leads", command: "show my leads" }];
  await t.engine.putConversation(AGENT, { state: "SUGGESTED", currentClientId: null, pending: { options, at: t.bot["now"](), until: t.bot["now"]() + 6 * 3600_000, fromTick: true } });
  t.engine.leadAlertList = [forAgent(AGENT, 1)];
  await t.bot.leadTick();
  assert.deepEqual((await t.engine.getConversation()).pending.options, options);
  await t.bot.handle(text("1"));
  assert.match(last(t), /leads/i);
});

test("a bot that just started writes in the advisor's saved language", async () => {
  const t = setup();
  await t.engine.putConversation(AGENT, { state: "IDLE", currentClientId: null, pending: { replyLang: "hindi" } });
  t.engine.leadAlertList = [forAgent(AGENT, 1)];
  await t.bot.leadTick();
  assert.match(last(t), /^🔔 IndSure से आपको नई लीड मिली है/);
  assert.doesNotMatch(last(t), /See their|Please|If you/);
});

test("every line has its Hindi and Hinglish, MORNING ON and OFF too", () => {
  for (const s of [leadAlertText(1, "https://indsure.in"), leadAlertText(3, "https://indsure.in"), MORNING.on(), MORNING.off()]) {
    for (const line of s.split("\n").filter(Boolean)) {
      const [hi, hing] = [localise(line, "hindi"), localise(line, "hinglish")];
      assert.match(hi, /[ऀ-ॿ]/, line);
      assert.notEqual(hing, line);
      assert.doesNotMatch(hing, /[ऀ-ॿ]/);
      if (line.includes("https")) for (const x of [hi, hing]) assert.ok(x.includes("https://indsure.in/agent/leads"));
    }
  }
  assert.match(localise(leadAlertText(3, "x"), "hindi"), /3 नई लीड/);
});
