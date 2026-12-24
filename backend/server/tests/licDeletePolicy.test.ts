/**
 * Deleting one LIC policy over HTTP, on a real Postgres engine in process.
 * NOT Supabase, NOT the shared database. Invented numbers and names only.
 * Plan: docs/plans/2026-12-24-lic-delete-policy.md
 *
 * Run: npx tsx --test backend/server/tests/licDeletePolicy.test.ts
 */
import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import express from "express";
import { PGlite } from "@electric-sql/pglite";

import { pool } from "../lib/db"; // its query and connect are replaced below: it never connects
import { registerLicBondRoutes } from "../licBondRoutes";
import { registerLicRoutes } from "../licRoutes";

const here = path.dirname(fileURLToPath(import.meta.url));
const sql = (f: string) => fs.readFileSync(path.join(here, "../../../migrations", f), "utf8");
const A = "00000000-0000-4000-8000-00000000000a";
const B = "00000000-0000-4000-8000-00000000000b";
const CUST = "10000000-0000-4000-8000-00000000000a";
const GONE = "900000001";
const STAYS = "900000002";
const OTHER = "900000003";

let pg: PGlite;
let server: { close(): void };
let base = "";
/** Set to make the next matching statement fail, as a lost connection would. */
let failOn: RegExp | null = null;

async function call(method: string, url: string, body?: unknown, agent = A) {
  const r = await fetch(base + url, {
    method, headers: { "Content-Type": "application/json", "x-agent": agent }, body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: r.status, body: (await r.json()) as any };
}
const del = (no: string, agent = A) => call("DELETE", `/api/lic/policies/${no}`, undefined, agent);
const count = async (table: string, where: string) =>
  Number((await pg.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${table} WHERE ${where}`)).rows[0].n);

async function sheet(id: number, kind: "due" | "commission", period: string, policies: string[], agent = A) {
  await pg.query(
    `INSERT INTO lic_uploads (id, agent_id, kind, period, batch, file_sha256, row_count) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [id, agent, kind, period, kind === "commission" ? 1 : null, `sha-${id}`, policies.length],
  );
  for (const [i, no] of policies.entries()) {
    if (kind === "due") {
      await pg.query(
        `INSERT INTO lic_due_rows (upload_id, agent_id, sno, policy_no, holder_name, doc, plan_no, lic_term, mode, fup, inst_prem, due_count, total_prem, est_comm)
         VALUES ($1, $2, $3, $4, $5, '2019-06-10', 936, 25, 'M', $6, 1000, 1, 1000, 50)`,
        [id, agent, i + 1, no, `HOLDER ${no}`, period],
      );
    } else {
      await pg.query(
        `INSERT INTO lic_paid_rows (upload_id, agent_id, sno, holder_name, policy_no, plan_no, term, due_date, risk_date, adj_date, premium, commission)
         VALUES ($1, $2, $3, $4, $5, 936, 25, ($6 || '-10')::date, '2019-06-10', ($6 || '-12')::date, 1000, 50)`,
        [id, agent, i + 1, `HOLDER ${no}`, no, period],
      );
    }
  }
}

/** Type one policy and save it; `keepDraft` leaves it unsaved. */
async function typed(policyNo: string, keepDraft = false) {
  const id = (await call("POST", "/api/lic/bonds", {})).body.bond.id as string;
  const p = await call("PATCH", `/api/lic/bonds/${id}`, { values: {
    policyNo, holderName: "S RAMESH KUMAR", planNo: 857, benefitKind: "pension", mode: "S", premium: 1000000,
    commencement: "2021-06-15", defermentYears: 0, payoutAmount: 10000, payoutEveryMonths: 12, payoutStart: "2022-06-15",
    payoutUntil: "life", deathKind: "exact", deathAmount: 1000000,
  } });
  assert.equal(p.status, 200, JSON.stringify(p.body));
  if (!keepDraft) assert.equal((await call("POST", `/api/lic/bonds/${id}/save`, {})).status, 200);
  return id;
}

before(async () => {
  pg = new PGlite();
  await pg.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated;
    CREATE TABLE agents (id uuid PRIMARY KEY, name text, full_name text, plan text, free_full_access boolean);
    CREATE TABLE agent_pages (agent_id uuid, display_name text);
    CREATE TABLE customers (id uuid PRIMARY KEY, agent_id uuid NOT NULL REFERENCES agents(id));
    INSERT INTO agents VALUES ('${A}', 'Rajesh Kumar', NULL, 'pro', false), ('${B}', 'Other', NULL, 'pro', false);
    INSERT INTO customers VALUES ('${CUST}', '${A}');
  `);
  for (const f of ["043_lic_sheets.sql", "045_lic_policy_customers.sql", "047_lic_policy_bonds.sql", "052_lic_bond_imports.sql", "054_lic_benefits.sql", "055_lic_share_links.sql"]) await pg.exec(sql(f));
  const query = async (text: string, params?: unknown[]) => {
    const r = await pg.query(text, params as any[]);
    return { rows: r.rows, rowCount: r.affectedRows || r.rows.length };
  };
  // One engine stands in for the whole pool, so a delete sent outside the transaction's own client
  // would look atomic here and not be. Refuse it instead.
  (pool as any).query = async (text: string, params?: unknown[]) => {
    assert.ok(!/^\s*(BEGIN|COMMIT|DELETE FROM lic_(due_rows|paid_rows|policy_customers))/.test(text), `outside the transaction: ${text}`);
    return query(text, params);
  };
  (pool as any).connect = async () => ({
    release() {},
    query: async (text: string, params?: unknown[]) => {
      if (failOn?.test(text)) { failOn = null; throw new Error("connection lost"); }
      return query(text, params);
    },
  });
  const app = express();
  app.use(express.json());
  const jwt = async (req: any) => String(req.headers["x-agent"] ?? A);
  registerLicRoutes(app, jwt);
  registerLicBondRoutes(app, jwt);
  const s = app.listen(0);
  server = s;
  await new Promise((r) => s.once("listening", r));
  base = `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
});
after(async () => { server.close(); await pg.close(); });

beforeEach(async () => {
  failOn = null;
  await pg.exec(`DELETE FROM lic_uploads; DELETE FROM lic_policy_bonds; DELETE FROM lic_policy_customers;`);
  await sheet(1, "due", "2026-11", [GONE, STAYS, OTHER]);
  await sheet(2, "due", "2026-12", [GONE, STAYS]);
  await sheet(3, "commission", "2026-11", [GONE, STAYS]);
  await sheet(4, "due", "2026-12", [GONE], B);
});

test("goes from every sheet and list; its neighbours, the customer and the sheets stay", async () => {
  const id = await typed(GONE);
  const link = (await call("POST", `/api/lic/bonds/${id}/share`, { name: "Ramesh" })).body.link.id as string;
  assert.equal((await call("GET", `/api/shared/lic/${link}`)).status, 200);
  assert.equal((await call("PUT", `/api/lic/policies/${GONE}/customer`, { customerId: CUST })).status, 200);
  assert.equal((await call("PUT", `/api/lic/policies/${STAYS}/customer`, { customerId: CUST })).status, 200);

  const r = await del(GONE);
  assert.equal(r.status, 200, JSON.stringify(r.body));

  const ov = (await call("GET", "/api/lic/overview")).body;
  assert.deepEqual(ov.rows.map((x: any) => x.policyNo), [STAYS]);
  assert.deepEqual(ov.older.map((x: any) => x.policyNo), [OTHER]);
  assert.equal(ov.totals.due.count, 1);
  assert.equal(ov.dueList.period, "2026-12");
  // Upload history: what the PDF held, and how much of it was deleted since.
  assert.deepEqual(Object.fromEntries(ov.uploads.map((u: any) => [u.id, [u.rowCount, u.deletedRows]])), { 1: [3, 1], 2: [2, 1], 3: [2, 1] });
  assert.equal((await call("GET", `/api/lic/policies/${GONE}`)).status, 404);
  assert.equal((await call("GET", `/api/lic/policies/${STAYS}`)).body.payments.length, 1);
  const index = (await call("GET", "/api/lic/policy-index?saved=1")).body.policies.map((x: any) => x.policyNo).sort();
  assert.deepEqual(index, [STAYS, OTHER]);
  assert.deepEqual((await call("GET", "/api/lic/saved-policies")).body.policies, []);
  assert.equal((await call("GET", `/api/shared/lic/${link}`)).status, 404, "the client's page ends");
  assert.equal(await count("lic_policy_customers", `policy_no = '${GONE}'`), 0);
  assert.equal(await count("lic_policy_customers", `policy_no = '${STAYS}'`), 1);
  assert.equal(await count("customers", "true"), 1);
});

test("another advisor's policy with the same number is not touched, and theirs answers 404", async () => {
  assert.equal((await del(GONE)).status, 200);
  assert.equal(await count("lic_due_rows", `agent_id = '${B}'`), 1);
  assert.equal((await call("GET", "/api/lic/overview", undefined, B)).body.uploads[0].deletedRows, 0);
  assert.equal((await del(STAYS, B)).status, 404);
  assert.equal(await count("lic_due_rows", `agent_id = '${A}' AND policy_no = '${STAYS}'`), 2);
});

test("a policy known only from typed details, and one that is only a draft", async () => {
  await typed("900000007");
  assert.equal((await del("900000007")).status, 200);
  assert.equal(await count("lic_policy_bonds", "true"), 0);
  await typed(GONE, true);
  assert.equal((await del(GONE)).status, 200);
  assert.equal(await count("lic_policy_bonds", "true"), 0, "the unfinished entry does not bring it back");
});

test("the only policy on the newest list: that list stays the newest, with nobody on it", async () => {
  await del(STAYS);
  await del(GONE);
  const ov = (await call("GET", "/api/lic/overview")).body;
  assert.equal(ov.dueList.period, "2026-12");
  assert.deepEqual(ov.rows, []);
  assert.deepEqual(ov.older.map((x: any) => x.policyNo), [OTHER]);
});

test("bad number 400, unknown and second delete 404", async () => {
  assert.equal((await del("abc")).status, 400);
  assert.equal((await del("999999999")).status, 404);
  assert.equal((await del(GONE)).status, 200);
  const again = await del(GONE);
  assert.equal(again.status, 404);
  assert.equal(again.body.error, "LIC_POLICY_NOT_FOUND", "the portal reads this code as already gone");
});

test("sending the same PDF again says why the deleted policy is not back", async () => {
  const pdf = Buffer.from("%PDF-1.4 invented");
  await pg.query(`UPDATE lic_uploads SET file_sha256 = $1 WHERE id = 2`, [crypto.createHash("sha256").update(pdf).digest("hex")]);
  const send = async () => {
    const form = new FormData();
    form.append("kind", "due");
    form.append("file", new Blob([pdf], { type: "application/pdf" }), "due.pdf");
    const r = await fetch(`${base}/api/lic/uploads`, { method: "POST", body: form, headers: { "x-agent": A } });
    return { status: r.status, body: (await r.json()) as any };
  };
  const before = await send();
  assert.equal(before.status, 409);
  assert.ok(!before.body.message.includes("deleted"));
  assert.equal((await del(GONE)).status, 200);
  const after = await send();
  assert.equal(after.status, 409);
  assert.match(after.body.message, /You deleted some of its policies/);
});

test("a failure halfway changes nothing", async () => {
  await typed(GONE);
  for (const at of [/DELETE FROM lic_paid_rows/, /DELETE FROM lic_policy_bonds/, /DELETE FROM lic_policy_customers/, /COMMIT/]) {
    failOn = at;
    const r = await del(GONE);
    assert.equal(r.status, 500, String(at));
    assert.equal(failOn, null, `${at} was reached`);
    assert.equal(await count("lic_due_rows", `agent_id = '${A}' AND policy_no = '${GONE}'`), 2, String(at));
    assert.equal(await count("lic_policy_bonds", `policy_no = '${GONE}'`), 1, String(at));
  }
});
