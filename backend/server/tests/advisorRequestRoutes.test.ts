/**
 * Asking for an advisor, and the report the advisor may open (migration 056), over HTTP on a real
 * Postgres engine in process with the real table definitions. NOT Supabase, NOT the shared database.
 * Invented names only.
 *
 * Run: npx tsx --test backend/server/tests/advisorRequestRoutes.test.ts
 */
import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import express from "express";

import { pool } from "../lib/db"; // its query and connect are replaced below: it never connects
import { registerAdvisorRequestRoutes } from "../advisorRequestRoutes";
import { INDIVIDUAL_TABLES, deleteForTable } from "../services/accountData";
import { connectLeadNotes } from "../../../shared/advisorPrompt";
import { CONSENT_WORDINGS, wordingId } from "../../../shared/advisorShare";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, "../../..");
const sql = (f: string) => fs.readFileSync(path.join(root, "migrations", f), "utf8");
const COPY = "20261230000000_advisor_report_shares.sql";
delete process.env.AGENT_CONNECT_NOTIFY_EMAIL;

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [ANN, BOB, ADV1, ADV2, OWNER] = [1, 2, 11, 12, 13].map(id);
const [HEALTH, READING, MOTOR, BOBS, FAILED] = [21, 22, 23, 24, 25].map(id);

let pg: any;
let base = "";
let server: { close(): void };
const logged: string[] = [];

async function call(method: string, url: string, who: string, body?: unknown) {
  const r = await fetch(base + url, {
    method, headers: { "Content-Type": "application/json", "x-who": who }, body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: r.status, body: (await r.json()) as any, cache: r.headers.get("cache-control") };
}
const rows = async (q: string, p: unknown[] = []) => (await pg.query(q, p)).rows as any[];
const form = (extra: object = {}) => ({ name: "Ann Test", phone: "9000000001", topic: "review", message: "Room rent?", consent: true, ...extra });
const ask = (variant: any, policyId?: string, who = ANN, extra: object = {}) =>
  call("POST", "/api/me/connect-agent", who, form({ wordingId: wordingId(variant, "en"), policyId, ...extra }));

/** What the admin app does when a request is given to an advisor. */
async function assign(agent: string, requestId: string) {
  const [q] = await rows("SELECT * FROM agent_connect_requests WHERE id = $1", [requestId]);
  const [l] = await rows(
    "INSERT INTO agent_leads (agent_id, name, phone, source, status, notes) VALUES ($1, $2, $3, 'IndSure', 'new', $4) RETURNING id",
    [agent, q.name, q.phone, connectLeadNotes(q)]);
  await pg.query("UPDATE agent_connect_requests SET assigned_agent_id = $1, pushed_lead_id = $2 WHERE id = $3", [agent, l.id, requestId]);
  return l.id as string;
}
const report = (lead: string, agent = ADV1) => call("GET", `/api/agent/leads/${lead}/shared-report`, agent);
const stateOf = async (lead: string, agent = ADV1) =>
  (await call("GET", "/api/agent/lead-requests", agent)).body.requests.find((r: any) => r.lead_id === lead)?.report;

before(async () => {
  process.env.PGLITE_FROM = path.join(root, "backend/package.json");
  const { openMemoryDb } = await import("../../../scripts/dev-db/memory-db.mjs" as string);
  pg = await openMemoryDb({ before: COPY });
  await pg.exec("ALTER ROLE service_role BYPASSRLS"); // as on Supabase; the stand-in role lacks it
  for (const [n, u] of Object.entries({ ann: ANN, bob: BOB, adv1: ADV1, adv2: ADV2, owner: OWNER })) {
    await pg.query("INSERT INTO auth.users (id, email) VALUES ($1, $2)", [u, `${n}@example.test`]);
  }
  for (const u of [ANN, BOB]) await pg.query("INSERT INTO individual_profiles (id, email) VALUES ($1, 'p@example.test')", [u]);
  for (const u of [ADV1, ADV2, OWNER]) await pg.query("INSERT INTO agents (id, email) VALUES ($1, $2)", [u, `${u}@example.test`]);

  const query = async (text: string, params?: unknown[]) => {
    const r = await pg.query(text, params as any[]);
    return { rows: r.rows, rowCount: r.affectedRows || r.rows.length };
  };
  (pool as any).query = query;
  // One connection in memory: hand it out to one transaction at a time, as a row lock would.
  let tail = Promise.resolve();
  (pool as any).connect = async () => {
    const prev = tail;
    let free!: () => void;
    tail = new Promise((r) => { free = r; });
    await prev;
    return { query, release: free };
  };
  const app = express();
  app.use(express.json());
  const who = async (req: any) => String(req.headers["x-who"]);
  registerAdvisorRequestRoutes(app, { requireIndividual: who, verifyJwt: who, recordAccess: async (_r, a, _c, action) => { logged.push(`${a} ${action}`); } });
  const s = app.listen(0);
  server = s;
  await new Promise((r) => s.once("listening", r));
  base = `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
});
after(async () => { server.close(); await pg.close(); });

beforeEach(async () => {
  logged.length = 0;
  await pg.exec("DELETE FROM agent_connect_requests; DELETE FROM agent_leads; DELETE FROM individual_policies;");
  const add = (pid: string, user: string, type: string, status: string, rep: unknown, ext: unknown) => pg.query(
    `INSERT INTO individual_policies (id, user_id, insurance_type, status, filename, pdf_url, report_data, extracted_data, score, insurer, policy_name)
     VALUES ($1, $2, $3, $4, 'secret-file.pdf', 'https://files.example/secret-link', $5, $6, 49, 'Example Insurer', 'Example Plan')`,
    [pid, user, type, status, rep && JSON.stringify(rep), ext && JSON.stringify(ext)]);
  await add(HEALTH, ANN, "health", "done", { identity: { city: "Indore" }, read_from_scan: true, __companions: [{ url: "secret-companion" }], __internal: { policyText: "secret-text" } }, null);
  await add(READING, ANN, "health", "processing", null, null);
  await add(FAILED, ANN, "health", "error", null, null);
  await add(MOTOR, ANN, "motor", "done", null, { insurer: "Example Insurer", make_and_model: "Example Car", policy_number: "SECRETPOL1", engine_number: "SECRETENG1", chassis_number: "SECRETCHA1", vehicle_registration_no: "SECRETREG1", nominee_name: "SECRET NOMINEE" });
  await add(BOBS, BOB, "health", "done", { identity: {} }, null);
});

test("before 056: the request is saved, and nothing claims a report was sent", async () => {
  const r = await ask("health", HEALTH);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.reportShared, false);
  const lead = await assign(ADV1, r.body.id);
  assert.equal(await stateOf(lead), null);
  assert.equal((await report(lead)).status, 404);
  assert.equal((await call("POST", "/api/me/connect-agent/cancel", ANN)).body.closed, 1);
});

test("056 applies twice, its check passes, and the Supabase copy is the same", async () => {
  await pg.exec(sql("056_advisor_report_shares.sql"));
  await pg.exec(sql("056_advisor_report_shares.sql"));
  assert.deepEqual((await rows(sql("056_advisor_report_shares_check.sql"))).map((r) => r.ok), [true, true, true, true]);
  const strip = (s: string) => s.replace(/\r\n/g, "\n").split("\n").filter((l) => !l.startsWith("--") && l !== "BEGIN;" && l !== "COMMIT;").join("\n").trim();
  assert.equal(strip(fs.readFileSync(path.join(root, "supabase/migrations", COPY), "utf8")), strip(sql("056_advisor_report_shares.sql")));
});

test("the assigned advisor opens the report; nobody else does; nothing private is in it", async () => {
  const r = await ask("health", HEALTH);
  assert.equal(r.body.reportShared, true);
  const lead = await assign(ADV1, r.body.id);
  assert.equal(await stateOf(lead), "shared");
  const got = await report(lead);
  assert.equal(got.status, 200);
  assert.equal(got.body.kind, "audit");
  assert.equal(got.body.from_scan, true);
  assert.equal(got.cache, "no-store");
  assert.doesNotMatch(JSON.stringify(got.body), /secret|filename|pdf_url|"__/i);
  assert.deepEqual(logged, [`${ADV1} lead_report_read:${HEALTH}`]);
  for (const other of [ADV2, OWNER, ANN]) assert.equal((await report(lead, other)).status, 404);
  for (const bad of [id(999), "not-an-id"]) assert.equal((await report(bad)).status, 404);
  assert.deepEqual((await call("GET", "/api/agent/lead-requests", ADV2)).body.requests, []);
  assert.doesNotMatch(JSON.stringify((await call("GET", "/api/agent/lead-requests", ADV1)).body), /secret|identity|score|policy/i);
  assert.equal(logged.length, 1);
});

test("a motor policy sends the summary only, without its numbers or nominee", async () => {
  const lead = await assign(ADV1, (await ask("other", MOTOR)).body.id);
  const got = await report(lead);
  assert.equal(got.body.kind, "data_entry");
  assert.equal(got.body.fields.make_and_model, "Example Car");
  assert.doesNotMatch(JSON.stringify(got.body), /secret/i);
});

test("someone else's policy, the wrong sentence and unknown sentences are refused and save nothing", async () => {
  assert.equal((await ask("health", BOBS)).status, 404);
  assert.equal((await ask("health")).status, 404);
  assert.equal((await ask("other", HEALTH)).status, 409);
  assert.equal((await ask("health", MOTOR)).status, 409);
  assert.equal((await call("POST", "/api/me/connect-agent", ANN, form({ wordingId: "constructor", policyId: HEALTH }))).status, 409);
  assert.equal((await call("POST", "/api/me/connect-agent", ANN, form({ consent: false }))).status, 400);
  assert.equal((await rows("SELECT 1 FROM agent_connect_requests")).length, 0);
});

test("a policy moved under another person's request is never served", async () => {
  const lead = await assign(ADV1, (await ask("health", HEALTH)).body.id);
  await pg.query("UPDATE advisor_report_shares SET policy_id = $1", [BOBS]);
  assert.equal((await report(lead)).status, 404);
});

test("states: being read, failed, declined, no policy, old form", async () => {
  for (const [variant, policy, state] of [["health_reading", READING, "reading"], ["health_reading", FAILED, "failed"], ["declined", undefined, "declined"], ["none", undefined, null]] as const) {
    await pg.exec("DELETE FROM agent_connect_requests");
    const lead = await assign(ADV1, (await ask(variant, policy)).body.id);
    assert.equal(await stateOf(lead), state, variant);
    assert.equal((await report(lead)).status, 404, variant);
  }
  await pg.exec("DELETE FROM agent_connect_requests");
  const old = await call("POST", "/api/me/connect-agent", ANN, form());
  assert.equal(old.body.reportShared, false);
  assert.equal(await stateOf(await assign(ADV1, old.body.id)), null);
  assert.equal((await rows("SELECT 1 FROM advisor_report_shares")).length, 0);
});

test("a report that finishes after the request opens by itself", async () => {
  const lead = await assign(ADV1, (await ask("health_reading", READING)).body.id);
  await pg.query("UPDATE individual_policies SET status = 'done', report_data = '{\"identity\":{}}' WHERE id = $1", [READING]);
  assert.equal(await stateOf(lead), "shared");
  assert.equal((await report(lead)).status, 200);
});

test("asking again: an offered choice replaces the last one, no offer leaves it alone, the note still matches", async () => {
  const first = await ask("health", HEALTH);
  const lead = await assign(ADV1, first.body.id);
  for (const body of [form({ wordingId: wordingId("none", "en"), message: "New cover" }), form({ message: "old page" })]) {
    const again = await call("POST", "/api/me/connect-agent", ANN, body);
    assert.deepEqual([again.body.existing, again.body.id, again.body.reportShared], [true, first.body.id, false]);
    assert.equal(await stateOf(lead), "shared");
  }
  assert.equal((await ask("other", MOTOR)).body.reportShared, true);
  assert.equal((await report(lead)).body.kind, "data_entry");
  await ask("declined");
  assert.equal(await stateOf(lead), "declined");
  assert.equal((await report(lead)).status, 404);
  assert.deepEqual((await rows("SELECT shared, ended_reason FROM advisor_report_shares ORDER BY created_at")).map((r) => [r.shared, r.ended_reason]),
    [[true, "replaced"], [true, "replaced"], [false, null]]);
  // Topic and message never changed, so an untouched lead still leaves the list on cancel.
  assert.deepEqual((await call("POST", "/api/me/connect-agent/cancel", ANN)).body, { ok: true, closed: 1, advisorKept: false, reportEnded: false });
  assert.equal((await rows("SELECT 1 FROM agent_leads")).length, 0);
});

test("two taps make one request", async () => {
  const [a, b] = await Promise.all([ask("health", HEALTH), ask("health", HEALTH)]);
  assert.equal(a.body.id, b.body.id);
  assert.equal((await rows("SELECT 1 FROM agent_connect_requests")).length, 1);
  assert.equal((await rows("SELECT 1 FROM advisor_report_shares WHERE ended_at IS NULL")).length, 1);
});

test("cancel closes the report even when the advisor keeps the lead, and reopening never brings it back", async () => {
  const r = await ask("health", HEALTH);
  const lead = await assign(ADV1, r.body.id);
  await pg.query("UPDATE agent_leads SET status = 'contacted' WHERE id = $1", [lead]);
  assert.deepEqual((await call("GET", "/api/me/shared-policies", ANN)).body.policyIds, [HEALTH]);
  assert.deepEqual((await call("GET", "/api/me/shared-policies", BOB)).body.policyIds, []);
  assert.deepEqual((await call("POST", "/api/me/connect-agent/cancel", ANN)).body, { ok: true, closed: 1, advisorKept: true, reportEnded: true });
  assert.deepEqual((await call("GET", "/api/me/shared-policies", ANN)).body.policyIds, []);
  assert.equal(await stateOf(lead), "ended");
  assert.equal((await report(lead)).status, 404);
  await pg.query("UPDATE agent_connect_requests SET status = 'new' WHERE id = $1", [r.body.id]);
  assert.equal(await stateOf(lead), "ended");
  assert.equal((await report(lead)).status, 404);
  assert.equal((await rows("SELECT ended_reason FROM advisor_report_shares"))[0].ended_reason, "cancelled");
});

test("closing in the admin app ends it, and so does the last day", async () => {
  const r = await ask("health", HEALTH);
  const lead = await assign(ADV1, r.body.id);
  await pg.exec("SET ROLE service_role");
  try { assert.equal((await pg.query("UPDATE agent_connect_requests SET status = 'closed' WHERE id = $1", [r.body.id])).affectedRows, 1); } finally { await pg.exec("RESET ROLE"); }
  await pg.query("UPDATE agent_connect_requests SET status = 'new' WHERE id = $1", [r.body.id]);
  assert.equal((await report(lead)).status, 404);
  await ask("health", HEALTH);
  assert.equal((await report(lead)).status, 200);
  const [d] = await rows("SELECT round(extract(epoch FROM expires_at - now()) / 86400)::int AS days FROM advisor_report_shares WHERE ended_at IS NULL");
  assert.equal(d.days, 90);
  await pg.query("UPDATE advisor_report_shares SET expires_at = now() - interval '1 minute' WHERE ended_at IS NULL");
  assert.equal(await stateOf(lead), "ended");
  assert.equal((await report(lead)).status, 404);
});

test("moving the lead moves the report", async () => {
  const r = await ask("health", HEALTH);
  const first = await assign(ADV1, r.body.id);
  const second = await assign(ADV2, r.body.id);
  assert.equal((await report(first)).status, 404);
  assert.equal(await stateOf(first), undefined);
  assert.equal((await report(second, ADV2)).status, 200);
});

test("the person can delete the policy, and then the account", async () => {
  const lead = await assign(ADV1, (await ask("health", HEALTH)).body.id);
  await pg.query("DELETE FROM individual_policies WHERE id = $1", [HEALTH]);
  assert.equal(await stateOf(lead), "ended");
  assert.equal((await report(lead)).status, 404);
  await ask("health_reading", READING);
  for (const t of INDIVIDUAL_TABLES) await pg.query(deleteForTable(t), [ANN]);
  assert.equal((await rows("SELECT 1 FROM advisor_report_shares")).length, 0);
});

test("the browser roles can neither read shares nor edit requests", async () => {
  for (const role of ["anon", "authenticated"]) {
    for (const q of ["SELECT * FROM advisor_report_shares", "UPDATE agent_connect_requests SET status = 'new'"]) {
      await pg.exec(`SET ROLE ${role}`);
      try { await assert.rejects(pg.query(q), /permission denied/, `${role}: ${q}`); } finally { await pg.exec("RESET ROLE"); }
    }
  }
});

test("every sentence exists in both languages, and only the right ones mention the report", () => {
  assert.equal(Object.keys(CONSENT_WORDINGS).length, 12);
  for (const [k, w] of Object.entries(CONSENT_WORDINGS)) {
    assert.ok(k.length <= 60 && w.text.length > 40, k);
    assert.equal(/[\u0900-\u097F]/.test(w.text), w.lang === "hi", k);
    if (w.lang === "en") assert.equal(/health details/.test(w.text), w.variant.startsWith("health"), k);
  }
});

test("056 undoes cleanly", async () => {
  await pg.exec(sql("056_advisor_report_shares_down.sql"));
  assert.equal((await ask("health", HEALTH)).body.reportShared, false);
  await pg.query("UPDATE agent_connect_requests SET status = 'closed'");
});
