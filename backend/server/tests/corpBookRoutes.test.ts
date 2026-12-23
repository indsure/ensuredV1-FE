/** IndSure Commercial saves over HTTP on a real Postgres engine in process. NOT the shared database. Made-up names only. */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import express from "express";
import { PGlite } from "@electric-sql/pglite";

const MIG = path.join(path.dirname(fileURLToPath(import.meta.url)), "../../../migrations");
const pg = new PGlite();
const raw = async (s: string, p: any[] = []) => { const r = await pg.query<any>(s, p); return { rows: r.rows, rowCount: r.rows.length || r.affectedRows || 0 }; };
// One connection, so a transaction holds it until released.
let gate: Promise<void> = Promise.resolve();
const take = async () => { let free!: () => void; const prev = gate; gate = new Promise<void>((r) => (free = r)); await prev; return free; };
const pool = { query: async (s: string, p?: any[]) => { const f = await take(); try { return await raw(s, p); } finally { f(); } }, connect: async () => { const f = await take(); return { query: raw, release: f }; } };
let srv: any, base = "", owner = "", ops = "";
const call = async (method: string, url: string, body?: any, token = owner, headers: any = {}) => {
  const r = await fetch(`${base}/api/corp${url}`, { method, headers: { ...(body ? { "content-type": "application/json" } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
  return { s: r.status, b: (await r.json().catch(() => null)) as any, zipped: r.headers.get("content-encoding") };
};
const book = (n = 1) => ({ version: 2, premiumModel: 2, settings: {}, fx: [], customers: Array.from({ length: n }, (_, i) => ({ id: `C${i}`, code: `CUST-${i}`, name: `Client ${i}`, notes: "" })), policies: [], terms: [], documents: [], insurers: [], team: [], audit: [] });
const up = (list: string, ...rows: any[]) => ({ set: {}, drop: [], rows: { [list]: { up: rows, del: [] } } });

before(async () => {
  process.env.CORP_LOGIN_EMAIL = "legacy@example.test"; process.env.CORP_SESSION_SECRET = "test-secret-test-secret"; process.env.DATABASE_URL ||= "postgres://127.0.0.1:1/none";
  const auth = await import("../services/corpAuth"), { registerCorporateRoutes } = await import("../corporateRoutes");
  process.env.CORP_LOGIN_HASH = auth.hashSecret("legacy-password");
  for (const f of ["036_corporate_portal", "037_corporate_logins_feedback", "038_corporate_doc_text", "041_corporate_orgs", "042_corporate_roles_teams"]) await pg.exec(fs.readFileSync(path.join(MIG, `${f}.sql`), "utf8"));
  const app = express();
  registerCorporateRoutes(app, { pool, sendMail: async () => true } as any);
  srv = app.listen(0); await new Promise((r) => srv.once("listening", r)); base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  const org: any = await auth.createOrg(pool, "Alpha Broking", "own@example.test"), token = (l: string) => l.split("#join=")[1];
  owner = (await call("POST", "/join", { token: token(org.link), name: "Anil Owner", password: "alpha-password-1" }, "")).b.token;
  const inv = await call("POST", "/team/invite", { email: "op@example.test", role: "ops" });
  ops = (await call("POST", "/join", { token: token(inv.b.link), name: "Om Ops", designation: "Exec", departments: ["Fire"], pin: "915262" }, "")).b?.token || "";
});
after(() => { srv?.close(); });

test("a save can carry only what changed, and says when someone saved first", async () => {
  assert.deepEqual([(await call("GET", "/book")).b.patch, (await call("PUT", "/book", { baseVersion: 0, patch: up("customers", { id: "C1" }) })).s], [true, 400]);
  assert.equal((await call("PUT", "/book", { baseVersion: 0, db: book() })).b.version, 1);
  assert.equal((await call("PUT", "/book", { baseVersion: 1, patch: up("customers", { id: "C0", code: "CUST-0", name: "New name" }, { id: "C9", code: "CUST-9", name: "Added" }) })).b.version, 2);
  const now = (await call("GET", "/book")).b;
  assert.deepEqual(now.db.customers.map((c: any) => c.name), ["New name", "Added"]);
  const late = await call("PUT", "/book", { baseVersion: 1, patch: up("customers", { id: "C0", code: "CUST-0", name: "Late" }) });
  assert.deepEqual([late.s, late.b.version], [409, 2]);
  assert.equal((await call("PUT", "/book", { baseVersion: 2, patch: { set: { customers: "gone" }, drop: [], rows: {} } })).s, 400);
  assert.equal((await call("PUT", "/book", { baseVersion: 2, patch: { set: {}, drop: ["terms"], rows: {} } })).s, 400);
  assert.equal((await call("GET", "/book")).b.version, 2);
});
test("Operations may add a customer but not a rate, by either kind of save", async () => {
  assert.ok(ops, "Operations signs in");
  const cur = (await call("GET", "/book", undefined, ops)).b;
  const bad = await call("PUT", "/book", { baseVersion: cur.version, patch: { set: { fx: [{ month: "2026-12", cur: "USD", versions: [] }] }, drop: [], rows: {} } }, ops);
  assert.equal(bad.s, 403); assert.match(bad.b.message, /cannot change lists, rates or settings/);
  assert.equal((await call("PUT", "/book", { baseVersion: cur.version, db: { ...cur.db, settings: { balanceThresholdPct: 1 } } }, ops)).s, 403);
  assert.equal((await call("PUT", "/book", { baseVersion: cur.version, db: { ...cur.db, customers: [...cur.db.customers, { id: "C10", code: "CUST-10", name: "By ops" }] } }, ops)).s, 200);
});
test("a large book travels zipped and keeps fewer old copies, a small one keeps 60", async () => {
  let v = (await call("GET", "/book")).b.version;
  for (let i = 0; i < 70; i++) assert.equal((await call("PUT", "/book", { baseVersion: v++, patch: up("customers", { id: "C0", code: "CUST-0", name: `N${i}` }) })).s, 200);
  const count = async () => (await raw("SELECT count(*)::int AS n FROM corp_book_versions")).rows[0].n;
  assert.equal(await count(), 60);
  // Some of them were saved on earlier days: the last of each day stays.
  await raw("UPDATE corp_book_versions SET saved_at = now() - interval '3 days' WHERE version <= $1", [v - 40]);
  const kept = v - 40;
  assert.equal((await call("PUT", "/book", { baseVersion: v++, db: { ...book(12000), customers: book(12000).customers.map((c) => ({ ...c, notes: "x".repeat(200) })) } })).s, 200);
  assert.equal(await count(), 16);
  assert.ok((await raw("SELECT 1 FROM corp_book_versions WHERE version = $1", [kept])).rows.length, "the last save of three days ago is still there");
  const r = await call("GET", "/book"); assert.equal(r.zipped, "gzip"); assert.equal(r.b.db.customers.length, 12000);
  const list = (await call("GET", "/versions")).b; assert.ok(JSON.stringify(list).includes(String(kept)));
});
