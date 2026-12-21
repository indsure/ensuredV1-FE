/** Broker tagging (migrations 050, 053): reading the choice, one policy, bulk + undo, pins, prod-shaped requests. Fake db, no network.
 *  Adding, archiving and deleting brokers run on a real Postgres in scripts/dev-db/check-earnings-store.mts. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import {
  addBroker, brokerUsable, bulkSetBroker, listBrokers, NOT_SET, notSetPolicies, policyHistory, readBrokerChoice, readPhone, setPin,
  setPolicyBroker, undoBulk,
} from "../services/brokerStore";
import { addManualPolicy } from "../services/bookStore";
import { deriveSharedColumns } from "../services/extractionFields";
import { inPilot } from "../lib/brokerFeature";

const A = "aaaaaaaa-0000-4000-8000-000000000001";
const B = "bbbbbbbb-0000-4000-8000-000000000001";
const P = "11111111-0000-4000-8000-000000000001";
const Q = "22222222-0000-4000-8000-000000000001";
const K = "cccccccc-0000-4000-8000-000000000001"; // a broker
const OLD = "dddddddd-0000-4000-8000-000000000001"; // an inactive broker
const BULK = "eeeeeeee-0000-4000-8000-000000000001";

type Handler = [RegExp, (p: any[], sql: string) => any];
function db(handlers: Handler[]) {
  const calls: { sql: string; params: any[] }[] = [];
  return {
    calls,
    async query(sql: string, params: any[]) {
      const t = sql.replace(/\s+/g, " ").trim();
      calls.push({ sql: t, params });
      for (const [re, fn] of handlers) if (re.test(t)) { const r = fn(params, t); return Array.isArray(r) ? { rows: r, rowCount: r.length } : r; }
      throw new Error("unexpected query: " + t.slice(0, 120));
    },
  };
}
const tx = (d: any) => async (fn: any) => fn(d);
const activeBroker: Handler = [/^SELECT 1 FROM brokers WHERE id = \$1 AND active AND \(agent_id IS NULL OR agent_id = \$2::uuid\)/,
  ([id]) => (id === K ? [{ "?column?": 1 }] : [])];

/* ── Private names ── */

test("every place the server reads or changes the brokers table names the advisor", () => {
  const root = path.resolve(__dirname, "..");
  const files = (readdirSync(root, { recursive: true }) as string[]).filter((f) => /\.ts$/.test(f) && !/tests[\\/]/.test(f));
  let seen = 0;
  for (const f of files) {
    const src = readFileSync(path.join(root, f), "utf8");
    for (const m of src.matchAll(/(?:FROM|JOIN|UPDATE) brokers\b/g)) {
      seen++;
      const sql = src.slice(m.index, m.index! + 260);
      assert.match(sql, /SEEN_BY\(|agent_id = \$2/, `${f}: ${sql.slice(0, 80)}`);
    }
  }
  assert.ok(seen >= 7, `found only ${seen}`);
});

test("a broker check without the advisor's id lets only shared brokers through", async () => {
  const d = db([activeBroker]);
  await brokerUsable(d, { sold_via: "broker", broker_id: K, broker_other_name: null, broker_ref: null });
  assert.deepEqual(d.calls[0].params, [K, null], "agent_id = null matches no private broker");
});

test("phone: digits are kept, too short is refused, empty is none", () => {
  assert.equal(readPhone(" +91 90000 20001 "), "+919000020001");
  assert.equal(readPhone(""), null);
  assert.equal(readPhone(undefined), null);
  assert.equal(readPhone("90000"), undefined);
  assert.equal(readPhone("not a number"), undefined);
});

test("add a broker: bad input is refused before anything is opened", async () => {
  const noTx = async () => { throw new Error("must not open a transaction"); };
  assert.equal((await addBroker(noTx as any, A, {})).status, 400);
  assert.equal((await addBroker(noTx as any, A, { name: " " })).status, 400);
  assert.equal((await addBroker(noTx as any, A, { broker_id: "12" })).status, 404);
  assert.equal((await addBroker(noTx as any, A, { name: "Raksha", contact_phone: "12" })).status, 400);
});

/* ── Reading the choice ── */

test("choice: not sent at all is told apart from Not set", () => {
  assert.deepEqual(readBrokerChoice({ type: "motor" }), { sent: false });
  assert.deepEqual(readBrokerChoice(undefined), { sent: false });
  assert.deepEqual(readBrokerChoice({ sold_via: "later" }), { sent: true, ok: true, value: NOT_SET });
  assert.deepEqual(readBrokerChoice({ sold_via: "" }), { sent: true, ok: true, value: NOT_SET });
  assert.deepEqual(readBrokerChoice({ sold_via: null }), { sent: true, ok: true, value: NOT_SET });
});

test("choice: each kind keeps only its own fields, tidied", () => {
  const b = readBrokerChoice({ sold_via: "broker", broker_id: K.toUpperCase(), broker_other_name: "x", broker_ref: "  SIB/HL/88213 " });
  assert.deepEqual(b, { sent: true, ok: true, value: { sold_via: "broker", broker_id: K, broker_other_name: null, broker_ref: "SIB/HL/88213" } });
  const d = readBrokerChoice({ sold_via: "DIRECT", broker_id: K });
  assert.deepEqual(d, { sent: true, ok: true, value: { sold_via: "direct", broker_id: null, broker_other_name: null, broker_ref: null } });
  const o = readBrokerChoice({ sold_via: "other", broker_other_name: "  Raksha   Insurance  Services " });
  assert.equal(o.sent && o.ok && o.value.broker_other_name, "Raksha Insurance Services");
  const long = readBrokerChoice({ sold_via: "direct", broker_ref: "x".repeat(90) });
  assert.equal(long.sent && long.ok && long.value.broker_ref?.length, 60);
});

test("choice: broken ones are refused with a plain message", () => {
  for (const body of [{ sold_via: "broker" }, { sold_via: "broker", broker_id: "12" }, { sold_via: "other", broker_other_name: "   " }, { sold_via: "agent" }]) {
    const r = readBrokerChoice(body);
    assert.ok(r.sent && !r.ok, JSON.stringify(body));
  }
});

/* ── Pilot list ── */

test("pilot: empty is off, a list names advisors, * is everyone", () => {
  assert.equal(inPilot(A, ""), false);
  assert.equal(inPilot(A, undefined), false);
  assert.equal(inPilot(A, ` ${A.toUpperCase()} , ${B}`), true);
  assert.equal(inPilot(B, A), false);
  assert.equal(inPilot(B, "*"), true);
});

/* ── One policy ── */

const policy = (row: any) => db([
  [/^SELECT sold_via, broker_id, broker_other_name, broker_ref FROM clients/, ([id, ag]) => (id === P && ag === A ? [row] : [])],
  activeBroker,
  [/^UPDATE clients SET sold_via/, () => ({ rows: [], rowCount: 1 })],
]);

test("one policy: another advisor's policy is 404 and nothing is written", async () => {
  const d = policy(NOT_SET);
  assert.equal((await setPolicyBroker(d, B, P, { sold_via: "direct" })).status, 404);
  assert.ok(!d.calls.some((c) => c.sql.startsWith("UPDATE")));
});

test("one policy: sets a broker, every query carries the advisor", async () => {
  const d = policy(NOT_SET);
  const r = await setPolicyBroker(d, A, P, { sold_via: "broker", broker_id: K, broker_ref: "R1" });
  assert.equal(r.status, 200);
  const u = d.calls.find((c) => c.sql.startsWith("UPDATE"))!;
  assert.match(u.sql, /WHERE id = \$1 AND agent_id = \$2/);
  assert.deepEqual(u.params, [P, A, "broker", K, null, "R1"]);
});

test("one policy: an inactive broker cannot be newly picked, but the one it has can stay", async () => {
  assert.equal((await setPolicyBroker(policy(NOT_SET), A, P, { sold_via: "broker", broker_id: OLD })).status, 400);
  const has = policy({ sold_via: "broker", broker_id: OLD, broker_other_name: null, broker_ref: null });
  const r = await setPolicyBroker(has, A, P, { sold_via: "broker", broker_id: OLD, broker_ref: "NEW-REF" });
  assert.equal(r.status, 200);
  assert.ok(has.calls.some((c) => c.sql.startsWith("UPDATE")));
});

test("one policy: saving the same values writes nothing (so the history gets no empty row)", async () => {
  const d = policy({ sold_via: "direct", broker_id: null, broker_other_name: null, broker_ref: null });
  const r = await setPolicyBroker(d, A, P, { sold_via: "direct" });
  assert.equal(r.status, 200);
  assert.equal(r.body.changed, false);
  assert.ok(!d.calls.some((c) => c.sql.startsWith("UPDATE")));
});

test("one policy: a body with no choice is refused, not read as Not set", async () => {
  assert.equal((await setPolicyBroker(policy(NOT_SET), A, P, {})).status, 400);
});

test("history: only the caller's own policy", async () => {
  const d = db([
    [/^SELECT 1 FROM clients WHERE id = \$1 AND agent_id = \$2/, ([id, ag]) => (id === P && ag === A ? [{}] : [])],
    [/^SELECT id, area, action/, () => [{ id: 7, area: "broker", action: "set", old_value: null, new_value: { sold_via: "direct" }, actor_kind: "advisor", at: "2026-12-16" }]],
  ]);
  assert.equal((await policyHistory(d, B, P)).status, 404);
  const r = await policyHistory(d, A, P);
  assert.equal(r.body.rows[0].by, "you");
  assert.equal(r.body.rows[0].id, "7");
});

/* ── Bulk and undo ── */

test("bulk: only the caller's Not set policies, under one bulk id that is cleared after", async () => {
  const d = db([activeBroker, [/^SELECT set_config/, () => []], [/^UPDATE clients SET sold_via/, () => ({ rows: [], rowCount: 1 })]]);
  const r = await bulkSetBroker(tx(d), A, { ids: [P, Q, P], sold_via: "broker", broker_id: K }, () => BULK);
  assert.equal(r.status, 200);
  assert.equal(r.body.bulk_id, BULK);
  const u = d.calls.find((c) => c.sql.startsWith("UPDATE"))!;
  assert.match(u.sql, /WHERE agent_id = \$1 AND id = ANY\(\$2::uuid\[\]\) AND sold_via IS NULL/);
  assert.deepEqual(u.params[1], [P, Q]);
  const sets = d.calls.filter((c) => c.sql.startsWith("SELECT set_config"));
  assert.deepEqual(sets.map((s) => s.params[0]), [BULK, undefined]);
  assert.equal(sets[1].sql.includes("''"), true, "the bulk id is cleared before the transaction ends");
});

test("bulk: refuses nothing ticked, too many, a bad id, or no broker picked", async () => {
  const d = db([activeBroker]);
  assert.equal((await bulkSetBroker(tx(d), A, { ids: [], sold_via: "direct" }, () => BULK)).status, 400);
  assert.equal((await bulkSetBroker(tx(d), A, { ids: Array(501).fill(P), sold_via: "direct" }, () => BULK)).status, 400);
  assert.equal((await bulkSetBroker(tx(d), A, { ids: [P, "x"], sold_via: "direct" }, () => BULK)).status, 404);
  assert.equal((await bulkSetBroker(tx(d), A, { ids: [P], sold_via: "later" }, () => BULK)).status, 400);
  assert.equal((await bulkSetBroker(tx(d), A, { ids: [P] }, () => BULK)).status, 400);
  assert.ok(!d.calls.some((c) => c.sql.startsWith("UPDATE")));
});

test("undo: puts back only policies that still hold what the bulk wrote", async () => {
  const wrote = { sold_via: "broker", broker_id: K, broker_other_name: null, broker_ref: null };
  const d = db([
    [/^SELECT client_id, old_value, new_value FROM policy_change_log/, ([ag, bulk]) => (ag === A && bulk === BULK
      ? [{ client_id: P, old_value: NOT_SET, new_value: wrote }, { client_id: Q, old_value: NOT_SET, new_value: wrote }] : [])],
    [/^UPDATE clients SET sold_via/, (p) => ({ rows: [], rowCount: p[0] === P ? 1 : 0 })], // Q was changed since
  ]);
  assert.equal((await undoBulk(tx(d), B, BULK)).status, 404, "another advisor's bulk id finds nothing");
  const r = await undoBulk(tx(d), A, BULK);
  assert.deepEqual(r.body, { ok: true, undone: 1, kept: 1 });
  const u = d.calls.find((c) => c.sql.startsWith("UPDATE"))!;
  assert.match(u.sql, /AND sold_via IS NOT DISTINCT FROM \$7 AND broker_id IS NOT DISTINCT FROM \$8::uuid/);
  assert.deepEqual(u.params.slice(2, 6), [null, null, null, null]);
  assert.deepEqual(u.params.slice(6), ["broker", K, null, null]);
});

/* ── Pins and the list ── */

test("pins: star an active broker, refuse an unknown one; taking the star off keeps the row and its contact", async () => {
  const d = db([
    activeBroker,
    [/^SELECT count\(\*\)::int AS n FROM agent_broker_pins/, () => [{ n: 3 }]],
    [/^INSERT INTO agent_broker_pins/, () => []],
    [/^UPDATE agent_broker_pins SET starred = false WHERE agent_id = \$1/, () => []],
  ]);
  assert.equal((await setPin(d, A, K, true)).status, 200);
  assert.equal((await setPin(d, A, OLD, true)).status, 404);
  assert.equal((await setPin(d, A, OLD, false)).status, 200);
  for (const c of d.calls.filter((x) => /agent_broker_pins/.test(x.sql))) assert.equal(c.params[0], A);
});

test("list: counts per broker, Direct, Other and Not set for the caller only", async () => {
  const d = db([
    [/^SELECT id, name, irdai_reg_no/, () => [{ id: K, name: "Sahyog", irdai_reg_no: "100", category: "Composite Broker", aliases: ["Sahyog IB"], active: true, agent_id: null }]],
    [/^SELECT broker_id, starred, contact_name, contact_phone, archived_at FROM agent_broker_pins/, ([ag]) => (ag === A ? [
      { broker_id: K, starred: true, contact_name: "Ritu", contact_phone: null, archived_at: null },
      { broker_id: OLD, starred: true, contact_name: null, contact_phone: null, archived_at: "2026-12-21" }] : [])],
    [/^SELECT coalesce\(broker_id::text/, ([ag]) => (ag === A ? [{ k: K, n: 96 }, { k: "direct", n: 22 }, { k: "not_set", n: 38 }] : [])],
  ]);
  const r = await listBrokers(d, A);
  assert.deepEqual(r.body.pins, [K], "an archived one is not offered first");
  assert.deepEqual(r.body.kept.map((k: any) => [k.broker_id, k.archived, k.contact_name]), [[K, false, "Ritu"], [OLD, true, null]]);
  assert.equal(r.body.brokers[0].own, false);
  assert.deepEqual(r.body.used, { [K]: 96, direct: 22, not_set: 38 });
  assert.equal(r.body.brokers[0].reg, "100");
});

test("counts and the not-set list cover only finished policies, the ones the lists show", async () => {
  const d = db([
    [/^SELECT id, name, irdai_reg_no/, () => []],
    [/^SELECT broker_id, starred/, () => []],
    [/^SELECT coalesce\(broker_id::text/, () => []],
    [/^SELECT id, policyholder_name/, ([ag]) => (ag === A ? [{ id: "p1" }] : [])],
  ]);
  await listBrokers(d, A);
  const r = await notSetPolicies(d, A);
  assert.deepEqual(r.body.rows, [{ id: "p1" }]);
  assert.match(d.calls.find((c) => c.sql.startsWith("SELECT coalesce"))!.sql, /agent_id = \$1 AND status = 'done'/);
  assert.match(d.calls.find((c) => c.sql.startsWith("SELECT id, policyholder_name"))!.sql, /agent_id = \$1 AND status = 'done' AND sold_via IS NULL/);
});

/* ── Adding by hand: indsure.in's request runs exactly today's insert ── */

const manualDb = () => db([[/^INSERT INTO clients/, () => [{ id: P }]]]);
const body = { type: "motor", policyholder_name: "Meena Shah", policy_number: "M-1", fields: { insurer: "Kavach General" } };

test("manual add without a broker: today's insert, no broker columns", async () => {
  const d = manualDb();
  const r = await addManualPolicy(d, A, body, { deriveSharedColumns });
  assert.equal(r.status, 200);
  const ins = d.calls.find((c) => c.sql.startsWith("INSERT"))!;
  assert.doesNotMatch(ins.sql, /sold_via|broker/);
  assert.equal(ins.params.length, 13);
});

test("manual add with a broker: the four columns are written", async () => {
  const d = manualDb();
  const r = await addManualPolicy(d, A, body, {
    deriveSharedColumns, broker: { sold_via: "broker", broker_id: K, broker_other_name: null, broker_ref: "SIB-1" },
  });
  assert.equal(r.status, 200);
  const ins = d.calls.find((c) => c.sql.startsWith("INSERT"))!;
  assert.match(ins.sql, /sold_via, broker_id, broker_other_name, broker_ref\)/);
  assert.deepEqual(ins.params.slice(13), ["broker", K, null, "SIB-1"]);
  assert.equal(ins.params[0], A);
});
