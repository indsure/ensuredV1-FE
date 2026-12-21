// Brokers and Earnings over HTTP: the server's real routes (sign-in check, pilot switch, paid plan,
// "have the migrations run") on a Postgres in memory (memory-db.mjs). The rules behind the routes are
// checked in check-earnings-store.mts; here it is what a browser gets back, before and after
// migration 053, and two taps at the same moment.
// Made-up names only. No Docker, no network outside this laptop, nothing kept.
//
//   PGLITE_FROM=<package.json next to @electric-sql/pglite> npx tsx scripts/dev-db/check-earnings.mts
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { asPg, openMemoryDb, ROOT } from "./memory-db.mjs";
import { allCommissions, totals } from "../../shared/commission";

// An address nobody answers on: nothing here can reach a real database, whatever .env says.
process.env.DATABASE_URL = "postgres://127.0.0.1:9/none";
process.env.COMMISSION_PILOT_AGENT_IDS = "*";
process.env.EARNINGS_PILOT_AGENT_IDS = "*";

const server = async (m: Promise<any>) => { const x = await m; return x.default ?? x; };
const { pool } = await server(import("../../backend/server/lib/db"));
const { registerBrokerRoutes } = await server(import("../../backend/server/services/brokerRoutes"));
const { registerCommissionRoutes } = await server(import("../../backend/server/services/commissionRoutes"));

const raw = await openMemoryDb({ before: "20261221000000" });
const db: any = asPg(raw);

// One connection, handed out in turn: a request that is inside a transaction makes the others wait.
let tail: Promise<void> = Promise.resolve();
const take = async () => {
  const before = tail;
  let release = () => {};
  tail = new Promise<void>((r) => { release = r; });
  await before;
  return release;
};
pool.connect = async () => { const release = await take(); return { query: db.query, release }; };
pool.query = async (sql: string, params?: any[]) => { const release = await take(); try { return await db.query(sql, params); } finally { release(); } };

const express = createRequire(path.join(ROOT, "backend/package.json"))("express");
const app = express();
app.use(express.json());
const seen: string[] = [];
const deps = {
  /** Stands in for the Supabase sign-in: the token is the advisor's id. */
  verifyJwt: async (req: any, res: any) => {
    const id = /^Bearer (.+)$/.exec(req.headers.authorization ?? "")?.[1];
    if (!id) { res.status(401).json({ error: "UNAUTHORIZED" }); return null; }
    return id;
  },
  recordAccess: (_req: any, _agent: string, client: string | null, action: string) => { seen.push(`${action}:${client ? "policy" : "-"}`); },
};
registerBrokerRoutes(app, deps);
registerCommissionRoutes(app, deps);
const http = app.listen(0, "127.0.0.1");
await new Promise((r) => http.once("listening", r));
const BASE = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;

const A = "aaaaaaaa-0000-4000-8000-00000000000a", Z = "bbbbbbbb-0000-4000-8000-00000000000b", FREE = "cccccccc-0000-4000-8000-00000000000c";
await raw.exec([[A, "pro"], [Z, "pro"], [FREE, "free"]].map(([id, plan]) =>
  `INSERT INTO auth.users (id, email) VALUES ('${id}', '${id.slice(0, 1)}@example.test');
   INSERT INTO agents (id, name, email) VALUES ('${id}', 'Test', '${id.slice(0, 1)}@example.test') ON CONFLICT (id) DO NOTHING;
   UPDATE agents SET plan = '${plan}', free_full_access = false WHERE id = '${id}';`).join("\n"));

const call = async (method: string, url: string, body?: unknown, who: string | null = A) => {
  const r = await fetch(BASE + url, {
    method, headers: { "Content-Type": "application/json", ...(who ? { Authorization: `Bearer ${who}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(10_000),
  });
  return { status: r.status, body: await r.json().catch(() => null) as any };
};
let passed = 0, failed = 0;
const ok = (what: string, cond: unknown, info: unknown = "") => {
  if (cond) passed++;
  else { failed++; console.log("  FAIL", what, typeof info === "string" ? info : JSON.stringify(info)); }
};
const is = (what: string, r: { status: number; body: any }, status: number, error?: string) =>
  ok(what, r.status === status && (error === undefined || r.body?.error === error), r);

/* ── New server, migration 053 not run yet: the screens hide, nothing breaks ── */
let r = await call("GET", "/api/agent/features");
ok("before 053: both features say off", r.status === 200 && r.body.brokers === false && r.body.earnings === false, r);
is("before 053: Earnings answers not available, not an error", await call("GET", "/api/agent/earnings/data"), 404, "NOT_AVAILABLE");
is("before 053: the broker list too", await call("GET", "/api/agent/brokers"), 404, "NOT_AVAILABLE");
await raw.exec(readFileSync(path.join(ROOT, "migrations/053_earnings_redesign.sql"), "utf8"));
await raw.exec("RESET ALL; SET search_path = public, extensions;");
const clock = Date.now;
Date.now = () => clock() + 61_000; // the answer is remembered for a minute
r = await call("GET", "/api/agent/features");
ok("after 053: both on by themselves, no restart", r.body.brokers === true && r.body.earnings === true, r);

/* ── Who may ask ── */
is("not signed in", await call("GET", "/api/agent/earnings/data", undefined, null), 401);
is("signed in, but not an advisor", await call("GET", "/api/agent/earnings/data", undefined, randomUUID()), 403, "WRONG_ACCOUNT_TYPE");
is("the Free plan", await call("GET", "/api/agent/earnings/data", undefined, FREE), 403, "NEEDS_UPGRADE");
r = await call("GET", "/api/agent/features", undefined, FREE);
ok("the Free plan is not shown the screens", r.body.brokers === false && r.body.earnings === false, r);
process.env.EARNINGS_PILOT_AGENT_IDS = Z;
is("not in the pilot list", await call("GET", "/api/agent/earnings/data"), 404, "NOT_AVAILABLE");
is("broker tagging still works then", await call("GET", "/api/agent/brokers"), 200);
process.env.EARNINGS_PILOT_AGENT_IDS = "*";

/* ── Brokers and partners ── */
r = await call("POST", "/api/agent/brokers", { name: "Shubh Insurance Brokers", contact_name: "Ritu", contact_phone: "90000 20001" });
is("add a broker of my own", r, 200);
const broker = r.body.id;
is("edit its contact", await call("PATCH", `/api/agent/brokers/${broker}`, { contact_name: "Ritu Shah" }), 200);
is("another advisor cannot", await call("PATCH", `/api/agent/brokers/${broker}`, { contact_name: "X" }, Z), 404);
r = await call("GET", "/api/agent/brokers");
ok("the list has it, with the contact", r.body.brokers.some((b: any) => b.id === broker && b.own)
  && r.body.kept.some((k: any) => k.broker_id === broker && k.contact_name === "Ritu Shah"), r.body);
r = await call("POST", "/api/agent/partners", { name: "Pooja Rao", kind: "posp", usual_share: "40" });
is("add a partner", r, 200);
const pooja = r.body.id;
is("a partner needs a name", await call("POST", "/api/agent/partners", { name: "", kind: "posp" }), 400, "NAME_REQUIRED");
is("late days", await call("PUT", "/api/agent/earnings/days", { days: 45 }), 200);
ok("late days are kept", (await call("GET", "/api/agent/earnings/data")).body.settings.expected_days === 45);
is("0 days refused", await call("PUT", "/api/agent/earnings/days", { days: 0 }), 400);

/* ── A policy's card ── */
const policy = async (name: string, agent = A) => (await db.query(
  `INSERT INTO clients (agent_id, status, filename, file_size, policyholder_name, insurance_type, extracted_data)
   VALUES ($1, 'done', 'x', 0, $2, 'motor', $3) RETURNING id`,
  [agent, name, JSON.stringify({ premium: 20000, policy_start_date: "2026-12-01" })])).rows[0].id as string;
const p1 = await policy("Meena Shah"), p2 = await policy("Suresh Pillai"), p3 = await policy("Geeta Bhatt"), theirs = await policy("Not mine", Z);
const today = (await call("GET", "/api/agent/earnings/data")).body.today as string;
const get = async (id: string) => (await call("GET", `/api/agent/policies/${id}/commission`)).body;
const saveBody = async (id: string, change: any) => {
  const d = await get(id);
  return { save_key: randomUUID(), version: d.records?.[0]?.version ?? 0, seen_broker: d.broker, ...change };
};
const via = { sold_via: "broker", broker_id: broker };
const first = await saveBody(p1, { broker: via, commission: { pct: "15" }, share: { partner_id: pooja, way: "i_give", pct: "40" } });
is("one Save: broker, commission and partner", await call("POST", `/api/agent/policies/${p1}/commission-card`, first), 200);
let pc = allCommissions(await get(p1))[0];
ok("15% of 20,000, 40% of it to the partner", pc.total === 300_000 && pc.myShare === 180_000 && pc.owe === 120_000, pc);
r = await call("POST", `/api/agent/policies/${p1}/commission-card`, first);
ok("the same Save again, after a lost reply", r.status === 200 && r.body.repeated === true, r);
is("a card that was open since before is refused", await call("POST", `/api/agent/policies/${p1}/commission-card`, { ...first, save_key: randomUUID(), commission: { pct: "10" } }), 409, "STALE");
is("another advisor's policy: read", await call("GET", `/api/agent/policies/${theirs}/commission`), 404);
is("another advisor's policy: save", await call("POST", `/api/agent/policies/${theirs}/commission-card`, first), 404);
is("not a policy id at all", await call("GET", "/api/agent/policies/abc/commission"), 404);
r = await call("GET", `/api/agent/policies/${p1}/history`);
ok("the broker's own history has only broker rows", r.status === 200 && r.body.rows.length === 1 && r.body.rows[0].new.sold_via === "broker", r.body);

/* ── Money ── */
const pay = { line: "source", amount_paise: 100_000, paid_on: today, mode: "bank" };
const key = randomUUID();
const [x, y] = await Promise.all([1, 2].map(() => call("POST", `/api/agent/policies/${p1}/payments`, { ...pay, idem: key })));
ok("a double tap on a payment: both fine, one saved", x.status === 200 && y.status === 200 && x.body.id === y.body.id
  && (await get(p1)).payments.length === 1, [x, y]);
is("a date in the future", await call("POST", `/api/agent/policies/${p1}/payments`, { ...pay, paid_on: "2099-01-01" }), 400, "FUTURE_DATE");
r = await call("POST", `/api/agent/policies/${p1}/payments`, { ...pay, amount_paise: 900_000 });
ok("more than agreed asks first", r.status === 400 && r.body.confirm === true, r);
is("change a payment", await call("PATCH", `/api/agent/commission-payments/${x.body.id}`, { ...pay, amount_paise: 120_000 }), 200);
is("another advisor cannot remove it", await call("DELETE", `/api/agent/commission-payments/${x.body.id}`, undefined, Z), 404);
is("a commission with money on it stays", await call("DELETE", `/api/agent/policies/${p1}/commission`), 400, "HAS_MONEY");
is("remove the payment", await call("DELETE", `/api/agent/commission-payments/${x.body.id}`), 200);

for (const id of [p2, p3]) await call("POST", `/api/agent/policies/${id}/commission-card`, await saveBody(id, { broker: via, commission: { pct: "10" } }));
const many = { items: [p1, p2, p3].map((client_id) => ({ client_id, line: "source" })), paid_on: today, mode: "bank", bulk_id: randomUUID() };
const [m, n] = await Promise.all([1, 2].map(() => call("POST", "/api/agent/earnings/receive-bulk", many)));
ok("a double tap on Mark many: both fine, saved once, both with the total", m.status === 200 && n.status === 200
  && [m, n].filter((z) => z.body.repeated).length === 1 && [m, n].every((z) => z.body.recorded === 3 && z.body.total_paise === 700_000), [m.body, n.body]);
let sum = totals(allCommissions((await call("GET", "/api/agent/earnings/data")).body));
ok("then nothing is left to get", sum.toGet === 0, sum);
is("another advisor's Undo finds nothing of mine", await call("POST", `/api/agent/earnings/receive-bulk/${many.bulk_id}/undo`, {}, Z), 404);
ok("and my money is still there", (await get(p2)).payments.length === 1);
const [u, v] = await Promise.all([1, 2].map(() => call("POST", `/api/agent/earnings/receive-bulk/${many.bulk_id}/undo`, {})));
ok("a double tap on Undo removes the three once", u.body.removed + v.body.removed === 3 || [u, v].some((z) => z.body.removed === 3), [u, v]);
sum = totals(allCommissions((await call("GET", "/api/agent/earnings/data")).body));
ok("and it is all to get again", sum.toGet === 700_000, sum);

/* ── Taking things off again ── */
is("a partner on a policy cannot be deleted", await call("DELETE", `/api/agent/partners/${pooja}`), 409, "PARTNER_IN_USE");
is("remove the commission", await call("DELETE", `/api/agent/policies/${p1}/commission`), 200);
is("then the partner can go", await call("DELETE", `/api/agent/partners/${pooja}`), 200);
is("deleting again finds nothing", await call("DELETE", `/api/agent/partners/${pooja}`), 404);
is("archive and bring back a broker", await call("PATCH", `/api/agent/brokers/${broker}`, { archived: true }), 200);
r = await call("DELETE", `/api/agent/brokers/${broker}`);
ok("a broker on a policy cannot be deleted", r.status === 409 || r.status === 400, r);

/* ── A page still open from before the redesign ── */
is("its Save on My rates is told to reload", await call("PUT", "/api/agent/earnings/rates", { rates: [] }), 409, "PAGE_CHANGED");
is("its Save on a policy too", await call("PUT", `/api/agent/policies/${p2}/commission`, { basis: "rate", shares: [] }), 409, "PAGE_CHANGED");

ok("saves are written to the access log, with the policy", seen.includes("commission_save:policy") && seen.includes("commission_receive_bulk:-"), [...new Set(seen)]);

Date.now = clock;
http.close();
await raw.close();
console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
