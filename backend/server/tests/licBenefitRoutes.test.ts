/**
 * Migration 054 and the LIC routes over HTTP, on a real Postgres engine (PGlite, in process,
 * throwaway). NOT Supabase, NOT the shared database. Invented numbers and names only.
 *
 * What this proves: everything that works today keeps working when 054 has not been run and when it
 * is undone under a running server; the new boxes save and read back once it has been run; the value
 * rules never let a value through that the database then refuses; one agent never sees another's.
 *
 * Run: npx tsx --test backend/server/tests/licBenefitRoutes.test.ts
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
import { BENEFIT_EDITABLE } from "../services/lic/bondValues";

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
type Call = Awaited<ReturnType<typeof serve>>;

async function addPolicy(call: Call, policyNo: string, values: Record<string, unknown>) {
  const made = await call("POST", "/api/lic/bonds", {});
  assert.equal(made.status, 201);
  const id = made.body.bond.id as string;
  const patched = await call("PATCH", `/api/lic/bonds/${id}`, { values: { policyNo, holderName: "ASHA RAO", ...values } });
  assert.equal(patched.status, 200, JSON.stringify(patched.body));
  const saved = await call("POST", `/api/lic/bonds/${id}/save`, {});
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  return { id, made: made.body.bond, patched: patched.body.bond };
}

before(async () => {
  pg = new PGlite();
  await pg.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated;
    CREATE TABLE agents (id uuid PRIMARY KEY);
    CREATE TABLE customers (id uuid PRIMARY KEY, agent_id uuid NOT NULL REFERENCES agents(id));
    INSERT INTO agents VALUES ('${A}'), ('${B}');
    INSERT INTO customers VALUES ('${CUST}', '${A}');
  `);
  for (const f of ["043_lic_sheets.sql", "045_lic_policy_customers.sql", "047_lic_policy_bonds.sql", "052_lic_bond_imports.sql"]) await pg.exec(sql(f));
  const query = async (text: string, params?: unknown[]) => {
    const r = await pg.query(text, params as any[]);
    return { rows: r.rows, rowCount: r.affectedRows || r.rows.length };
  };
  (pool as any).query = query;
  (pool as any).connect = async () => ({ query, release() {} });
});
after(() => { for (const s of servers) s.close(); });

describe("before 054 is run", () => {
  test("adding, editing, listing and exporting work as today, and the new questions stay hidden", async () => {
    const call = await serve();
    const p = await addPolicy(call, "900000001", { planNo: 936, sumAssured: 500000, premium: 24500, mode: "Y", term: 21, payingTerm: 15, commencement: "2015-03-28", maturity: "2036-03-28" });
    assert.equal(p.made.benefitsReady, false);
    assert.equal((await call("GET", `/api/lic/bonds/${p.id}`)).body.bond.sumAssured, 500000);
    const list = await call("GET", "/api/lic/saved-policies");
    assert.equal(list.body.policies.length, 1);
    assert.equal(list.body.policies[0].commencement, "2015-03-28");
    assert.equal(list.body.policies[0].payingTerm, 15);
    assert.equal((await call("GET", "/api/lic/policies/900000001")).body.bond.premium, 24500);
    const index = await call("GET", "/api/lic/policy-index?saved=1");
    assert.equal(index.body.policies[0].saved.sumAssured, 500000);
    const exp = await call("GET", "/api/lic/saved-details");
    assert.equal(exp.body.saved.length, 1);
    assert.equal(exp.body.details, undefined, "production strips an answer key named details");
  });

  test("a new box is refused plainly, and nothing is changed", async () => {
    const call = await serve();
    const id = (await call("POST", "/api/lic/bonds", {})).body.bond.id;
    const r = await call("PATCH", `/api/lic/bonds/${id}`, { values: { holderName: "X Y", benefitKind: "pension" } });
    assert.equal(r.status, 503);
    assert.equal(r.body.error, "LIC_PAYS_NOT_READY");
    assert.equal((await call("GET", `/api/lic/bonds/${id}`)).body.bond.holderName, null);
    await call("DELETE", `/api/lic/bonds/${id}`);
  });
});

describe("migration 054", () => {
  test("applies twice, changes no row, and its check passes", async () => {
    const before = (await pg.query(`SELECT to_jsonb(b) AS j FROM lic_policy_bonds b ORDER BY id`)).rows as any[];
    await pg.exec(sql("054_lic_benefits.sql"));
    await pg.exec(sql("054_lic_benefits.sql"));
    const now = (await pg.query(`SELECT to_jsonb(b) AS j FROM lic_policy_bonds b ORDER BY id`)).rows as any[];
    assert.equal(now.length, before.length);
    now.forEach((r, i) => { for (const [k, v] of Object.entries(before[i].j)) assert.deepEqual(r.j[k], v, k); });
    const check = await pg.query<{ step: string; ok: boolean }>(sql("054_lic_benefits_check.sql"));
    assert.deepEqual(check.rows.map((r) => r.ok), [true, true, true]);
  });

  test("the Supabase copy is the same statements", () => {
    const strip = (s: string) => s.replace(/\r\n/g, "\n").split("\n").filter((l) => !l.startsWith("--") && l !== "BEGIN;" && l !== "COMMIT;").join("\n").trim();
    const copy = fs.readFileSync(path.join(here, "../../../supabase/migrations/20261221000001_lic_benefits.sql"), "utf8");
    assert.equal(strip(copy), strip(sql("054_lic_benefits.sql")));
  });
});

const PENSION = {
  planNo: 758, benefitKind: "pension", mode: "S", premium: 1000000, commencement: "2021-06-15", defermentYears: 0,
  payoutAmount: 10000, payoutEveryMonths: 12, payoutStart: "2022-06-15", payoutUntil: "life", guaranteedYears: 10,
  yearlyIncreasePct: 3.5, secondName: "Vijay Rao", secondShare: 50, annuityOption: "Option F",
  deathKind: "exact", deathAmount: 1000000.5, accruedKind: "additions", accruedAmount: 1200, accruedAsOf: "2026-03-31",
  dob: "1960-02-01", nomineeName: "Vijay Rao",
};

describe("after 054 is run", () => {
  let call: Call;
  before(async () => { call = await serve(); });

  test("every new box saves and reads back unchanged", async () => {
    const p = await addPolicy(call, "900000002", PENSION);
    assert.equal(p.made.benefitsReady, true);
    assert.deepEqual(p.patched.problems, {});
    const bond = (await call("GET", "/api/lic/policies/900000002")).body.bond;
    for (const [k, v] of Object.entries(PENSION)) assert.deepEqual(bond[k], v, k);
  });

  test("lists send what the totals need and nothing personal", async () => {
    const list = (await call("GET", "/api/lic/saved-policies")).body.policies.find((x: any) => x.policyNo === "900000002");
    const index = (await call("GET", "/api/lic/policy-index?saved=1")).body.policies.find((x: any) => x.policyNo === "900000002").saved;
    for (const row of [list, index]) {
      assert.equal(row.benefitKind, "pension");
      assert.equal(row.payoutStart, "2022-06-15");
      assert.equal(row.deathAmount, 1000000.5);
      for (const k of ["dob", "nomineeName", "nomineeRelation", "annuityOption", "accruedAmount", "marks", "id"]) assert.equal(k in row, false, k);
    }
    assert.equal(index.policyNo, undefined);
    const exp = (await call("GET", "/api/lic/saved-details")).body.saved.find((x: any) => x.policyNo === "900000002");
    assert.equal(exp.accruedAmount, 1200);
    assert.equal("id" in exp || "marks" in exp, false);
  });

  test("the value rules are never looser than the database's", async () => {
    const tries: Record<string, unknown[]> = {
      benefitKind: ["pension", "income", "money_back", "lump_sum", "cover_only", "other", "toString"],
      annuityOption: ["x".repeat(60), "x".repeat(61), "  a   b  "],
      defermentYears: [0, 40, 41, -1, 2.5, "7"], guaranteedYears: [0, 40, 41, "x"],
      payoutAmount: [0, 0.01, 999999999999.99, 999999999999.999, 1e12, -1, "abc"],
      deathAmount: [999999999999.999, 5], maturityAmount: [999999999999.999, 5], accruedAmount: [999999999999.999, 5],
      payoutEveryMonths: [1, 3, 6, 12, 24, 36, 48, 60, 2, 0, "12"],
      payoutStart: ["2026-02-28", "2026-02-30", "1899-12-31", "2130-12-31", "soon"], payoutEnd: ["2100-01-01"], accruedAsOf: ["2026-01-01"], stateDate: ["2026-01-01"],
      payoutUntil: ["life", "date", "never"], yearlyIncreasePct: [0, 20, 20.004, 19.999, 20.01, -0.1], secondName: ["x".repeat(120), "x".repeat(121)],
      secondShare: [50, 100, 75], deathKind: ["none", "exact", "at_least", "some"], maturityKind: ["exact", "at_least", "none"],
      accruedKind: ["additions", "bonus", "income_left", "x"], policyState: ["paid_up", "surrendered", "claimed", "running"],
    };
    assert.deepEqual(Object.keys(tries).sort(), Object.keys(BENEFIT_EDITABLE).sort(), "every new box is tried");
    const id = (await call("POST", "/api/lic/bonds", {})).body.bond.id;
    for (const [k, values] of Object.entries(tries)) {
      for (const v of values) {
        const r = await call("PATCH", `/api/lic/bonds/${id}`, { values: { [k]: v } });
        assert.ok(r.status === 200 || (r.status === 400 && r.body.error === "BAD_VALUE" && r.body.fields[0] === k), `${k} = ${String(v).slice(0, 20)}: ${r.status} ${JSON.stringify(r.body).slice(0, 120)}`);
      }
      assert.equal((await call("PATCH", `/api/lic/bonds/${id}`, { values: { [k]: null } })).body.bond[k], null, `${k} can be emptied`);
    }
    await call("DELETE", `/api/lic/bonds/${id}`);
  });

  test("a saved policy takes a whole form of changes at once, and a bad one changes nothing", async () => {
    const id = (await call("GET", "/api/lic/policies/900000002")).body.bond.id;
    const bad = await call("PATCH", `/api/lic/bonds/${id}`, { values: { payoutAmount: 12000, payoutEveryMonths: 7 } });
    assert.equal(bad.status, 400);
    assert.equal((await call("GET", "/api/lic/policies/900000002")).body.bond.payoutAmount, 10000);
    const ok = await call("PATCH", `/api/lic/bonds/${id}`, { values: { payoutAmount: 12000, policyState: "claimed", stateDate: "2026-01-01" } });
    assert.equal(ok.body.bond.payoutAmount, 12000);
    assert.equal(ok.body.bond.policyState, "claimed");
  });

  test("another agent sees none of it", async () => {
    const id = (await call("GET", "/api/lic/policies/900000002")).body.bond.id;
    assert.equal((await call("GET", `/api/lic/bonds/${id}`, undefined, B)).status, 404);
    assert.equal((await call("PATCH", `/api/lic/bonds/${id}`, { values: { payoutAmount: 1 } }, B)).status, 404);
    assert.deepEqual((await call("GET", "/api/lic/saved-details", undefined, B)).body.saved, []);
    assert.deepEqual((await call("GET", "/api/lic/policy-index?saved=1", undefined, B)).body.policies, []);
  });

  test("an Excel import still works and leaves the new boxes empty", async () => {
    const r = await call("POST", "/api/lic/bonds/import", {
      importId: "20000000-0000-4000-8000-000000000001", filename: "book.xlsx", dryRun: false,
      rows: [{ row: 2, values: { policyNo: "900000003", holderName: "Ravi K", planNo: 936, premium: 1000, mode: "Q", benefitKind: "pension" } }],
    });
    assert.equal(r.body.added, 1, JSON.stringify(r.body));
    assert.equal((await call("GET", "/api/lic/policies/900000003")).body.bond.benefitKind, null);
  });

  test("054 undone while this server is running: the older details keep working at once", async () => {
    await pg.exec(sql("054_lic_benefits_down.sql"));
    assert.equal((await call("GET", "/api/lic/saved-policies")).body.policies.length, 3);
    assert.equal((await call("GET", "/api/lic/policies/900000002")).body.bond.premium, 1000000);
    assert.equal((await call("GET", "/api/lic/policy-index?saved=1")).body.policies.length, 3);
    const p = await addPolicy(call, "900000004", { premium: 100, mode: "M" });
    assert.equal(p.made.benefitsReady, false);
    assert.equal((await call("PATCH", `/api/lic/bonds/${p.id}`, { values: { benefitKind: "income" } })).status, 503);
  });
});
