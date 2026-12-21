/**
 * The commission card on a policy: what the boxes hold when it opens, and what one Save sends.
 * Run: npx tsx --test backend/server/tests/commissionCard.test.ts
 */
import test from "node:test";
import assert from "node:assert/strict";

import { DEFAULT_SETTINGS, type CommissionRecord, type Payment, type Share } from "../../../shared/commission";
import {
  bpFromInput, cardSave, inputFromBp, inputFromPaise, openDraft, paiseFromInput, payAmount, preview, savedDraft, withBroker, withPartner, withWay,
  type CardData, type Draft,
} from "../../../shared/commissionCard";

const A = "broker-a", B = "broker-b", POOJA = "p-pooja", VIJAY = "p-vijay";
const rec = (x: Partial<CommissionRecord> = {}): CommissionRecord => ({
  client_id: "c", basis: "percent", bp: 1500, amount_paise: null, holder_partner_id: null, earned_on: null, expected_on: null,
  written_off_at: null, frozen_total_paise: null, note: null, version: 3, ...x,
});
const share = (partner_id: string, bp: number): Share => ({ id: "s1", client_id: "c", partner_id, part_kind: "percent", bp, amount_paise: null, written_off_at: null });
const paid = (amount_paise: number, share_id: string | null = null): Payment =>
  ({ id: "x1", client_id: "c", share_id, amount_paise, paid_on: "2026-12-10", mode: "bank", reference: null, note: null, bulk_id: null });

/** Meena Shah: health, ₹25,580, started 2 Dec 2026, through broker A. */
const data = (x: Partial<CardData> = {}, policy: Partial<CardData["policies"][0]> = {}): CardData => ({
  today: "2026-12-21", settings: DEFAULT_SETTINGS,
  partners: [{ id: POOJA, name: "Pooja Nair", kind: "posp", archived: false }, { id: VIJAY, name: "Vijay Kulkarni", kind: "agent", archived: false }],
  partnerDetails: [{ id: POOJA, usual_bp: 4000, archived: false }, { id: VIJAY, usual_bp: 5000, archived: false }],
  policies: [{ id: "c", label: "Meena Shah", insurer: "X", insurance_type: "health", sold_via: "broker", broker_id: A, broker_other_name: null, premium_paise: 2_558_000, start: "2026-12-02", ...policy }],
  records: [], shares: [], payments: [],
  broker: { sold_via: "broker", broker_id: A, broker_other_name: null, broker_ref: null }, last_typed: {}, last_year: null, ...x,
});
const none = { sold_via: null, broker_id: null, broker_other_name: null, broker_ref: null } as const;
const anyBroker = () => true;
const open = (d: CardData, x: Partial<Draft> = {}): Draft => ({ ...openDraft(d, anyBroker), ...x });
const save = (d: CardData, v: Draft) => { const r = cardSave(d, v); if ("need" in r) assert.fail(`needs ${r.need}`); return r.save; };
const need = (d: CardData, v: Draft) => { const r = cardSave(d, v); return "need" in r ? r.need : null; };

test("what people type: %, rupees, and rubbish", () => {
  assert.equal(bpFromInput("15"), 1500);
  assert.equal(bpFromInput(" 12.5 %"), 1250);
  assert.equal(bpFromInput("33.33"), 3333);
  for (const s of ["", "abc", "101", "-5", "12.345", "1,5"]) assert.equal(bpFromInput(s), null, s);
  assert.equal(inputFromBp(3333), "33.33");
  assert.equal(paiseFromInput("₹ 1,23,456.50"), 12_345_650);
  assert.equal(paiseFromInput("0"), 0);
  for (const s of ["", "12.345", "-1", "1e5", "abc"]) assert.equal(paiseFromInput(s), null, s);
  assert.equal(inputFromPaise(250_050), "2500.50");
});

test("a new policy fills in the last % typed for its broker, and says so", () => {
  const v = open(data({ last_typed: { [A]: 1500, [B]: 1200, direct: 1000 } }));
  assert.equal(v.pct, "15");
  assert.equal(v.pctFrom, "last_typed");
  assert.equal(open(data()).pct, "");
  assert.equal(open(data({ broker: none, last_typed: { [A]: 1500 } }, { sold_via: null, broker_id: null })).pct, "");
});

test("a saved commission is never replaced by last time's %, last year's, or another broker's", () => {
  const d = data({
    records: [rec({ bp: 1000 })], last_typed: { [A]: 1500, [B]: 1200 },
    last_year: { broker: { sold_via: "broker", broker_id: A, broker_other_name: null }, bp: 1800, share: { partner_id: POOJA, bp: 4000, way: "i_give" } },
  });
  const v = open(d);
  assert.deepEqual([v.pct, v.pctFrom, v.way], ["10", null, "only_me"]);
  assert.equal(withBroker(d, v, { sold_via: "broker", broker_id: B, broker_other_name: null }).pct, "10");
});

test("another broker: a filled % follows it, a typed % stays", () => {
  const d = data({ last_typed: { [A]: 1500, [B]: 1200 } });
  const toB = { sold_via: "broker" as const, broker_id: B, broker_other_name: null };
  assert.equal(withBroker(d, open(d), toB).pct, "12");
  assert.equal(withBroker(d, open(d, { pct: "17", pctFrom: null }), toB).pct, "17");
  const gone = withBroker(d, open(d), { sold_via: "broker", broker_id: "broker-c", broker_other_name: null });
  assert.deepEqual([gone.pct, gone.pctFrom], ["", null]);
});

test("a renewal opens filled from last year and sends all of it on Save", () => {
  const last_year = { broker: { sold_via: "broker" as const, broker_id: A, broker_other_name: null }, bp: 1500, share: { partner_id: VIJAY, bp: 5000, way: "they_sold" as const } };
  const d = data({ broker: none, last_year, last_typed: { [A]: 1100 } }, { sold_via: null, broker_id: null });
  const v = open(d);
  assert.deepEqual([v.sold?.broker_id, v.pct, v.pctFrom, v.way, v.partner, v.share], [A, "15", "last_year", "they_sold", VIJAY, "50"]);
  assert.deepEqual(save(d, v), {
    version: 0, seen_broker: { sold_via: null, broker_id: null, broker_other_name: null },
    broker: { sold_via: "broker", broker_id: A, broker_other_name: null, broker_ref: null },
    commission: { pct: "15" }, share: { partner_id: VIJAY, way: "they_sold", pct: "50" },
  });
});

test("a renewal under another broker does not take last year's %; an archived broker or partner is not filled in", () => {
  const last_year = { broker: { sold_via: "broker" as const, broker_id: A, broker_other_name: null }, bp: 1500, share: { partner_id: POOJA, bp: 4000, way: "i_give" as const } };
  const moved = open(data({ broker: { sold_via: "broker", broker_id: B, broker_other_name: null, broker_ref: null }, last_year, last_typed: { [B]: 1200 } }, { broker_id: B }));
  assert.deepEqual([moved.sold?.broker_id, moved.pct, moved.pctFrom], [B, "12", "last_typed"]);
  const d = data({ broker: none, last_year, partnerDetails: [{ id: POOJA, usual_bp: 4000, archived: true }] }, { sold_via: null, broker_id: null });
  const v = openDraft(d, () => false);
  assert.deepEqual([v.sold, v.pct, v.way], [null, "", "only_me"]);
});

test("the sums beside the boxes: 15% of ₹25,580, 40% to Pooja", () => {
  const pc = preview(data(), open(data(), { pct: "15", way: "i_give", partner: POOJA, share: "40" }));
  assert.deepEqual([pc.total, pc.partsTotal, pc.myShare], [383_700, 153_480, 230_220]);
  assert.deepEqual(pc.lines.map((l) => [l.direction, l.left]), [["in", 383_700], ["out", 153_480]]);
});

test("my share in the third choice is kept as the partner's part", () => {
  const d = data();
  const v = open(d, { pct: "15", way: "they_sold", partner: VIJAY, share: "33.33" });
  assert.deepEqual(save(d, v)?.share, { partner_id: VIJAY, way: "they_sold", pct: "66.67" });
  const pc = preview(d, v);
  assert.equal(pc.lines.length, 1);
  assert.equal(pc.lines[0].amount, pc.myShare);
  // Read back, the box shows my share again.
  assert.equal(savedDraft(data({ records: [rec({ holder_partner_id: VIJAY })], shares: [share(VIJAY, 6667)] })).share, "33.33");
});

test("step 3: the same split when the choice flips, and the partner's usual share fills in", () => {
  const v = withPartner(data(), open(data(), { way: "i_give" }), POOJA);
  assert.equal(v.share, "40");
  assert.equal(withWay(v, "they_sold").share, "60");
  assert.equal(withPartner(data(), { ...v, way: "they_sold" }, POOJA).share, "60");
  assert.equal(withPartner({ partnerDetails: [{ id: POOJA, usual_bp: null, archived: false }] }, v, POOJA).share, "");
  assert.equal(withWay({ ...v, outPay: { date: "2026-12-21", amount: null, mode: "upi" } }, "only_me").outPay, null);
});

test("only what changed is sent, and nothing changed sends nothing", () => {
  const d = data({ records: [rec()], shares: [share(POOJA, 4000)] });
  assert.equal(save(d, open(d)), null);
  assert.deepEqual(save(d, open(d, { share: "45" })), { version: 3, seen_broker: { sold_via: "broker", broker_id: A, broker_other_name: null }, share: { partner_id: POOJA, way: "i_give", pct: "45" } });
  assert.equal(save(d, open(d, { way: "only_me" }))?.share, null);
  assert.deepEqual(save(d, open(d, { ref: " SIB/1 " }))?.broker, { sold_via: "broker", broker_id: A, broker_other_name: null, broker_ref: "SIB/1" });
  // Rupees typed over a %.
  assert.deepEqual(save(d, open(d, { mode: "amt", amt: "4,000" }))?.commission, { amount_paise: 400_000 });
});

test("another broker sends the % again, so it is remembered for that broker", () => {
  const d = data({ records: [rec()] });
  const s = save(d, withBroker(d, open(d), { sold_via: "direct", broker_id: null, broker_other_name: null }));
  assert.equal(s?.broker?.sold_via, "direct");
  assert.deepEqual(s?.commission, { pct: "15" });
});

test("what is missing is named", () => {
  const d = data(), noBroker = data({ broker: none }, { sold_via: null, broker_id: null });
  assert.equal(need(noBroker, open(noBroker, { ref: "X1" })), "broker");
  assert.equal(need(d, open(d, { way: "i_give", partner: POOJA, share: "40" })), "commission_first");
  assert.equal(need(d, open(d, { inPay: { date: d.today, amount: null, mode: "bank" } })), "commission_first");
  assert.equal(need(d, open(d, { pct: "150" })), "pct");
  assert.equal(need(d, open(d, { mode: "amt", amt: "abc" })), "amount");
  assert.equal(need(d, open(d, { pct: "15", way: "i_give" })), "partner");
  assert.equal(need(d, open(d, { pct: "15", way: "i_give", partner: POOJA, share: "0" })), "their_share");
  assert.equal(need(d, open(d, { pct: "15", way: "i_give", partner: POOJA, share: "100" })), null);
  assert.equal(need(d, open(d, { pct: "15", way: "they_sold", partner: VIJAY, share: "100" })), "my_share");
  const had = data({ records: [rec()] });
  assert.equal(need(had, open(had, { pct: "" })), "commission");
  // A commission with no broker set is fine: the list says "No broker set".
  assert.deepEqual(save(noBroker, open(noBroker, { pct: "15" }))?.commission, { pct: "15" });
});

test("payments: whole rupees fill in, a typed amount stays, the dates are checked", () => {
  const d = data(), box = { date: "2026-12-21", amount: null, mode: "bank" as const };
  const v = open(d, { pct: "15", way: "i_give", partner: POOJA, share: "40", inPay: box, outPay: { ...box, mode: "upi" } });
  assert.deepEqual(save(d, v)?.payments, [
    { line: "source", amount_paise: 383_700, paid_on: "2026-12-21", mode: "bank" },
    { line: "partner", amount_paise: 153_500, paid_on: "2026-12-21", mode: "upi" }, // ₹1,534.80 is paid as ₹1,535
  ]);
  assert.equal(payAmount({ ...box, amount: "2000" }, 383_700), "2000");
  assert.equal(need(d, { ...v, inPay: { ...box, date: "2026-12-22" } }), "pay_date");
  assert.equal(need(d, { ...v, inPay: { ...box, amount: "" } }), "pay_amount");
  assert.equal(need(d, { ...v, inPay: { ...box, amount: "0" } }), "pay_amount");
});

test("a part payment: the box opens with what is left", () => {
  const d = data({ records: [rec({ frozen_total_paise: 383_700 })], payments: [paid(200_000)] });
  const v = open(d, { inPay: { date: d.today, amount: null, mode: "bank" } });
  assert.equal(save(d, v)?.payments?.[0].amount_paise, 183_700);
});

test("the total fixed by the first payment stays until the commission is typed again", () => {
  const d = data({ records: [rec({ frozen_total_paise: 383_700 })], payments: [paid(383_700)] }, { premium_paise: 3_000_000 });
  assert.equal(preview(d, open(d)).total, 383_700);
  assert.equal(preview(d, open(d, { pct: "10" })).total, 300_000);
});

test("no premium opens in rupees; no start date can be typed, and is sent", () => {
  const d = data({ last_typed: { [A]: 1500 } }, { premium_paise: null, start: null });
  const v = open(d);
  assert.deepEqual([v.mode, v.pct], ["amt", ""]);
  assert.equal(need(d, { ...v, start: "2026-08-01" }), "commission_first");
  assert.deepEqual(save(d, { ...v, amt: "2500", start: "2026-08-01" }), {
    version: 0, seen_broker: { sold_via: "broker", broker_id: A, broker_other_name: null }, commission: { amount_paise: 250_000 }, start_date: "2026-08-01",
  });
  assert.equal(need(d, { ...v, amt: "2500", start: "1900-01-01" }), "start");
});
