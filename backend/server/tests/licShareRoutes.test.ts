/**
 * The client's shared LIC page over HTTP (migration 055), on a real Postgres engine in process.
 * NOT Supabase, NOT the shared database. Invented numbers and names only.
 *
 * Run: npx tsx --test backend/server/tests/licShareRoutes.test.ts
 */
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import express from "express";
import { PGlite } from "@electric-sql/pglite";

import { pool } from "../lib/db"; // its query and connect are replaced below: it never connects
import { registerLicBondRoutes } from "../licBondRoutes";
import { registerLicRoutes } from "../licRoutes";
import { autoInput, autoStart, autoValues, type AutoSource } from "../../../shared/licAutoStart";
import { licSheet } from "../../../shared/licIllustration";

const here = path.dirname(fileURLToPath(import.meta.url));
const sql = (f: string) => fs.readFileSync(path.join(here, "../../../migrations", f), "utf8");
const A = "00000000-0000-4000-8000-00000000000a";
const B = "00000000-0000-4000-8000-00000000000b";
const CUST = "10000000-0000-4000-8000-00000000000a";

let pg: PGlite;
const servers: { close(): void }[] = [];

/** A fresh server: its own "has 054 been run?" answer, like a restart. */
async function serve() {
  const app = express();
  app.use(express.json());
  const jwt = async (req: any) => String(req.headers["x-agent"] ?? A);
  registerLicRoutes(app, jwt);
  registerLicBondRoutes(app, jwt);
  const s = app.listen(0);
  servers.push(s);
  await new Promise((r) => s.once("listening", r));
  const base = `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
  return async (method: string, url: string, body?: unknown, agent = A) => {
    const r = await fetch(base + url, {
      method, headers: { "Content-Type": "application/json", "x-agent": agent }, body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: r.status, body: (await r.json()) as any };
  };
}

const VALUES = {
  policyNo: "900000001", holderName: "S RAMESH KUMAR", planNo: 857, benefitKind: "pension", mode: "S", premium: 1000000,
  commencement: "2021-06-15", defermentYears: 0, payoutAmount: 10000, payoutEveryMonths: 12, payoutStart: "2022-06-15",
  payoutUntil: "life", deathKind: "exact", deathAmount: 1000000, dob: "1960-03-10", nomineeName: "MOHAN LAL",
  secondName: "SITA DEVI", secondShare: 50, annuityOption: "Option J",
};
const share = (id: string) => `/api/lic/bonds/${id}/share`;
const page = (link: string) => `/api/shared/lic/${link}`;

async function save(call: Awaited<ReturnType<typeof serve>>, values: Record<string, unknown> = {}, replace = false) {
  const id = (await call("POST", "/api/lic/bonds", {})).body.bond.id as string;
  const p = await call("PATCH", `/api/lic/bonds/${id}`, { values: { ...VALUES, ...values } });
  assert.equal(p.status, 200, JSON.stringify(p.body));
  const s = await call("POST", `/api/lic/bonds/${id}/save`, { replace });
  assert.equal(s.status, 200, JSON.stringify(s.body));
  return id;
}

before(async () => {
  pg = new PGlite();
  await pg.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated;
    CREATE TABLE agents (id uuid PRIMARY KEY, name text, full_name text, plan text, free_full_access boolean);
    CREATE TABLE agent_pages (agent_id uuid, display_name text);
    CREATE TABLE customers (id uuid PRIMARY KEY, agent_id uuid NOT NULL REFERENCES agents(id));
    INSERT INTO agents VALUES ('${A}', 'Rajesh Kumar', NULL, 'pro', false), ('${B}', 'Other', NULL, 'free', false);
    INSERT INTO customers VALUES ('${CUST}', '${A}');
  `);
  for (const f of ["043_lic_sheets.sql", "045_lic_policy_customers.sql", "047_lic_policy_bonds.sql", "052_lic_bond_imports.sql", "054_lic_benefits.sql"]) await pg.exec(sql(f));
  const query = async (text: string, params?: unknown[]) => {
    const r = await pg.query(text, params as any[]);
    return { rows: r.rows, rowCount: r.affectedRows || r.rows.length };
  };
  (pool as any).query = query;
  (pool as any).connect = async () => ({ query, release() {} });
});
after(async () => { for (const s of servers) s.close(); await pg.close(); });

test("before 055: the page works, sharing says not switched on, and editing still works", async () => {
  const call = await serve();
  const id = await save(call);
  assert.deepEqual((await call("GET", share(id))).body, { link: null, ready: false });
  assert.equal((await call("POST", share(id), { name: "Ramesh" })).body.error, "LIC_SHARE_NOT_READY");
  assert.equal((await call("GET", page(CUST))).status, 404);
  assert.equal((await call("PATCH", `/api/lic/bonds/${id}`, { values: { policyNo: "900000009" } })).status, 200);
  assert.equal((await call("DELETE", `/api/lic/bonds/${id}`)).status, 200);
});

test("055 applies twice, its check passes, and the Supabase copy is the same", async () => {
  await pg.exec(sql("055_lic_share_links.sql"));
  await pg.exec(sql("055_lic_share_links.sql"));
  const c = await pg.query<{ ok: boolean }>(sql("055_lic_share_links_check.sql"));
  assert.deepEqual(c.rows.map((r) => r.ok), [true, true]);
  const strip = (s: string) => s.replace(/\r\n/g, "\n").split("\n").filter((l) => !l.startsWith("--") && l !== "BEGIN;" && l !== "COMMIT;").join("\n").trim();
  const copy = fs.readFileSync(path.join(here, "../../../supabase/migrations/20261222000000_lic_share_links.sql"), "utf8");
  assert.equal(strip(copy), strip(sql("055_lic_share_links.sql")));
});

describe("sharing", () => {
  test("the client's page has the figures and nothing private", async () => {
    const call = await serve();
    const id = await save(call);
    const made = await call("POST", share(id), { name: " Ramesh ", livesTill: 90, lang: "hi" });
    assert.equal(made.status, 200, JSON.stringify(made.body));
    const r = await call("GET", page(made.body.link.id), undefined, "nobody");
    assert.equal(r.status, 200);
    assert.deepEqual(Object.keys(r.body).sort(), ["advisor", "lang", "sheet"]);
    assert.equal(r.body.advisor, "Rajesh Kumar");
    assert.equal(r.body.lang, "hi");
    assert.equal(r.body.sheet.name, "Ramesh");
    assert.equal(r.body.sheet.till.value, 90);
    assert.equal(r.body.sheet.paidIn, 1000000);
    const text = JSON.stringify(r.body);
    for (const bad of ["900000001", "1960", "03-10", "KUMAR\"", "S RAMESH", "MOHAN", "SITA", "Option J", "2021-06-15", id, A]) assert.ok(!text.includes(bad), bad);
    await call("DELETE", `/api/lic/bonds/${id}`);
    assert.equal((await call("GET", page(made.body.link.id))).status, 404, "removing the policy ends the link");
  });

  test("one link per policy: sharing again keeps the address; stopping kills it for good", async () => {
    const call = await serve();
    const id = await save(call);
    const one = (await call("POST", share(id), { name: "Ramesh" })).body.link;
    const two = (await call("POST", share(id), { name: "Ramesh ji", livesTill: 80 })).body.link;
    assert.equal(two.id, one.id);
    assert.equal((await call("GET", page(one.id))).body.sheet.name, "Ramesh ji");
    assert.equal((await call("GET", share(id))).body.link.livesTill, 80);
    assert.equal((await call("DELETE", share(id))).status, 200);
    assert.equal((await call("GET", page(one.id))).status, 404);
    const three = (await call("POST", share(id), { name: "Ramesh" })).body.link;
    assert.notEqual(three.id, one.id);
    assert.equal((await call("GET", page(one.id))).status, 404);
  });

  test("an expired link is gone, and sharing again makes a new address", async () => {
    const call = await serve();
    const id = (await pg.query<{ id: string }>(`SELECT id FROM lic_policy_bonds WHERE policy_no = '900000001'`)).rows[0].id;
    const old = (await call("GET", share(id))).body.link.id;
    await pg.query(`UPDATE lic_share_links SET expires_at = now() - interval '1 minute'`);
    assert.equal((await call("GET", page(old))).status, 404);
    assert.equal((await call("GET", share(id))).body.link, null);
    const again = (await call("POST", share(id), { name: "Ramesh" })).body.link.id;
    assert.notEqual(again, old);
    assert.equal((await call("GET", page(old))).status, 404);
  });

  test("edits show by themselves; a new policy number or a replaced entry ends the link", async () => {
    const call = await serve();
    const id = (await pg.query<{ id: string }>(`SELECT id FROM lic_policy_bonds WHERE policy_no = '900000001'`)).rows[0].id;
    const link = (await call("GET", share(id))).body.link.id;
    await call("PATCH", `/api/lic/bonds/${id}`, { values: { payoutAmount: 12000, policyNo: "900000001" } });
    assert.equal((await call("GET", page(link))).body.sheet.pays.amount, 12000, "the same number typed again changes nothing");
    await call("PATCH", `/api/lic/bonds/${id}`, { values: { policyState: "surrendered", stateDate: "2026-01-01" } });
    assert.equal((await call("GET", page(link))).status, 404, "a surrendered policy is not shown");
    await call("PATCH", `/api/lic/bonds/${id}`, { values: { policyState: null } });
    assert.equal((await call("GET", page(link))).status, 200);
    await call("PATCH", `/api/lic/bonds/${id}`, { values: { policyNo: "900000002" } });
    assert.equal((await call("GET", page(link))).status, 404);
    const next = (await call("POST", share(id), { name: "Ramesh" })).body.link.id;
    await save(call, { policyNo: "900000002" }, true);
    assert.equal((await call("GET", page(next))).status, 404, "replaced");
  });

  test("another agent, the free plan, bad input and policies with no page are refused", async () => {
    const call = await serve();
    const id = (await pg.query<{ id: string }>(`SELECT id FROM lic_policy_bonds WHERE policy_no = '900000002'`)).rows[0].id;
    const link = (await call("POST", share(id), { name: "Ramesh" })).body.link.id;
    await pg.query(`UPDATE agents SET plan = 'pro' WHERE id = $1`, [B]);
    assert.equal((await call("POST", share(id), { name: "X" }, B)).status, 404);
    assert.equal((await call("GET", share(id), undefined, B)).body.link, null);
    await call("DELETE", share(id), undefined, B);
    assert.equal((await call("GET", page(link))).status, 200, "another agent cannot stop it");
    for (const name of ["", "x".repeat(41), "Ramesh 900000002", 5]) assert.equal((await call("POST", share(id), { name })).body.error, "BAD_NAME");
    assert.equal((await call("POST", share(id), { name: "R", livesTill: "abc" })).status, 400);
    assert.equal((await call("GET", page("nope"))).status, 404);
    await pg.query(`UPDATE agents SET plan = 'free' WHERE id = $1`, [A]);
    assert.equal((await call("POST", share(id), { name: "Ramesh" })).body.error, "NEEDS_UPGRADE");
    await pg.query(`UPDATE agents SET plan = 'pro' WHERE id = $1`, [A]);
    await call("PATCH", `/api/lic/bonds/${id}`, { values: { benefitKind: "cover_only" } });
    assert.equal((await call("POST", share(id), { name: "Ramesh" })).body.reason, "kind");
  });
});

test("a Jeevan Tarang page opened from LIC's sheet: saved as the page saves it, the client sees the same figures", async () => {
  const call = await serve();
  const start = (bond: AutoSource["bond"]) => autoStart({
    policy: { holderName: "ASHA RAO", doc: "2013-09-09", planNo: 178, licTerm: 57, mode: "Y", instPrem: 202028, flag: null, status: "due", dueDate: "2026-09-09", chosenTerm: null },
    payments: [], bond,
  })!;
  const typed = { sumAssured: 3000000, payingTerm: 15, entryAge: null, bonus: 500000 };
  const id = (await call("POST", "/api/lic/bonds", { policyNo: "900000178" })).body.bond.id as string;
  assert.equal((await call("PATCH", `/api/lic/bonds/${id}`, { values: autoValues(start(null), typed) })).status, 200);
  assert.equal((await call("POST", `/api/lic/bonds/${id}/save`, {})).status, 200);
  const made = await call("POST", share(id), { name: "Asha", livesTill: 90, lang: "en" });
  assert.equal(made.status, 200, JSON.stringify(made.body));
  const seen = (await call("GET", page(made.body.link.id))).body.sheet;
  const mine = licSheet(autoInput(start(null), typed), seen.asOf, { name: "Asha", till: 90 }).sheet;
  assert.deepEqual(seen, JSON.parse(JSON.stringify(mine)));
  // A later change of the sum assured moves the income with it: no old income was saved.
  const bond = (await call("GET", "/api/lic/policies/900000178")).body.bond;
  assert.equal(bond.payoutAmount, null);
  assert.deepEqual(start(bond).typed, typed);
  assert.equal((await call("DELETE", `/api/lic/bonds/${id}`)).status, 200);
});

test("055 undone under a running server: the link is gone and the policy is not", async () => {
  const call = await serve();
  await pg.exec(sql("055_lic_share_links_down.sql"));
  assert.equal((await call("GET", page(CUST))).status, 404);
  assert.equal((await call("GET", "/api/lic/saved-policies")).body.policies.length, 1);
});
