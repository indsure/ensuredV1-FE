/**
 * Reading a document again must not undo what the advisor corrected.
 *
 * Runs the real save and the real re-read save on Postgres (PGlite). The
 * document reader is never called: a "read" here is a plain object.
 *
 * Run:  npx tsx --test backend/server/tests/rereadKeepsEdits.test.ts
 */

import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { keptOnReread, mergeReread, saveExtractedData, saveReread } from "../services/policyValueStore";
import { deriveSharedColumns } from "../services/extractionFields";
import { scoreFromExtractedData } from "../../../shared/motorScore";

const deps = { deriveSharedColumns, scoreFromExtractedData };
const ID = "p1";
const AGENT = "agent-A";
const TODAY = "2026-12-27";

async function book(type: string, data: Record<string, any> | null, createdAt = "2026-12-27", extra: Record<string, any> = {}) {
  const db = new PGlite();
  await db.exec(`CREATE TABLE clients (id text primary key, agent_id text, insurance_type text, status text, error_message text, extracted_data jsonb,
    insurer text, policy_name text, expiry_date date, sum_insured numeric, policyholder_name text, score int, created_at timestamptz)`);
  await db.query("INSERT INTO clients (id, agent_id, insurance_type, status, extracted_data, created_at, error_message) VALUES ($1,$2,$3,'done',$4,$5,$6)",
    [ID, AGENT, type, data === null ? null : JSON.stringify(data), createdAt, extra.error_message ?? null]);
  const pool = {
    query: async (text: string, params: unknown[]) => {
      const r = await db.query<any>(text, params as any[]);
      return { rows: r.rows, rowCount: r.affectedRows ?? r.rows.length };
    },
  };
  const row = async () => (await db.query<any>("SELECT *, expiry_date::text AS expiry, sum_insured::float AS cover FROM clients")).rows[0];
  return { db, pool, row };
}

const firstRead = { insurer: "Some Gen", policy_number: "P1", idv: 50000, premium: 12000, policy_expiry_date: "2027-03-25", coverage_type: "Package", plan_name: "Car Plan", _edited: [] };
const secondRead = { ...firstRead, insurer: "Some General", idv: 500000, premium: 12500 };

describe("policies read from now on", () => {
  test("a corrected field stays, everything else takes the new reading", async () => {
    const { pool, row } = await book("motor", firstRead);
    const saved = await saveExtractedData(pool, AGENT, ID, { expected_rev: 0, extracted_data: { premium: 11999, insurer: "Some Gen" } }, deps);
    assert.equal(saved.status, 200);
    assert.deepEqual((await row()).extracted_data._edited, ["premium"]);

    await saveReread(pool, AGENT, ID, "motor", secondRead, false, deps);
    const r = await row();
    assert.equal(r.extracted_data.premium, 11999);
    assert.equal(r.extracted_data.idv, 500000);
    assert.equal(r.insurer, "Some General");
    assert.equal(r.cover, 500000);
    assert.deepEqual(r.extracted_data._reread, { premium: 12500 });
    assert.deepEqual(r.extracted_data._edited, ["premium"]);
    assert.equal(r.extracted_data._rev, 2);
  });

  test("the list columns follow the kept value, not the new reading", async () => {
    const { pool, row } = await book("motor", firstRead);
    await saveExtractedData(pool, AGENT, ID, { extracted_data: { policy_expiry_date: "2027-04-01", idv: 510000 } }, deps);
    await saveReread(pool, AGENT, ID, "motor", secondRead, false, deps);
    const r = await row();
    assert.equal(r.expiry, "2027-04-01");
    assert.equal(r.cover, 510000);
  });

  test("a field the advisor cleared stays blank, and it survives a second re-read", async () => {
    const { pool, row } = await book("motor", { ...firstRead, plan_name: "Wrong Plan" });
    await saveExtractedData(pool, AGENT, ID, { extracted_data: { plan_name: null } }, deps);
    await saveReread(pool, AGENT, ID, "motor", { ...secondRead, plan_name: "Wrong Plan" }, false, deps);
    await saveReread(pool, AGENT, ID, "motor", { ...secondRead, plan_name: "Wrong Plan" }, false, deps);
    assert.equal((await row()).extracted_data.plan_name, null);
  });

  test("taking the new value removes the note beside the box", async () => {
    const { pool, row } = await book("motor", { ...firstRead, premium: 11999, _edited: ["premium"], _reread: { premium: 12500 } });
    await saveExtractedData(pool, AGENT, ID, { extracted_data: { premium: 12500 } }, deps);
    assert.equal("_reread" in (await row()).extracted_data, false);
  });

  test("a policy nobody corrected takes the whole new reading", async () => {
    const { pool, row } = await book("motor", firstRead);
    await saveReread(pool, AGENT, ID, "motor", secondRead, false, deps);
    const r = await row();
    assert.equal(r.extracted_data.premium, 12500);
    assert.equal("_reread" in r.extracted_data, false);
  });

  test("a browser cannot write the list of corrections itself", async () => {
    const { pool, row } = await book("motor", { ...firstRead, _edited: ["premium"] });
    await saveExtractedData(pool, AGENT, ID, { extracted_data: { _edited: [], _reread: { a: 1 }, _unparsed: {}, idv: 60000 } }, deps);
    const d = (await row()).extracted_data;
    assert.deepEqual(d._edited, ["premium", "idv"]);
    assert.equal("_reread" in d, false);
  });
});

describe("policies read before corrections were noted", () => {
  const old = { insurer: "Corrected General", policy_number: "P1", idv: 0.5, premium: 11999, policy_expiry_date: "12/03/2027", plan_name: null };

  test("one that was saved by hand keeps what it holds, fills the gaps and shows the difference", async () => {
    const { pool, row } = await book("motor", { ...old, _rev: 2 });
    await saveReread(pool, AGENT, ID, "motor", secondRead, false, deps);
    const d = (await row()).extracted_data;
    assert.equal(d.insurer, "Corrected General");
    assert.equal(d.premium, 11999);
    assert.equal(d.plan_name, "Car Plan");
    assert.deepEqual(d._reread, { insurer: "Some General", premium: 12500, policy_expiry_date: "2027-03-25" });
  });

  test("damage from the old cleaner is not kept, and a slash date is stored properly", async () => {
    const { pool, row } = await book("motor", { ...old, _rev: 2 });
    await saveReread(pool, AGENT, ID, "motor", secondRead, false, deps);
    const r = await row();
    assert.equal(r.extracted_data.idv, 500000);
    assert.equal(r.extracted_data.policy_expiry_date, "2027-03-12");
    assert.equal(r.expiry, "2027-03-12");
  });

  test("an old policy is treated as corrected, a recent one with no saves is not", () => {
    assert.ok(keptOnReread("motor", old, { retype: false, createdAt: "2026-08-01" }).includes("premium"));
    assert.deepEqual(keptOnReread("motor", old, { retype: false, createdAt: "2026-12-01" }), []);
  });

  test("a save on such a policy does not start a list that would forget earlier corrections", async () => {
    const { pool, row } = await book("motor", { ...old, idv: 400000 });
    await saveExtractedData(pool, AGENT, ID, { extracted_data: { idv: 410000 } }, deps);
    assert.equal("_edited" in (await row()).extracted_data, false);
    await saveReread(pool, AGENT, ID, "motor", secondRead, false, deps);
    assert.equal((await row()).extracted_data.insurer, "Corrected General");
  });
});

describe("what a re-read never touches", () => {
  test("payments, loans and quotes, and the old charge table", async () => {
    const evidence = { schema: 1, payments: [{ id: "a", amount: 1, note: null }] };
    const { pool, row } = await book("life", { premium: 1000, value_evidence: evidence, policy_parameters: { a: 1 }, _edited: [] });
    await saveReread(pool, AGENT, ID, "life", { premium: 2000, policy_parameters: null, _edited: [] }, false, deps);
    const d = (await row()).extracted_data;
    assert.deepEqual(d.value_evidence, evidence);
    assert.deepEqual(d.policy_parameters, { a: 1 });
    assert.equal(d.premium, 2000);
  });

  test("another advisor's policy", async () => {
    const { pool, row } = await book("motor", firstRead);
    assert.equal(await saveReread(pool, "agent-B", ID, "motor", secondRead, false, deps), null);
    assert.equal((await row()).extracted_data.idv, 50000);
  });

  test("a save made while the document was being read is kept", async () => {
    const { pool, row } = await book("motor", firstRead);
    let first = true;
    const racing = {
      query: async (text: string, params: unknown[]) => {
        const r = await pool.query(text, params);
        if (first && text.startsWith("SELECT extracted_data, created_at")) {
          first = false;
          await saveExtractedData(pool, AGENT, ID, { extracted_data: { premium: 11111 } }, deps);
        }
        return r;
      },
    };
    await saveReread(racing, AGENT, ID, "motor", secondRead, false, deps);
    assert.equal((await row()).extracted_data.premium, 11111);
  });
});

describe("types", () => {
  test("read as another type: noted corrections carry over where the field exists", () => {
    const stored = { policyholder_name: "Right Name", idv: 100000, premium: 5, _edited: ["policyholder_name", "idv"] };
    const out = mergeReread("term", stored, { policyholder_name: "Wrong", sum_assured: 5000000, _edited: [] }, { retype: true, createdAt: null }, TODAY);
    assert.equal(out.policyholder_name, "Right Name");
    assert.equal("idv" in out, false);
    assert.deepEqual(out._edited, ["policyholder_name"]);
  });

  test("other lines are replaced by the new reading, as before", () => {
    const out = mergeReread("travel", { insurer: "Mine", _rev: 3 }, { insurer: "Theirs" }, { retype: false, createdAt: null }, TODAY);
    assert.deepEqual(out, { insurer: "Theirs", _rev: 4 });
  });

  test("the next premium date is worked out again from the corrected start date", () => {
    const read = { start_date: "2020-01-10", premium_frequency: "Annual", policy_term_years: 20, premium_paying_term_years: 20, next_premium_date: "2027-01-10", next_premium_date_basis: "schedule", _edited: [] };
    const out = mergeReread("life", { ...read, start_date: "2020-06-15", _edited: ["start_date"] }, read, { retype: false, createdAt: null }, TODAY);
    assert.equal(out.next_premium_date, "2027-06-15");
    assert.equal(out.next_premium_date_basis, "schedule");
    assert.equal("next_premium_date" in (out._reread ?? {}), false);
  });
});

test("a save clears the note that a re-read failed", async () => {
  const { pool, row } = await book("motor", firstRead, "2026-12-27", { error_message: "Could not read" });
  await saveExtractedData(pool, AGENT, ID, { extracted_data: { premium: 1 } }, deps);
  assert.equal((await row()).error_message, null);
});
