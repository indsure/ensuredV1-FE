/**
 * shared/commission.ts and shared/commissionBase.ts: the money rules behind Earnings
 * (docs/plans/2026-12-16-broker-commission-earnings.md, section 21).
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  allCommissions, brokerKey, brokerRows, cardCannotShow, checkEdit, checkPayment, leftOf, matches, NO_FILTERS, outsidePeriod,
  partnerRows, periodRange, pickPolicies, policyCommission, totals, wholeRupees, DEFAULT_SETTINGS,
  type Book, type CommissionRecord, type Partner, type Payment, type PolicyIn, type Share,
} from "../../../shared/commission";
import { periodStart, printedPremiumPaise, financialYearStart, addYears } from "../../../shared/commissionBase";

const TODAY = "2026-12-21";
const pol = (id: string, o: Partial<PolicyIn> = {}): PolicyIn => ({
  id, label: id, insurer: "Star", insurance_type: "health", sold_via: "broker", broker_id: "b1",
  broker_other_name: null, premium_paise: 5_600_000, start: "2026-12-01", ...o,
});
const partners: Partner[] = [
  { id: "pa", name: "Pooja", kind: "posp", archived: false },
  { id: "pv", name: "Vijay", kind: "agent", archived: false },
];
/** 15% unless told otherwise. */
const rec = (client_id: string, o: Partial<CommissionRecord> = {}): CommissionRecord => ({
  client_id, basis: "percent", bp: 1500, amount_paise: null, holder_partner_id: null, earned_on: null,
  expected_on: null, written_off_at: null, frozen_total_paise: null, note: null, version: 1, ...o,
});
const rupees = (client_id: string, amount_paise: number, o: Partial<CommissionRecord> = {}) =>
  rec(client_id, { basis: "amount", bp: null, amount_paise, ...o });
const share = (id: string, client_id: string, partner_id: string, o: Partial<Share> = {}): Share => ({
  id, client_id, partner_id, part_kind: "percent", bp: 5000, amount_paise: null, written_off_at: null, ...o,
});
const pay = (id: string, client_id: string, share_id: string | null, amount: number, paid_on = "2026-12-05"): Payment => ({
  id, client_id, share_id, amount_paise: amount, paid_on, mode: "upi", reference: null, note: null, bulk_id: null,
});
const book = (o: Partial<Book> = {}): Book => ({
  today: TODAY, settings: { ...DEFAULT_SETTINGS }, partners, policies: [], records: [], shares: [], payments: [], ...o,
});
const one = (b: Book, id: string) => allCommissions(b).find((x) => x.policy.id === id)!;
const ALL = { from: null, to: null };

describe("a commission counts only once the advisor saved one", () => {
  it("nothing typed = not added, never a zero; typed 0 = a commission of zero", () => {
    const b = book({
      policies: [pol("no"), pol("empty"), pol("zero"), pol("noprem", { premium_paise: null })],
      records: [rec("empty", { basis: "rate", bp: null }), rupees("zero", 0), rec("noprem")],
    });
    assert.equal(one(b, "no").issue, "not_added");
    assert.equal(one(b, "empty").issue, "not_added", "a record with nothing typed is still not a commission");
    assert.equal(one(b, "noprem").issue, "needs_premium");
    assert.equal(one(b, "zero").issue, null);
    assert.equal(one(b, "zero").lines.length, 0);
    const t = totals(allCommissions(b));
    assert.deepEqual([t.policies, t.withCommission, t.noCommission, t.myShare], [4, 1, 3, 0]);
  });
  it("rates still in the database are never counted (R1)", () => {
    const b = { ...book({ policies: [pol("a")] }), rates: [{ row_kind: "broker", broker_id: "b1", type_group: "health", bp: 1500 }] };
    assert.equal(one(b, "a").issue, "not_added");
  });
  it("rupees need no broker and no premium; a % follows the premium until money moves", () => {
    const b = book({
      policies: [pol("h", { sold_via: null, broker_id: null, premium_paise: null }), pol("p"), pol("f", { premium_paise: 9_000_000 })],
      records: [rupees("h", 300_000), rec("p", { bp: 2000 }), rec("f", { frozen_total_paise: 840_000 })],
    });
    assert.equal(one(b, "h").total, 300_000);
    assert.equal(one(b, "p").total, 1_120_000);
    assert.equal(one(b, "f").total, 840_000, "fixed by the first payment: the new premium does not change it");
  });
  it("a commission of 0 with a partner on it still works out (the broker paid nothing)", () => {
    const pc = one(book({ policies: [pol("m")], records: [rupees("m", 0)], shares: [share("s", "m", "pa")] }), "m");
    assert.deepEqual([pc.issue, pc.total, pc.myShare, pc.lines.length, pc.way], [null, 0, 0, 0, "i_give"]);
  });
});

describe("the three ways in step 3", () => {
  it("only me: all of it is mine", () => {
    const pc = one(book({ policies: [pol("m")], records: [rec("m")] }), "m");
    assert.deepEqual([pc.way, pc.total, pc.myShare, pc.toGet, pc.owe], ["only_me", 840_000, 840_000, 840_000, 0]);
  });
  it("I give a partner a share: the broker pays me all, I owe them their part", () => {
    const pc = one(book({ policies: [pol("m")], records: [rec("m")], shares: [share("s1", "m", "pa", { bp: 4000 })] }), "m");
    assert.deepEqual(pc.lines.map((l) => [l.key, l.direction, l.amount, l.status]), [["source", "in", 840_000, "waiting"], ["s1", "out", 336_000, "waiting"]]);
    assert.deepEqual([pc.way, pc.myShare, pc.toGet, pc.owe], ["i_give", 504_000, 840_000, 336_000]);
  });
  it("a partner sold it: they give me the total less their part, and I owe nothing", () => {
    const pc = one(book({ policies: [pol("m")], records: [rec("m", { holder_partner_id: "pv" })], shares: [share("s1", "m", "pv", { bp: 6000 })] }), "m");
    assert.deepEqual(pc.lines.map((l) => [l.key, l.from.partner_id, l.amount]), [["source", "pv", 336_000]]);
    assert.deepEqual([pc.way, pc.myShare, pc.toGet, pc.owe], ["they_sold", 336_000, 336_000, 0]);
    const t = totals([pc]);
    assert.equal(t.toGetFromPartners, 336_000, "said apart, so nobody chases the broker for it");
  });
  it("an odd total: the part is floored, the paisa left over is mine, and shown rupees add up", () => {
    const pc = one(book({ policies: [pol("o")], records: [rupees("o", 185_175)], shares: [share("x", "o", "pa")] }), "o");
    assert.deepEqual([pc.partsTotal, pc.myShare], [92_587, 92_588]);
    assert.deepEqual(wholeRupees(pc.total, pc.partsTotal), { total: 1852, partner: 926, mine: 926 });
    // 40% of ₹305.80 is ₹122.32: the partner pays me ₹122, so my share must not read ₹123.
    assert.deepEqual(wholeRupees(30_580, 18_348, true), { total: 306, partner: 184, mine: 122 });
    for (let t = 0; t < 3000; t++) {
      for (const theySold of [false, true]) {
        const w = wholeRupees(t, Math.floor(t * 0.37), theySold);
        assert.equal(w.partner + w.mine, w.total);
        assert.ok(w.mine >= 0 && w.partner >= 0);
      }
    }
  });
  it("old rupee parts above the total read 'needs a look' and are not summed", () => {
    const b = book({ policies: [pol("o")], records: [rupees("o", 1000)], shares: [share("x", "o", "pa", { part_kind: "amount", bp: null, amount_paise: 2000 })] });
    assert.equal(one(b, "o").issue, "needs_look");
    assert.equal(totals(allCommissions(b)).myShare, 0);
  });
});

describe("status of the money (India date, late after 60 days)", () => {
  const line = (o: Partial<Book>, k = 0) => one(book({ policies: [pol("a")], records: [rec("a")], ...o }), "a").lines[k];
  it("waiting, late with days, part, received; the 60th day itself is not late", () => {
    assert.equal(line({}).status, "waiting");
    assert.equal(line({ policies: [pol("a", { start: "2026-10-22" })] }).status, "waiting", "22 Oct + 60 days = today");
    const late = line({ policies: [pol("a", { start: "2026-10-03" })] });
    assert.deepEqual([late.status, late.daysLate], ["late", 19]);
    assert.equal(line({ payments: [pay("p", "a", null, 100_000)] }).status, "part");
    const got = line({ payments: [pay("p", "a", null, 400_000, "2026-12-02"), pay("q", "a", null, 440_000, "2026-12-10")] });
    assert.deepEqual([got.status, got.left, got.lastPaidOn], ["received", 0, "2026-12-10"]);
  });
  it("part paid and past the day = late, with both facts (P3)", () => {
    const l = line({ policies: [pol("a", { start: "2026-09-12" })], payments: [pay("p", "a", null, 200_000)] });
    assert.deepEqual([l.status, l.daysLate, l.paid, l.left], ["late", 40, 200_000, 640_000]);
  });
  it("the advisor's own number of days; the old 'track from' date changes nothing", () => {
    const policies = [pol("a", { start: "2026-11-05" })];
    assert.equal(line({ policies }).status, "waiting");
    assert.equal(line({ policies, settings: { ...DEFAULT_SETTINGS, expected_days: 30 } }).daysLate, 16);
    assert.equal(line({ policies: [pol("a", { start: "2025-06-01" })], settings: { ...DEFAULT_SETTINGS, track_from: "2026-04-01" } }).status, "late");
  });
  it("no start date: money can still be recorded, and it is never late", () => {
    const policies = [pol("a", { start: null })];
    const l = line({ policies });
    assert.deepEqual([l.status, l.amount], ["waiting", 840_000]);
    assert.equal(line({ policies, records: [rec("a", { earned_on: "2026-08-01" })] }).status, "late", "the date typed on the card is used");
    assert.equal(line({ policies: [pol("a", { start: "2026-12-01" })], records: [rec("a", { earned_on: "2026-01-01" })] }).status, "waiting", "the policy's own date wins");
  });
  it("to a partner: waiting for the broker, pay now, paid; paying early is allowed (P4)", () => {
    const shares = [share("s", "a", "pa", { bp: 4000 })];
    assert.equal(line({ shares }, 1).status, "waiting");
    assert.equal(line({ shares, payments: [pay("p", "a", null, 840_000)] }, 1).status, "pay_now");
    assert.equal(line({ shares, payments: [pay("p", "a", "s", 336_000)] }, 1).status, "paid");
    assert.equal(line({ shares, payments: [pay("p", "a", null, 1000)] }, 1).status, "waiting", "part of the broker's money is not all of it");
  });
  it("a gap under one rupee is settled; a whole rupee is not", () => {
    assert.equal(leftOf(185_185, 185_100), 0);
    assert.equal(leftOf(185_200, 185_100), 100);
    assert.equal(leftOf(50, 0), 50, "nothing paid is never settled");
    assert.equal(leftOf(100, 250), 0, "paid more than agreed leaves nothing, not a minus");
  });
  it("written off before the redesign: nothing more to get", () => {
    const pc = one(book({ policies: [pol("a")], records: [rec("a", { written_off_at: "2026-12-10", frozen_total_paise: 840_000 })] }), "a");
    assert.deepEqual([pc.lines[0].status, pc.toGet, pc.moneyRecorded], ["written_off", 0, true]);
    assert.equal(cardCannotShow(pc.record, []), true);
  });
});

describe("the totals match the list", () => {
  it("random books: every filter and period", () => {
    let seed = 7;
    const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
    for (let run = 0; run < 40; run++) {
      const b = book();
      for (let i = 0; i < 30; i++) {
        const id = `p${i}`;
        b.policies.push(pol(id, {
          start: rnd(9) === 0 ? null : `${2025 + rnd(2)}-${String(1 + rnd(12)).padStart(2, "0")}-0${1 + rnd(9)}`,
          sold_via: (["broker", "broker", "direct", null] as const)[rnd(4)], broker_id: ["b1", "b2"][rnd(2)],
          premium_paise: 100_000 + rnd(9_000_000),
        }));
        if (rnd(5) === 0) continue;
        const sold = rnd(4) === 0;
        b.records.push(rec(id, { bp: 100 + rnd(3000), holder_partner_id: sold ? "pv" : null }));
        if (sold) b.shares.push(share(`${id}v`, id, "pv", { bp: 1000 + rnd(8000) }));
        else if (rnd(2)) b.shares.push(share(`${id}a`, id, rnd(2) ? "pa" : "pv", { bp: 500 + rnd(9500) }));
      }
      for (const pc of allCommissions(b)) for (const l of pc.lines) {
        if (rnd(3)) b.payments.push(pay(`${l.client_id}-${l.key}`, l.client_id, l.key === "source" ? null : l.key, rnd(2) ? l.amount : 1 + rnd(l.amount)));
      }
      const all = allCommissions(b);
      const t = totals(all);
      for (const pc of all) if (!pc.issue) {
        assert.equal(pc.lines.reduce((a, l) => a + (l.direction === "in" ? l.amount : -l.amount), 0), pc.myShare, "in minus out = my share");
        for (const l of pc.lines) assert.ok(l.left === 0 || l.left === l.amount - l.paid);
      }
      // The broker filter splits the book exactly, with nothing lost and nothing twice.
      const by = ["b1", "b2", "direct", "other", "not_set"].map((k) => totals(pickPolicies(all, { ...NO_FILTERS, broker: k }, ALL)));
      for (const k of ["policies", "myShare", "toGet", "owe", "toGetFromPartners"] as const) {
        assert.equal(by.reduce((a, x) => a + x[k], 0), t[k], `run ${run} brokers ${k}`);
      }
      // The money filters pick exactly the policies the totals count.
      assert.equal(pickPolicies(all, { ...NO_FILTERS, money: "to_get" }, ALL).length, t.toGetPolicies);
      assert.equal(pickPolicies(all, { ...NO_FILTERS, money: "owe" }, ALL).length, t.owePolicies);
      assert.equal(pickPolicies(all, { ...NO_FILTERS, money: "none" }, ALL).length, t.noCommission);
      // Setup page (all years) = the list under All time.
      const p = partnerRows(all, partners);
      assert.equal(p.reduce((a, r) => a + r.give.owe, 0), t.owe);
      assert.equal(p.reduce((a, r) => a + r.get.toGet, 0), t.toGetFromPartners);
      assert.equal(Array.from(brokerRows(all).values()).reduce((a, r) => a + r.toGet, 0), t.toGet - t.toGetFromPartners);
      for (const r of p) assert.ok(r.give.ready <= r.give.owe);
      // This year + last year + older + no date = everything still open (P2: nothing hides).
      const range = periodRange("this_fy", TODAY);
      const now = totals(pickPolicies(all, NO_FILTERS, range)), older = outsidePeriod(all, NO_FILTERS, range);
      const undated = totals(all.filter((x) => !x.start));
      assert.equal(now.toGet + older.toGet + undated.toGet, t.toGet, `run ${run} older dues`);
      assert.equal(now.owe + older.owe + undated.owe, t.owe);
      assert.equal(older.noStart, undated.policies);
      // A custom period, any length or open on one side: money outside it is still told, before and after.
      for (const c of [{ from: "2020-01-01", to: "2026-06-30" }, { from: null, to: "2026-06-30" }, { from: "2026-06-30", to: null }]) {
        const inside = totals(pickPolicies(all, NO_FILTERS, c)), out = outsidePeriod(all, NO_FILTERS, c, true);
        assert.equal(inside.toGet + out.toGet + undated.toGet, t.toGet, `run ${run} custom dues`);
        assert.equal(inside.owe + out.owe + undated.owe, t.owe);
        assert.equal(out.noStart, undated.policies);
      }
    }
  });
  it("newest start first; a policy with no start date only under All time", () => {
    const all = allCommissions(book({ policies: [pol("old", { start: "2026-05-01" }), pol("none", { start: null }), pol("new")] }));
    assert.deepEqual(pickPolicies(all, NO_FILTERS, ALL).map((x) => x.policy.id), ["new", "old", "none"]);
    assert.deepEqual(pickPolicies(all, NO_FILTERS, periodRange("this_fy", TODAY)).map((x) => x.policy.id), ["new", "old"]);
  });
  it("'Only me' leaves out policies with no commission; a policy's broker key", () => {
    const all = allCommissions(book({ policies: [pol("a"), pol("b")], records: [rec("a")] }));
    assert.deepEqual(all.filter((x) => matches(x, { ...NO_FILTERS, partner: "only_me" })).map((x) => x.policy.id), ["a"]);
    assert.equal(brokerKey(pol("x", { sold_via: null, broker_id: null })), "not_set");
    assert.equal(brokerKey(pol("x", { sold_via: "direct", broker_id: null })), "direct");
  });
  it("periods: April to March, months across a year end", () => {
    assert.deepEqual(periodRange("this_fy", TODAY), { from: "2026-04-01", to: "2027-03-31" });
    assert.deepEqual(periodRange("last_fy", "2027-02-10"), { from: "2025-04-01", to: "2026-03-31" });
    assert.deepEqual(periodRange("this_month", TODAY), { from: "2026-12-01", to: "2026-12-31" });
    assert.deepEqual(periodRange("last_month", "2026-01-10"), { from: "2025-12-01", to: "2025-12-31" });
    assert.deepEqual(periodRange("all", TODAY), ALL);
  });
});

describe("checks on writes", () => {
  const b = book({
    policies: [pol("m")], records: [rec("m")], shares: [share("s1", "m", "pv")],
    payments: [pay("x", "m", "s1", 200_000), pay("y", "m", null, 840_000)],
  });
  const before = one(b, "m");
  const edit = (o: Partial<Book>, yes = false) => checkEdit(before, one({ ...b, ...o }, "m"), yes);
  it("a partner already paid cannot be dropped or swapped, even after a yes", () => {
    assert.equal(edit({ shares: [] })?.error, "LINE_HAS_MONEY");
    assert.equal(edit({ shares: [] }, true)?.error, "LINE_HAS_MONEY");
    assert.equal(edit({ shares: [share("s2", "m", "pa")] })?.error, "LINE_HAS_MONEY");
    assert.equal(edit({ records: [rec("m", { holder_partner_id: "pv" })] }, true)?.error, "HOLDER_HAS_MONEY");
  });
  it("cutting below what is paid asks first; raising never asks", () => {
    const less = edit({ records: [rupees("m", 700_000)] });
    assert.deepEqual([less?.error, less?.confirm], ["BELOW_PAID", true]);
    assert.equal(edit({ records: [rupees("m", 700_000)] }, true), null);
    assert.equal(edit({ shares: [share("s1", "m", "pv", { bp: 1000 })] })?.error, "BELOW_PAID");
    assert.equal(edit({ shares: [share("s1", "m", "pv", { bp: 6000 })] }), null);
  });
  it("a partner can be added after the broker paid", () => {
    const only = book({ policies: [pol("m")], records: [rec("m")], payments: [pay("y", "m", null, 840_000)] });
    assert.equal(checkEdit(one(only, "m"), one({ ...only, shares: [share("s", "m", "pa")] }, "m")), null);
  });
  it("a payment above what is left asks first; rounding up to the rupee does not", () => {
    assert.equal(checkPayment(before, "s1", 220_000), null);
    assert.equal(checkPayment(before, "s1", 220_099), null);
    const over = checkPayment(before, "s1", 220_100);
    assert.deepEqual([over?.error, over?.confirm], ["ABOVE_BALANCE", true]);
    assert.equal(checkPayment(before, "s1", 220_100, true), null);
    assert.equal(checkPayment(before, "nope", 1)?.error, "NO_LINE");
    for (const bad of [0, -5, 1.5, "100", null, NaN, 1e13]) assert.equal(checkPayment(before, "source", bad, true)?.error, "BAD_AMOUNT");
    assert.equal(checkPayment(one(book({ policies: [pol("n")] }), "n"), "source", 100)?.error, "NO_COMMISSION");
  });
  it("what the card cannot show is never saved over", () => {
    assert.equal(cardCannotShow(rec("m"), [share("s", "m", "pa")]), false);
    assert.equal(cardCannotShow(null, []), false);
    assert.equal(cardCannotShow(rec("m"), [share("s", "m", "pa"), share("t", "m", "pv")]), true);
    assert.equal(cardCannotShow(rec("m"), [share("s", "m", "pa", { part_kind: "amount", bp: null, amount_paise: 5 })]), true);
    assert.equal(cardCannotShow(rec("m", { holder_partner_id: "pv" }), [share("s", "m", "pa")]), true);
  });
});

describe("the base: premium and start date per type", () => {
  it("premium printed, time-free, in paise", () => {
    assert.equal(printedPremiumPaise({ insurance_type: "health", h_premium: { amount: 24680, frequency: "annual" } }), 2_468_000);
    assert.equal(printedPremiumPaise({ insurance_type: "health", h_premium: { amount: 2000, frequency: "monthly" } }), 2_400_000);
    assert.equal(printedPremiumPaise({ insurance_type: "motor", x_premium: "₹ 18,000.50" }), 1_800_050);
    assert.equal(printedPremiumPaise({ insurance_type: "travel", x_premium: 3000 }), 300_000);
    assert.equal(printedPremiumPaise({ insurance_type: "life", x_premium: 5000, x_freq: "monthly" }), 6_000_000);
    assert.equal(printedPremiumPaise({ insurance_type: "life", x_premium: 5000 }), null, "no frequency, no yearly figure: not guessed");
    assert.equal(printedPremiumPaise({ insurance_type: "term", x_premium: 5000, x_annual: 58000 }), 5_800_000);
    assert.equal(printedPremiumPaise({ insurance_type: "life", x_premium: 500000, x_freq: "single" }), 50_000_000);
    assert.equal(printedPremiumPaise({ insurance_type: "motor" }), null);
  });
  it("start date from the field each type stores; health from the cover end and years", () => {
    assert.equal(periodStart({ insurance_type: "motor", x_policy_start: "2026-03-05" }), "2026-03-05");
    assert.equal(periodStart({ insurance_type: "travel", x_trip_start: "2026-05-01T00:00:00Z" }), "2026-05-01");
    assert.equal(periodStart({ insurance_type: "life", x_start: "2019-07-10" }), "2019-07-10");
    assert.equal(periodStart({ insurance_type: "health", h_expiry: "2027-01-03", h_tenure: 1 }), "2026-01-04");
    assert.equal(periodStart({ insurance_type: "health", h_expiry: "2028-03-31", h_tenure: 2 }), "2026-04-01");
    assert.equal(periodStart({ insurance_type: "health", expiry_date: "2027-01-03" }), "2026-01-04", "no years stated: one year");
    assert.equal(periodStart({ insurance_type: "fire" }), null);
    assert.equal(periodStart({ insurance_type: "motor", x_policy_start: "2026-02-30" }), null, "not a real date");
  });
  it("financial year and leap days", () => {
    assert.equal(financialYearStart("2026-12-16"), "2026-04-01");
    assert.equal(financialYearStart("2027-02-01"), "2026-04-01");
    assert.equal(addYears("2028-02-29", -1), "2027-02-28");
  });
});

describe("one policy on its own equals the same policy in the book", () => {
  it("policyCommission and allCommissions agree", () => {
    const b = book({ policies: [pol("m")], records: [rec("m")], shares: [share("s1", "m", "pv")] });
    const solo = policyCommission(b.policies[0], b, b.records[0], b.shares, [], new Map(partners.map((p) => [p.id, p])));
    assert.deepEqual(solo, one(b, "m"));
  });
});
