/**
 * "You have a new lead" to the advisor (migration 057): the email job and the bot's two routes, on a
 * real Postgres engine in process with the real table definitions. NOT Supabase, NOT the shared
 * database. No email or WhatsApp message is sent. Invented names only.
 *
 * One connection: this cannot show two servers racing. It does show that a fresh claim stops a send,
 * which is what the race comes down to.
 *
 * Run: npx tsx --test backend/server/tests/leadAlerts.test.ts
 */
import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import nodemailer from "nodemailer";

import { sendMail, type MailInput } from "../lib/mailer";
import { alertsReady, createLeadAlertJob, dueLeads, leadAlertEmail, startLeadAlertEmails } from "../services/leadAlerts";
import { registerWaLeadAlerts } from "../whatsapp/leadAlerts";
import { connectLeadNotes } from "../../../shared/advisorPrompt";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const sql = (f: string) => fs.readFileSync(path.join(root, "migrations", f), "utf8");
const COPY = "20261230000001_advisor_lead_alerts.sql";
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [ANN, RAVI, MEENA, NONAME] = [1, 11, 12, 13].map(id);

let pg: any;
let db: { query(t: string, p?: unknown[]): Promise<any> };
let refuse: RegExp | null = null; // makes matching statements fail
let mails: MailInput[] = [];
const ok = async (m: MailInput) => { mails.push(m); return true; };
const rows = async (q: string, p: unknown[] = []) => (await pg.query(q, p)).rows as any[];
const to = () => mails.map((m) => m.to);

const routes = new Map<string, any>();
async function wa(method: string, url: string, agent = RAVI, body?: unknown) {
  let status = 200; let out: any;
  const res = { status(s: number) { status = s; return res; }, json(b: any) { out = b; return res; } };
  await routes.get(`${method} ${url}`)({ headers: { a: agent }, body }, res);
  return { status, body: out };
}
const listed = async () => (await wa("GET", "/api/internal/wa/lead-alerts")).body.alerts;

/** What the admin app does (api/leads/[id]/route.ts), including sending its own PC's time. */
async function assign(req: string, agent: string, pcTime = "2020-01-01T00:00:00.000Z") {
  const [q] = await rows("SELECT * FROM agent_connect_requests WHERE id = $1", [req]);
  let lead = q.pushed_lead_id;
  if (lead) await pg.query("UPDATE agent_leads SET agent_id = $1 WHERE id = $2", [agent, lead]);
  else [{ id: lead }] = await rows(
    "INSERT INTO agent_leads (agent_id, name, phone, source, status, notes) VALUES ($1, $2, $3, 'IndSure', 'new', $4) RETURNING id",
    [agent, q.name, q.phone, connectLeadNotes(q)]);
  await pg.query("UPDATE agent_connect_requests SET assigned_agent_id = $1, assigned_at = $2, pushed_lead_id = $3 WHERE id = $4", [agent, pcTime, lead, req]);
  return lead as string;
}
async function takeBack(req: string) {
  await pg.query("DELETE FROM agent_leads WHERE id = (SELECT pushed_lead_id FROM agent_connect_requests WHERE id = $1)", [req]);
  await pg.query("UPDATE agent_connect_requests SET assigned_agent_id = NULL, assigned_at = NULL, pushed_lead_id = NULL WHERE id = $1", [req]);
}
/** Pretend it was given out this long ago. The trigger is off for the change. */
async function age(req: string, interval: string) {
  await pg.exec("ALTER TABLE agent_connect_requests DISABLE TRIGGER agent_connect_requests_assigned_at");
  await pg.query("UPDATE agent_connect_requests SET assigned_at = now() - $2::interval WHERE id = $1", [req, interval]);
  await pg.exec("ALTER TABLE agent_connect_requests ENABLE TRIGGER agent_connect_requests_assigned_at");
}
async function request() {
  return (await rows(
    `INSERT INTO agent_connect_requests (user_id, name, phone, email, topic, message, consent)
     VALUES ($1, 'Asha Secret', '9000000001', 'asha@example.test', 'review', 'My room rent question', true) RETURNING id`, [ANN]))[0].id as string;
}
async function given(agent = RAVI, interval = "5 minutes") {
  const r = await request();
  const lead = await assign(r, agent);
  await age(r, interval);
  return { r, lead };
}

before(async () => {
  process.env.PGLITE_FROM = path.join(root, "backend/package.json");
  const { openMemoryDb } = await import("../../../scripts/dev-db/memory-db.mjs" as string);
  pg = await openMemoryDb({ before: COPY });
  db = {
    async query(t, p) {
      if (refuse?.test(t)) throw new Error("refused by the test");
      const r = await pg.query(t, p as any[]);
      return { rows: r.rows, rowCount: r.affectedRows || r.rows.length };
    },
  };
  for (const u of [ANN, RAVI, MEENA, NONAME]) await pg.query("INSERT INTO auth.users (id, email) VALUES ($1, $2)", [u, `${u}@example.test`]);
  await pg.query("INSERT INTO individual_profiles (id, email) VALUES ($1, 'asha@example.test')", [ANN]);
  await pg.query("INSERT INTO agents (id, email, full_name, plan) VALUES ($1, 'ravi@example.test', 'Ravi Kumar', 'agent'), ($2, 'meena@example.test', 'Meena Rao', 'free')", [RAVI, MEENA]);
  await pg.query("INSERT INTO agents (id, email) VALUES ($1, 'noname@example.test')", [NONAME]);
  for (const [a, n] of [[RAVI, "919800000001"], [MEENA, "919800000002"]]) {
    await pg.query("INSERT INTO whatsapp_link (agent_id, wa_number, status) VALUES ($1, $2, 'active')", [a, n]);
    await pg.query("INSERT INTO wa_allowlist (agent_id) VALUES ($1)", [a]);
  }

  // Before 057: nothing is sent and nothing breaks.
  const early = await request();
  await assign(early, RAVI, new Date(Date.now() - 600_000).toISOString());
  assert.equal(await alertsReady(db), false);
  assert.equal(await createLeadAlertJob(db, ok)(), 0);
  registerWaLeadAlerts({ get: (p, h) => routes.set(`GET ${p}`, h), post: (p, h) => routes.set(`POST ${p}`, h) },
    { pool: db, log: { error: () => {} }, scopedAgent: async (q: any) => q.headers.a });
  assert.deepEqual(await listed(), []);

  await pg.exec(sql("057_advisor_lead_alerts.sql"));
  // A lead given out minutes before 057 is not announced on either channel.
  assert.equal(await createLeadAlertJob(db, ok)(), 0);
  assert.deepEqual(await listed(), []);
  assert.deepEqual(mails, []);
});
after(async () => { await pg.close(); });
beforeEach(async () => {
  refuse = null; mails = [];
  await pg.exec("DELETE FROM wa_message; DELETE FROM agent_connect_requests; DELETE FROM agent_leads;");
});

test("057: check file is all ok, it can run twice, and the copy is the same", async () => {
  const { r } = await given(); // given out, not announced yet
  await pg.exec(sql("057_advisor_lead_alerts.sql"));
  assert.deepEqual((await dueLeads(db, "email")).map((d) => d.requestId), [r], "running it again does not silence a waiting lead");
  assert.deepEqual((await rows(sql("057_advisor_lead_alerts_check.sql"))).map((x) => x.ok), [true, true, true]);
  assert.equal(sql("057_advisor_lead_alerts.sql"), fs.readFileSync(path.join(root, "supabase/migrations", COPY), "utf8"));
});

test("the database clock is used, whatever the PC says", async () => {
  const r = await request();
  for (const pc of ["2020-01-01T00:00:00Z", "2031-01-01T00:00:00Z"]) {
    await assign(r, RAVI, pc);
    const [x] = await rows("SELECT abs(extract(epoch FROM clock_timestamp() - assigned_at)) < 5 AS now FROM agent_connect_requests WHERE id = $1", [r]);
    assert.equal(x.now, true, pc);
  }
  await pg.query("UPDATE agent_connect_requests SET status = 'contacted' WHERE id = $1", [r]);
  await takeBack(r);
  assert.equal((await rows("SELECT assigned_at FROM agent_connect_requests WHERE id = $1", [r]))[0].assigned_at, null);
});

test("one email after two minutes, then never again", async () => {
  const run = createLeadAlertJob(db, ok);
  const r = await request();
  await assign(r, RAVI);
  assert.equal(await run(), 0, "not yet: it may be a wrong pick");
  await age(r, "3 minutes");
  assert.equal(await run(), 1);
  assert.equal(await run(), 0);
  assert.equal(await createLeadAlertJob(db, ok)(), 0, "nor after a restart");
  assert.deepEqual(to(), ["ravi@example.test"]);
  const [x] = await rows("SELECT advisor_alerted_for = assigned_at AS same, advisor_alerted_at IS NOT NULL AS at, advisor_wa_alerted_for FROM agent_connect_requests");
  assert.deepEqual(x, { same: true, at: true, advisor_wa_alerted_for: null }, "WhatsApp is still waiting");
});

test("moved: the new advisor hears, the first does not hear again; back again is news again", async () => {
  const run = createLeadAlertJob(db, ok);
  const { r } = await given();
  await run();
  for (const a of [MEENA, RAVI]) { await assign(r, a); await age(r, "3 minutes"); await run(); await run(); }
  assert.deepEqual(to(), ["ravi@example.test", "meena@example.test", "ravi@example.test"]);
});

test("a wrong pick fixed at once tells only the right advisor", async () => {
  const run = createLeadAlertJob(db, ok);
  const r = await request();
  await assign(r, MEENA); await run();
  await assign(r, RAVI); await age(r, "3 minutes"); await run();
  assert.deepEqual(to(), ["ravi@example.test"]);
});

test("nothing when taken back, closed, started on, or a day old", async () => {
  const a = await given(); await takeBack(a.r);
  const b = await given(); await pg.query("UPDATE agent_connect_requests SET status = 'closed' WHERE id = $1", [b.r]);
  const c = await given(); await pg.query("UPDATE agent_leads SET status = 'contacted' WHERE id = $1", [c.lead]);
  const d = await given(); await pg.query("UPDATE agent_leads SET notes = notes || ' called' WHERE id = $1", [d.lead]);
  const e = await given(); await pg.query("UPDATE agent_leads SET next_follow_up = CURRENT_DATE WHERE id = $1", [e.lead]);
  await given(RAVI, "25 hours");
  assert.equal(await createLeadAlertJob(db, ok)(), 0);
  assert.deepEqual((await listed()).flatMap((x: any) => x.leads).length, 1, "WhatsApp still has the day-old one, nothing else");
});

test("cancelled while an earlier email is going out: not sent", async () => {
  const one = await given(RAVI, "9 minutes");
  const two = await given(MEENA, "5 minutes");
  const run = createLeadAlertJob(db, async (m) => { await takeBack(two.r); return ok(m); });
  assert.equal(await run(), 1);
  assert.deepEqual(to(), ["ravi@example.test"]);
  assert.ok(one.r);
});

test("mail service down: tried again after 10 minutes, not before, and marked only when it works", async () => {
  const { r } = await given();
  let tries = 0;
  const down = createLeadAlertJob(db, async () => { tries++; return false; });
  await down(); await down();
  assert.equal(tries, 1);
  assert.equal((await rows("SELECT advisor_alerted_at FROM agent_connect_requests"))[0].advisor_alerted_at, null);
  // The claim is 11 minutes old, and so was made after the lead was given out 15 minutes ago.
  await age(r, "15 minutes");
  await pg.query("UPDATE agent_connect_requests SET advisor_alert_claimed_at = now() - interval '11 minutes'");
  assert.equal(await createLeadAlertJob(db, ok)(), 1);
});

test("a try for the first advisor does not hold up the next one", async () => {
  const { r } = await given();
  await createLeadAlertJob(db, async () => false)();
  await pg.query("UPDATE agent_connect_requests SET advisor_alert_claimed_at = now() - interval '4 minutes'");
  await assign(r, MEENA); await age(r, "3 minutes");
  assert.equal(await createLeadAlertJob(db, ok)(), 1);
  assert.deepEqual(to(), ["meena@example.test"]);
});

test("a mailer that never answers, or throws, does not stop the job", async () => {
  await given(RAVI, "9 minutes"); await given(MEENA, "5 minutes");
  let n = 0;
  const run = createLeadAlertJob(db, (m) => (++n === 1 ? new Promise(() => {}) : ok(m)), 50);
  assert.equal(await run(), 1);
  assert.deepEqual(to(), ["meena@example.test"]);
  await given(RAVI);
  assert.equal(await createLeadAlertJob(db, async () => { throw new Error("no"); })(), 0);
});

test("sent but not marked: only the marking is tried again", async () => {
  const { r } = await given();
  const run = createLeadAlertJob(db, ok);
  refuse = /SET advisor_alerted_for/;
  await run(); await run();
  await pg.query("UPDATE agent_connect_requests SET advisor_alert_claimed_at = now() - interval '1 hour'");
  await run();
  assert.equal(mails.length, 1);
  refuse = null;
  await run();
  assert.equal(mails.length, 1);
  assert.equal((await rows("SELECT advisor_alerted_for = assigned_at AS done FROM agent_connect_requests WHERE id = $1", [r]))[0].done, true);
});

test("the database refusing everything does not throw", async () => {
  await given();
  refuse = /./;
  assert.equal(await createLeadAlertJob(db, ok)(), 0);
  assert.equal((await wa("GET", "/api/internal/wa/lead-alerts")).status, 500);
});

test("two runs of one server at the same moment: one email", async () => {
  await given();
  const run = createLeadAlertJob(db, ok);
  await Promise.all([run(), run()]);
  assert.equal(mails.length, 1);
});

test("another server claimed it a moment ago: this one stays quiet", async () => {
  await given();
  await pg.query("UPDATE agent_connect_requests SET advisor_alert_claimed_at = now()");
  assert.equal(await createLeadAlertJob(db, ok)(), 0);
});

test("the email: both languages, a link, and nothing about the person", async () => {
  await given(); await given(NONAME);
  await createLeadAlertJob(db, ok)();
  const all = mails.map((m) => m.subject + m.text + (m.html ?? "") + (m.replyTo ?? "")).join("\n");
  assert.doesNotMatch(all, /Asha|Secret|9000000001|asha@|room rent/i);
  assert.match(mails[0].text, /^Hello Ravi,[\s\S]*https:\/\/indsure\.in\/agent\/leads[\s\S]*नमस्ते Ravi,/);
  assert.match(mails[1].text, /^Hello,\n[\s\S]*नमस्ते,\n/);
  assert.equal(leadAlertEmail("  ").text.startsWith("Hello,\n"), true);
});

test("off unless switched on", (t) => {
  const timer = t.mock.method(globalThis, "setInterval", () => ({ unref() {} }) as any);
  for (const v of [undefined, "", "off", "true"]) {
    if (v === undefined) delete process.env.LEAD_ALERT_EMAILS; else process.env.LEAD_ALERT_EMAILS = v;
    startLeadAlertEmails(db);
  }
  assert.equal(timer.mock.callCount(), 0);
  Object.assign(process.env, { LEAD_ALERT_EMAILS: "on", MAIL_SMTP_HOST: "127.0.0.1", MAIL_SMTP_PORT: "1", MAIL_SMTP_USER: "u", MAIL_SMTP_PASS: "p" });
  startLeadAlertEmails(db);
  assert.equal(timer.mock.callCount(), 1);
  delete process.env.LEAD_ALERT_EMAILS;
});

test("a refused email does not put the address in the log", async (t) => {
  const said: string[] = [];
  t.mock.method(console, "error", (...a: unknown[]) => { said.push(a.join(" ")); });
  t.mock.method(console, "warn", (...a: unknown[]) => { said.push(a.join(" ")); });
  t.mock.method(nodemailer, "createTransport", () => ({
    sendMail: async () => { throw Object.assign(new Error("554 rejected: ravi@example.test"), { code: "EENVELOPE", responseCode: 554 }); },
  }) as any);
  Object.assign(process.env, { MAIL_SMTP_HOST: "127.0.0.2", MAIL_SMTP_PORT: "2", MAIL_SMTP_USER: "u2", MAIL_SMTP_PASS: "p", MAIL_FROM: "x@example.test" });
  assert.equal(await sendMail({ to: "ravi@example.test", subject: "s", text: "t" }), false);
  delete process.env.MAIL_SMTP_HOST;
  assert.equal(await sendMail({ to: "ravi@example.test", subject: "s", text: "t" }), false);
  assert.equal(said.length, 2);
  assert.doesNotMatch(said.join("\n"), /ravi/);
  assert.match(said[0], /EENVELOPE 554/);
});

/* ── WhatsApp routes ── */

test("listed: paid and linked, all their waiting leads together, no personal data", async () => {
  const a = await given(); const b = await given(RAVI, "20 hours"); await given(MEENA);
  const out = await listed();
  assert.deepEqual(out.map((x: any) => [x.agentId, x.waNumber]), [[RAVI, "919800000001"]], "Meena is on the Free plan");
  assert.deepEqual(out[0].leads.map((l: any) => l.requestId).sort(), [a.r, b.r].sort());
  assert.doesNotMatch(JSON.stringify(out), /Asha|9000000001|room rent/);
});

test("MORNING OFF, not linked, a message in the last 30 minutes, or 73 hours old: not listed", async () => {
  const { r } = await given(RAVI, "71 hours");
  assert.equal((await listed()).length, 1);
  await pg.query("INSERT INTO wa_message (agent_id, direction, type, intent) VALUES ($1, 'out', 'text', 'morning_off')", [RAVI]);
  assert.equal((await listed()).length, 0);
  await pg.exec("DELETE FROM wa_message");
  await pg.query("INSERT INTO wa_message (agent_id, direction, type, intent, created_at) VALUES ($1, 'out', 'text', 'lead_alert', now() - interval '29 minutes')", [RAVI]);
  assert.equal((await listed()).length, 0);
  await pg.exec("UPDATE wa_message SET created_at = now() - interval '31 minutes'");
  assert.equal((await listed()).length, 1);
  await pg.query("UPDATE whatsapp_link SET status = 'revoked' WHERE agent_id = $1", [RAVI]);
  assert.equal((await listed()).length, 0);
  await pg.query("UPDATE whatsapp_link SET status = 'active' WHERE agent_id = $1", [RAVI]);
  await age(r, "73 hours");
  assert.equal((await listed()).length, 0);
});

test("marked: only that assignment, only by that advisor, and the email is separate", async () => {
  const { r } = await given();
  const [{ leads }] = await listed();
  assert.equal((await wa("POST", "/api/internal/wa/lead-alerts/sent", MEENA, { leads })).body.marked, 0);
  assert.equal((await wa("POST", "/api/internal/wa/lead-alerts/sent", RAVI, { leads })).body.marked, 1);
  assert.deepEqual(await listed(), []);
  assert.equal((await dueLeads(db, "email")).length, 1);
  await assign(r, MEENA); await assign(r, RAVI); await age(r, "3 minutes");
  assert.equal((await wa("POST", "/api/internal/wa/lead-alerts/sent", RAVI, { leads })).body.marked, 0, "an old mark does not silence a new assignment");
  assert.equal((await listed()).length, 1);
  for (const bad of [undefined, {}, { leads: [] }, { leads: [{ requestId: "x", assignedAt: "now" }] }, { leads: [{ requestId: r, assignedAt: "x" }] }]) {
    assert.equal((await wa("POST", "/api/internal/wa/lead-alerts/sent", RAVI, bad)).status, 400);
  }
});

test("a time with six decimals, in UTC or India time: one email, and WhatsApp is marked", async () => {
  for (const zone of ["UTC", "Asia/Kolkata"]) {
    await pg.exec(`SET TIME ZONE '${zone}'`);
    mails = [];
    const { r } = await given();
    await pg.exec("ALTER TABLE agent_connect_requests DISABLE TRIGGER agent_connect_requests_assigned_at");
    await pg.query("UPDATE agent_connect_requests SET assigned_at = date_trunc('second', now()) - interval '5 minutes' + interval '123457 microseconds' WHERE id = $1", [r]);
    await pg.exec("ALTER TABLE agent_connect_requests ENABLE TRIGGER agent_connect_requests_assigned_at");
    const run = createLeadAlertJob(db, ok);
    await run(); await run(); await createLeadAlertJob(db, ok)();
    assert.equal(mails.length, 1, zone);
    const [{ leads }] = await listed();
    assert.match(leads[0].assignedAt, /\.123457[+-]/);
    assert.equal((await wa("POST", "/api/internal/wa/lead-alerts/sent", RAVI, { leads })).body.marked, 1, zone);
    assert.deepEqual(await listed(), []);
  }
  await pg.exec("SET TIME ZONE 'UTC'");
});

test("057 undo removes the columns and 057 can run again", async () => {
  await pg.exec(sql("057_advisor_lead_alerts_down.sql"));
  assert.equal(await alertsReady(db), false);
  await assign(await request(), RAVI);
  await pg.exec(sql("057_advisor_lead_alerts.sql"));
  assert.equal(await alertsReady(db), true);
});
