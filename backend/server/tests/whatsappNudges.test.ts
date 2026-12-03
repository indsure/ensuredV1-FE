// 2026-12-03 nudges (docs/plans/2026-12-03-wa-nudges.md): the two read-only routes in
// whatsapp/nudges.ts, run on PGlite with the columns they read.
// Run: npm test (repo root), or from backend/: npx tsx --test server/tests/whatsappNudges.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { registerWaNudges } from "../whatsapp/nudges";

const A = "00000000-0000-0000-0000-00000000000a";
const B = "00000000-0000-0000-0000-00000000000b";
const C1 = "00000000-0000-0000-0000-0000000000c1";
const C2 = "00000000-0000-0000-0000-0000000000c2";

async function setup() {
  const db = new PGlite();
  await db.exec(`
    CREATE TABLE agents (id uuid primary key, name text, full_name text, plan text);
    CREATE TABLE whatsapp_link (agent_id uuid, wa_number text, status text, linked_at timestamptz default now());
    CREATE TABLE wa_allowlist (agent_id uuid);
    CREATE TABLE wa_message (id serial primary key, wa_message_id text UNIQUE, agent_id uuid, direction text, intent text, created_at timestamptz default now());
    CREATE TABLE customers (id uuid primary key, agent_id uuid, name text);
    CREATE TABLE clients (id uuid primary key, agent_id uuid, customer_id uuid, policyholder_name text, insurer text, insurance_type text,
                          status text default 'done', expiry_date date, created_at timestamptz default now() - interval '30 days');
    CREATE TABLE report_views (id serial primary key, client_id uuid, ip_hash text, viewed_at timestamptz default now());
    CREATE TABLE policy_renewals (agent_id uuid, client_id uuid, due_date date, status text);
    CREATE TABLE agent_leads (id uuid primary key default gen_random_uuid(), agent_id uuid, name text, created_at timestamptz default now());
    CREATE TABLE lead_policies (id uuid primary key default gen_random_uuid(), agent_id uuid, lead_id uuid, insurer text, insurance_type text, due_date date);
    INSERT INTO agents VALUES ('${A}', 'Yogesh Thaker', 'Yogesh Thaker', 'agent'), ('${B}', 'Free One', NULL, 'free');
    INSERT INTO whatsapp_link (agent_id, wa_number, status) VALUES ('${A}', '919800000001', 'active'), ('${B}', '919800000002', 'active');
    INSERT INTO wa_allowlist VALUES ('${A}'), ('${B}');
    -- both wrote to the bot yesterday
    INSERT INTO wa_message (agent_id, direction, created_at) VALUES ('${A}', 'in', now() - interval '1 day'), ('${B}', 'in', now() - interval '1 day');
    INSERT INTO clients (id, agent_id, policyholder_name, insurer, expiry_date) VALUES
      ('${C1}', '${A}', 'Ramesh Shah', 'Star Health', ((now() AT TIME ZONE 'Asia/Kolkata')::date + 16)),
      ('${C2}', '${A}', 'Sunita Rao', 'Care Health', ((now() AT TIME ZONE 'Asia/Kolkata')::date + 3));
  `);
  const routes = new Map<string, (req: any, res: any) => Promise<unknown>>();
  registerWaNudges({ get: (p: string, h: any) => routes.set(p, h) }, {
    pool: { query: (text: string, params?: unknown[]) => db.query(text, params as any[]) as any },
    log: { error: () => {} },
    scopedAgent: async (req: any) => req.query.agentId,
  });
  const call = async (p: string, query: Record<string, string> = {}) => {
    let body: any; let status = 200;
    const res = { status(s: number) { status = s; return res; }, json(b: any) { body = b; return res; } };
    await routes.get(p)!({ query }, res);
    assert.equal(status, 200, JSON.stringify(body));
    return body;
  };
  return { db, call };
}

test("nudge list: a fresh open is listed once; logging it, the 2-hour cap and the brief cutoff hold", async () => {
  const { db, call } = await setup();
  await db.exec(`INSERT INTO report_views (client_id, ip_hash, viewed_at) VALUES ('${C1}', 'x', now() - interval '5 minutes')`);
  let r = await call("/api/internal/wa/nudge/views");
  assert.deepEqual(r.nudges.map((n: any) => [n.agentId, n.clientId, n.name]), [[A, C1, "Ramesh Shah"]], "free plan B never listed");

  // The bot logs the nudge with its own id: that report is not listed again for 7 days.
  await db.exec(`INSERT INTO wa_message (wa_message_id, agent_id, direction, intent) VALUES ('nudge:${C1}:2026-12-03', '${A}', 'out', 'nudge_view')`);
  r = await call("/api/internal/wa/nudge/views");
  assert.deepEqual(r.nudges, []);

  // Another report opened: still nothing, the advisor had a nudge under 2 hours ago.
  await db.exec(`INSERT INTO report_views (client_id, ip_hash, viewed_at) VALUES ('${C2}', 'y', now() - interval '2 minutes')`);
  assert.deepEqual((await call("/api/internal/wa/nudge/views")).nudges, []);
  await db.exec(`UPDATE wa_message SET created_at = now() - interval '3 hours' WHERE intent = 'nudge_view'`);
  assert.deepEqual((await call("/api/internal/wa/nudge/views")).nudges.map((n: any) => n.clientId), [C2], "after 2 hours");

  // An open before today's brief is left to the brief.
  await db.exec(`INSERT INTO wa_message (agent_id, direction, intent, created_at) VALUES ('${A}', 'out', 'morning_brief', now())`);
  assert.deepEqual((await call("/api/internal/wa/nudge/views")).nudges, []);
});

test("nudge list: opens older than 30 minutes, right after the report was made, or from a quiet advisor are left out", async () => {
  const { db, call } = await setup();
  await db.exec(`INSERT INTO report_views (client_id, ip_hash, viewed_at) VALUES ('${C1}', 'x', now() - interval '45 minutes')`);
  assert.deepEqual((await call("/api/internal/wa/nudge/views")).nudges, [], "45 minutes ago is not 'just'");
  await db.exec(`UPDATE clients SET created_at = now() - interval '5 minutes' WHERE id = '${C2}';
                 INSERT INTO report_views (client_id, ip_hash, viewed_at) VALUES ('${C2}', 'y', now())`);
  assert.deepEqual((await call("/api/internal/wa/nudge/views")).nudges, [], "the advisor checking a report just made");
  await db.exec(`UPDATE clients SET created_at = now() - interval '30 days';
                 DELETE FROM wa_message WHERE direction = 'in';
                 INSERT INTO wa_message (agent_id, direction, created_at) VALUES ('${A}', 'in', now() - interval '20 days')`);
  assert.deepEqual((await call("/api/internal/wa/nudge/views")).nudges, [], "has not written for 20 days");
  // MORNING OFF stops nudges too
  await db.exec(`INSERT INTO wa_message (agent_id, direction, created_at) VALUES ('${A}', 'in', now());
                 INSERT INTO wa_message (agent_id, direction, intent) VALUES ('${A}', 'out', 'morning_off')`);
  assert.deepEqual((await call("/api/internal/wa/nudge/views")).nudges, [], "MORNING OFF");
});

test("brief extras: India dates, renewed policies left out, last week Monday to Sunday", async () => {
  const { db, call } = await setup();
  let r = await call("/api/internal/wa/brief-extras", { agentId: A });
  assert.deepEqual(r.renewals.map((x: any) => [x.name, x.daysLeft, x.kind]), [["Sunita Rao", 3, "client"], ["Ramesh Shah", 16, "client"]]);
  await db.exec(`INSERT INTO policy_renewals SELECT agent_id, id, expiry_date, 'renewed' FROM clients WHERE id = '${C2}'`);
  r = await call("/api/internal/wa/brief-extras", { agentId: A });
  assert.deepEqual(r.renewals.map((x: any) => x.name), ["Ramesh Shah"], "marked renewed on Home");
  // last week: a policy added 7 days before this Monday 00:00 IST + 1 hour, one this week
  await db.exec(`
    INSERT INTO clients (id, agent_id, policyholder_name, created_at) VALUES
      (gen_random_uuid(), '${A}', 'Last Week', (date_trunc('week', now() AT TIME ZONE 'Asia/Kolkata') - interval '7 days' + interval '1 hour') AT TIME ZONE 'Asia/Kolkata'),
      (gen_random_uuid(), '${A}', 'This Week', (date_trunc('week', now() AT TIME ZONE 'Asia/Kolkata') + interval '1 hour') AT TIME ZONE 'Asia/Kolkata')`);
  r = await call("/api/internal/wa/brief-extras", { agentId: A });
  assert.equal(r.lastWeek.checked, 1);
  assert.equal(r.lastBriefAt, null);
  assert.ok(r.lastInboundAt);
});
