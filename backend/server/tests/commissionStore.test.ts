/** Commission store (migration 051): input refusals, the lock-then-check order for double taps,
 *  freezing on the first payment, stale forms. Fake db, no network. The same flows run end to end
 *  against the local stack in scripts/dev-db/check-earnings.mts. */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  addPartner, addPayment, deletePartner, readPct, receiveBulk, saveRates, savePolicyCommission,
} from "../services/commissionStore";

const A = "aaaaaaaa-0000-4000-8000-000000000001";
const P = "11111111-0000-4000-8000-000000000001";
const BULK = "eeeeeeee-0000-4000-8000-000000000001";
const TODAY = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);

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
const noTx = async () => { throw new Error("must not open a transaction"); };
const at = (d: { calls: { sql: string }[] }, re: RegExp) => d.calls.findIndex((c) => re.test(c.sql));

/** One health policy, direct, Rs 20,000 premium, 10% rate: commission Rs 2,000 (200000 paise). */
function onePolicy(state: { payments: any[]; version?: number; frozen?: number | null; idemHit?: string }) {
  return db([
    [/^SELECT 1 FROM clients WHERE id = \$1 AND agent_id = \$2 AND status = 'done'/, () => [{}]],
    [/^INSERT INTO policy_commissions \(client_id, agent_id\) VALUES/, () => []],
    [/^SELECT 1 FROM policy_commissions WHERE client_id = \$1 AND agent_id = \$2 FOR UPDATE/, () => [{}]],
    [/^SELECT id, policyholder_name/, () => [{
      id: P, policyholder_name: "Asha Verma", insurer: "Example Health", insurance_type: "health", sold_via: "direct",
      broker_id: null, broker_other_name: null, expiry_date: "2027-03-31", policy_number: "EX/1",
      h_premium: { amount: 20000 }, h_expiry: "2027-03-31", h_tenure: 1,
    }]],
    [/^SELECT posp_bp, partner_bp/, () => [{ posp_bp: null, partner_bp: null, default_payer: "me", expected_days: 45, track_from: "2026-04-01" }]],
    [/^SELECT row_kind, broker_id, type_group, bp FROM commission_rates/, () => [{ row_kind: "direct", broker_id: null, type_group: "health", bp: 1000 }]],
    [/^SELECT id, name, kind, phone/, () => []],
    [/^SELECT client_id, basis/, () => [{
      client_id: P, basis: "rate", bp: null, amount_paise: null, holder_partner_id: null, earned_on_text: null, expected_on_text: null,
      written_off_at: null, frozen_total_paise: state.frozen ?? null, note: null, version: state.version ?? 1,
    }]],
    [/^SELECT id, client_id, partner_id/, () => []],
    [/^SELECT id, client_id, share_id, amount_paise/, () => state.payments],
    [/^SELECT id FROM commission_payments WHERE agent_id = \$1 AND idem_key = \$2/, () => (state.idemHit ? [{ id: state.idemHit }] : [])],
    [/^UPDATE policy_commissions SET/, () => []],
    [/^INSERT INTO policy_change_log/, () => []],
    [/^INSERT INTO commission_payments/, () => [{ id: "new-payment" }]],
  ]);
}

/* ── Reading a % ── */

test("percent: up to two decimals, 0 to 100, empty is null", () => {
  assert.equal(readPct("15"), 1500);
  assert.equal(readPct(12.5), 1250);
  assert.equal(readPct(" 0.25 "), 25);
  assert.equal(readPct(""), null);
  assert.equal(readPct(null), null);
  assert.ok(Number.isNaN(readPct("12.345")));
  assert.ok(Number.isNaN(readPct("101")));
  assert.ok(Number.isNaN(readPct("-1")));
  assert.ok(Number.isNaN(readPct("abc")));
  assert.ok(Number.isNaN(readPct("0", 1)), "a partner's part cannot be 0%");
});

/* ── Refused before anything is opened ── */

test("rates: broken rows are refused before a transaction", async () => {
  const bad = [
    { rates: [{ row_kind: "insurer", type_group: "health", pct: 10 }] },
    { rates: [{ row_kind: "broker", type_group: "health", pct: 10 }] },
    { rates: [{ row_kind: "direct", type_group: "pets", pct: 10 }] },
    { rates: [{ row_kind: "direct", type_group: "health", pct: "12.345" }] },
    { rates: [{ row_kind: "direct", type_group: "health", pct: 10 }, { row_kind: "direct", type_group: "health", pct: 11 }] },
    { rates: [], settings: { expected_days: 400 } },
    { rates: [], settings: { track_from: "31/31/2026" } },
  ];
  for (const body of bad) {
    const r = await saveRates(noTx as any, A, body);
    assert.equal(r.status, 400, JSON.stringify(body));
  }
});

test("partners: a name and a kind are needed; phone and email are checked", async () => {
  for (const body of [{ kind: "posp" }, { name: "Ravi" }, { name: "Ravi", kind: "posp", phone: "12345" }, { name: "Ravi", kind: "agent", email: "ravi@" }]) {
    const r = await addPartner(noTx as any, A, body);
    assert.equal(r.status, 400, JSON.stringify(body));
  }
});

test("partner delete: refused while on any policy, and nothing is deleted", async () => {
  const d = db([
    [/^SELECT name, kind FROM commission_partners WHERE id = \$1 AND agent_id = \$2 FOR UPDATE/, () => [{ name: "Kiran Joshi", kind: "posp" }]],
    [/^SELECT count\(\*\)::int AS n FROM/, () => [{ n: 3 }]],
  ]);
  const r = await deletePartner(tx(d) as any, A, P);
  assert.equal(r.status, 409);
  assert.equal((r.body as any).error, "PARTNER_IN_USE");
  assert.equal((r.body as any).policies, 3);
  assert.equal(at(d, /^DELETE FROM commission_partners/), -1);
  assert.ok(at(d, /FOR UPDATE$/) < at(d, /^SELECT count/), "lock first, then count");
  const sql = d.calls[at(d, /^SELECT count/)].sql;
  assert.match(sql, /commission_shares WHERE partner_id = \$1/);
  assert.match(sql, /policy_commissions WHERE holder_partner_id = \$1/);
});

test("partner delete: on no policy it is deleted and logged by name only", async () => {
  const d = db([
    [/^SELECT name, kind FROM commission_partners WHERE id = \$1 AND agent_id = \$2 FOR UPDATE/, () => [{ name: "Kiran Joshi", kind: "posp" }]],
    [/^SELECT count\(\*\)::int AS n FROM/, () => [{ n: 0 }]],
    [/^DELETE FROM commission_partners WHERE id = \$1 AND agent_id = \$2/, () => []],
    [/^INSERT INTO policy_change_log/, () => []],
  ]);
  const r = await deletePartner(tx(d) as any, A, P);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const del = d.calls[at(d, /^DELETE FROM commission_partners/)];
  assert.deepEqual(del.params, [P, A], "only this advisor's partner");
  const log = d.calls[at(d, /^INSERT INTO policy_change_log/)];
  assert.equal(log.params[3], "partner");
  assert.equal(log.params[4], "remove");
  assert.deepEqual(JSON.parse(log.params[5]), { id: P, name: "Kiran Joshi", kind: "posp" });
});

test("partner delete: a bad id or someone else's partner is not found", async () => {
  assert.equal((await deletePartner(noTx as any, A, "not-an-id")).status, 404);
  const d = db([[/^SELECT name, kind FROM commission_partners/, () => []]]);
  const r = await deletePartner(tx(d) as any, A, P);
  assert.equal(r.status, 404);
  assert.equal(d.calls.length, 1);
});

test("payments: date, mode and line are checked first; no future dates", async () => {
  const base = { line: "source", amount_paise: 100, paid_on: TODAY, mode: "upi" };
  for (const body of [{ ...base, paid_on: "" }, { ...base, paid_on: "2999-01-01" }, { ...base, mode: "gold" }, { ...base, line: "x" }]) {
    const r = await addPayment(noTx as any, A, P, body);
    assert.equal(r.status, 400, JSON.stringify(body));
  }
});

test("bulk: nothing ticked, too many, or no bulk id are refused", async () => {
  const base = { paid_on: TODAY, mode: "bank", bulk_id: BULK };
  assert.equal((await receiveBulk(noTx as any, A, { ...base, items: [] })).status, 400);
  assert.equal((await receiveBulk(noTx as any, A, { ...base, items: Array(501).fill({ client_id: P, line: "source" }) })).status, 400);
  assert.equal((await receiveBulk(noTx as any, A, { ...base, bulk_id: "1", items: [{ client_id: P, line: "source" }] })).status, 400);
});

/* ── One payment ── */

test("payment: the first one freezes the total, before the payment is written", async () => {
  const d = onePolicy({ payments: [] });
  const r = await addPayment(tx(d) as any, A, P, { line: "source", amount_paise: 50000, paid_on: TODAY, mode: "bank", idem: "tap-1" });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const freeze = d.calls.find((c) => /^UPDATE policy_commissions SET frozen_total_paise = \$2/.test(c.sql));
  assert.ok(freeze, "frozen");
  assert.equal(freeze!.params[1], 200000, "10% of Rs 20,000");
  assert.ok(at(d, /^UPDATE policy_commissions SET frozen_total_paise/) < at(d, /^INSERT INTO commission_payments/));
});

test("payment: a double tap is looked up only after the lock, and saves nothing new", async () => {
  const d = onePolicy({ payments: [], idemHit: "first-payment" });
  const r = await addPayment(tx(d) as any, A, P, { line: "source", amount_paise: 50000, paid_on: TODAY, mode: "bank", idem: "tap-1" });
  assert.deepEqual(r.body, { ok: true, id: "first-payment", repeated: true });
  assert.ok(at(d, /FOR UPDATE$/) < at(d, /idem_key = \$2/), "lock first, then the look-up");
  assert.equal(at(d, /^INSERT INTO commission_payments/), -1);
});

test("payment: more than is left is refused and nothing is written", async () => {
  const paid = { id: "p1", client_id: P, share_id: null, amount_paise: 150000, paid_on_text: TODAY, mode: "bank", reference: null, note: null, bulk_id: null };
  const d = onePolicy({ payments: [paid], frozen: 200000 });
  const r = await addPayment(tx(d) as any, A, P, { line: "source", amount_paise: 50001, paid_on: TODAY, mode: "bank" });
  assert.equal(r.status, 400);
  assert.equal(r.body.error, "ABOVE_BALANCE");
  assert.equal(at(d, /^INSERT INTO commission_payments/), -1);
  assert.equal(at(d, /^UPDATE policy_commissions/), -1);
});

/* ── The policy's commission ── */

test("commission: a form opened before someone else's change is refused", async () => {
  const d = onePolicy({ payments: [], version: 3 });
  const r = await savePolicyCommission(tx(d) as any, A, P, { basis: "percent", pct: 12, shares: [], version: 2 });
  assert.equal(r.status, 409);
  assert.equal(r.body.error, "STALE");
  assert.equal(at(d, /^UPDATE policy_commissions/), -1);
});

test("commission: a hand total below the money already in is refused", async () => {
  const paid = { id: "p1", client_id: P, share_id: null, amount_paise: 150000, paid_on_text: TODAY, mode: "bank", reference: null, note: null, bulk_id: null };
  const d = onePolicy({ payments: [paid], frozen: 200000 });
  const r = await savePolicyCommission(tx(d) as any, A, P, { basis: "amount", amount_paise: 100000, shares: [], version: 1 });
  assert.equal(r.status, 400, JSON.stringify(r.body));
  assert.equal(at(d, /^UPDATE policy_commissions/), -1);
});

test("commission: a holder must be one of the partners on the policy", async () => {
  const r = await savePolicyCommission(noTx as any, A, P, {
    basis: "rate", holder_partner_id: "99999999-0000-4000-8000-000000000001", shares: [],
  });
  assert.equal(r.status, 400);
  assert.equal(r.body.error, "BAD_HOLDER");
});
