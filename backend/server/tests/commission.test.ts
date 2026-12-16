/**
 * shared/commission.ts and shared/commissionBase.ts: the money rules behind Earnings
 * (docs/plans/2026-12-16-broker-commission-earnings.md, sections 5 and 18).
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  allCommissions, checkEdit, checkPayment, findRate, netEarned, partnerRows, periodRange, policyCommission,
  previewRates, stillToCome, summarise, DEFAULT_SETTINGS, type Book, type CommissionRecord, type Partner,
  type PolicyIn, type RateRow, type Share, type Payment,
} from "../../../shared/commission";
import { periodStart, printedPremiumPaise, financialYearStart, addYears } from "../../../shared/commissionBase";

const TODAY = "2026-12-16";
const pol = (id: string, o: Partial<PolicyIn> = {}): PolicyIn => ({
  id, label: id, insurer: "Star", insurance_type: "health", sold_via: "broker", broker_id: "b1",
  broker_other_name: null, premium_paise: 5_600_000, start: "2026-11-01", ...o,
});
const rates: RateRow[] = [
  { row_kind: "broker", broker_id: "b1", type_group: "health", bp: 1500 },
  { row_kind: "direct", broker_id: null, type_group: "health", bp: 1000 },
  { row_kind: "any_other", broker_id: null, type_group: "health", bp: 800 },
  { row_kind: "broker", broker_id: "b1", type_group: "motor", bp: 0 },
];
const partners: Partner[] = [
  { id: "pa", name: "Pooja", kind: "posp", archived: false },
  { id: "pv", name: "Vijay", kind: "agent", archived: false },
];
const rec = (client_id: string, o: Partial<CommissionRecord> = {}): CommissionRecord => ({
  client_id, basis: "rate", bp: null, amount_paise: null, holder_partner_id: null, earned_on: null,
  expected_on: null, written_off_at: null, frozen_total_paise: null, note: null, version: 1, ...o,
});
const share = (id: string, client_id: string, partner_id: string, o: Partial<Share> = {}): Share => ({
  id, client_id, partner_id, part_kind: "percent", bp: 5000, amount_paise: null, written_off_at: null, ...o,
});
const pay = (id: string, client_id: string, share_id: string | null, amount: number): Payment => ({
  id, client_id, share_id, amount_paise: amount, paid_on: "2026-12-05", mode: "upi", reference: null, note: null, bulk_id: null,
});
const book = (o: Partial<Book> = {}): Book => ({
  today: TODAY, settings: { ...DEFAULT_SETTINGS, track_from: "2026-04-01" }, rates, partners,
  policies: [], records: [], shares: [], payments: [], ...o,
});
const one = (b: Book, id: string) => allCommissions(b).find((x) => x.policy.id === id)!;

describe("which rate a policy uses", () => {
  it("broker row, then Direct, then Any other; Not set and empty cells have none", () => {
    assert.equal(findRate(pol("a"), rates)?.bp, 1500);
    assert.equal(findRate(pol("a", { sold_via: "direct", broker_id: null }), rates)?.bp, 1000);
    assert.equal(findRate(pol("a", { broker_id: "b9" }), rates)?.bp, 800, "a broker with no row uses Any other");
    assert.equal(findRate(pol("a", { sold_via: "other", broker_id: null }), rates)?.bp, 800);
    assert.equal(findRate(pol("a", { sold_via: null, broker_id: null }), rates), null);
    assert.equal(findRate(pol("a", { insurance_type: "travel" }), rates), null);
    assert.equal(findRate(pol("a", { insurance_type: "fire" }), rates), null, "fire is in Others, which has no row here");
  });

  it("issues: no broker, no rate, no premium, no date; a 0% cell counts as zero, not as missing", () => {
    const b = book({ policies: [
      pol("nb", { sold_via: null, broker_id: null }), pol("nr", { insurance_type: "travel" }),
      pol("np", { premium_paise: null }), pol("nd", { start: null }), pol("zero", { insurance_type: "motor" }),
    ] });
    assert.equal(one(b, "nb").issue, "needs_broker");
    assert.equal(one(b, "nr").issue, "needs_rate");
    assert.equal(one(b, "np").issue, "needs_premium");
    assert.equal(one(b, "nd").issue, "needs_date");
    assert.equal(one(b, "zero").issue, null);
    assert.equal(one(b, "zero").total, 0);
    assert.equal(one(b, "zero").lines.length, 0);
  });

  it("a hand amount needs no broker and no premium; a hand % follows the premium", () => {
    const b = book({
      policies: [pol("h", { sold_via: null, broker_id: null, premium_paise: null }), pol("p")],
      records: [rec("h", { basis: "amount", amount_paise: 300_000 }), rec("p", { basis: "percent", bp: 2000 })],
    });
    assert.equal(one(b, "h").total, 300_000);
    assert.equal(one(b, "p").total, 1_120_000);
  });
});

describe("lines and my share", () => {
  it("15% of Rs 56,000 shared 50% with a partner agent the broker pays me: one in, one out", () => {
    const b = book({ policies: [pol("m")], records: [rec("m")], shares: [share("s1", "m", "pv")] });
    const pc = one(b, "m");
    assert.equal(pc.total, 840_000);
    assert.equal(pc.myShare, 420_000);
    assert.deepEqual(pc.lines.map((l) => [l.key, l.direction, l.amount]), [["source", "in", 840_000], ["s1", "out", 420_000]]);
    assert.equal(netEarned(pc), pc.myShare);
    assert.equal(pc.via, "agent");
  });

  it("when the partner holds the payout, they give me the total less their part", () => {
    const b = book({ policies: [pol("m")], records: [rec("m", { holder_partner_id: "pv" })], shares: [share("s1", "m", "pv")] });
    const pc = one(b, "m");
    assert.deepEqual(pc.lines.map((l) => [l.key, l.direction, l.from.partner_id, l.amount]), [["source", "in", "pv", 420_000]]);
    assert.equal(netEarned(pc), pc.myShare);
  });

  it("a 50/50 split of an odd total floors each part; the paisa left over is mine", () => {
    const b = book({
      policies: [pol("o")], records: [rec("o", { basis: "amount", amount_paise: 185_175 })],
      shares: [share("x", "o", "pa"), share("y", "o", "pv")],
    });
    const pc = one(b, "o");
    assert.deepEqual(pc.parts.map((x) => x.amount), [92_587, 92_587]);
    assert.equal(pc.myShare, 1);
    assert.equal(pc.issue, null, "an exact 100% split always saves");
    assert.equal(pc.via, "both");
  });

  it("parts above the total read 'needs a look' and are not summed", () => {
    const b = book({ policies: [pol("o")], records: [rec("o", { basis: "amount", amount_paise: 1000 })],
      shares: [share("x", "o", "pa", { part_kind: "amount", bp: null, amount_paise: 2000 })] });
    assert.equal(one(b, "o").issue, "needs_look");
    assert.equal(summarise(allCommissions(b), { broker: null, partner: null, type: null }, { from: null, to: null }).earned.total, 0);
  });
});

describe("status of a line (India date)", () => {
  const st = (o: Partial<Book>, id = "a") => one(book({ policies: [pol(id)], ...o }), id).lines[0];
  it("not due, late (with days), part, received, written off, before tracking", () => {
    assert.equal(st({ policies: [pol("a", { start: "2026-12-01" })] }).status, "not_due");
    const dueToday = st({});
    assert.equal(dueToday.expected, "2026-12-16", "start + 45 days");
    assert.equal(dueToday.status, "not_due", "due today is not late yet");
    assert.equal(st({ policies: [pol("a", { start: "2026-10-01" })] }).status, "late");
    assert.equal(st({ policies: [pol("a", { start: "2026-10-01" })] }).daysLate, 31);
    assert.equal(st({ payments: [pay("p", "a", null, 100)], policies: [pol("a", { start: "2026-12-01" })] }).status, "part");
    assert.equal(st({ payments: [pay("p", "a", null, 840_000)] }).status, "received");
    assert.equal(st({ records: [rec("a", { written_off_at: "2026-12-10", frozen_total_paise: 840_000 })] }).status, "written_off");
    assert.equal(st({ policies: [pol("a", { start: "2025-06-01" })] }).status, "before_tracking");
    assert.equal(st({ policies: [pol("a", { start: "2025-06-01" })], payments: [pay("p", "a", null, 100)] }).status, "late",
      "money recorded on an old line means it is being tracked");
  });
});

describe("freezing", () => {
  it("a frozen total ignores new rates and premium edits; a free one follows them", () => {
    const b = book({ policies: [pol("f"), pol("g")], records: [rec("f", { frozen_total_paise: 840_000 })] });
    const cheaper = rates.map((r) => (r.broker_id === "b1" && r.type_group === "health" ? { ...r, bp: 1000 } : r));
    const b2 = { ...b, rates: cheaper, policies: b.policies.map((p) => ({ ...p, premium_paise: 9_000_000 })) };
    assert.equal(one(b2, "f").total, 840_000);
    assert.equal(one(b2, "g").total, 900_000);
  });
});

describe("the cards add up", () => {
  it("random books: money buckets equal the agreed amounts; earned parts equal the total", () => {
    let seed = 7;
    const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
    for (let run = 0; run < 60; run++) {
      const policies: PolicyIn[] = [], records: CommissionRecord[] = [], shares: Share[] = [], payments: Payment[] = [];
      for (let i = 0; i < 25; i++) {
        const id = `p${i}`;
        const month = String(1 + rnd(12)).padStart(2, "0");
        policies.push(pol(id, {
          start: `${2025 + rnd(2)}-${month}-0${1 + rnd(9)}`,
          sold_via: (["broker", "direct", "other", null] as const)[rnd(4)],
          broker_id: ["b1", "b2"][rnd(2)], premium_paise: rnd(5) === 0 ? null : 100_000 + rnd(9_000_000),
          insurance_type: ["health", "motor", "travel"][rnd(3)],
        }));
        const holder = rnd(4) === 0;
        if (rnd(2)) records.push(rec(id, { holder_partner_id: holder ? "pv" : null, written_off_at: rnd(8) === 0 ? "2026-12-01" : null }));
        if (rnd(2) || holder) shares.push(share(`${id}v`, id, "pv", { bp: 1000 + rnd(4000) }));
        if (rnd(2)) shares.push(share(`${id}a`, id, "pa", { bp: 500 + rnd(3000), written_off_at: rnd(6) === 0 ? "2026-12-02" : null }));
      }
      const b0 = book({ policies, records, shares });
      for (const pc of allCommissions(b0)) {
        for (const l of pc.lines) if (rnd(3) === 0 && l.balance > 1) payments.push(pay(`${l.client_id}-${l.key}`, l.client_id, l.key === "source" ? null : l.key, 1 + rnd(l.balance)));
      }
      const b = { ...b0, payments };
      const all = allCommissions(b);
      const f = { broker: null, partner: null, type: null };
      const s = summarise(all, f, { from: null, to: null });
      const t = s.toCome, g = s.toGive;
      assert.equal(t.received + t.notDue + t.late + t.part + t.beforeTracking + t.writtenOff, t.all, `run ${run} money to come`);
      assert.equal(g.paid + g.owe + g.beforeTracking + g.notPayable, g.all, `run ${run} money to give`);
      assert.equal(s.earned.own + s.earned.posp + s.earned.agent + s.earned.both, s.earned.total, `run ${run} sources`);
      assert.equal(s.howLate.d30 + s.howLate.d60 + s.howLate.d90 + s.howLate.over, t.late, `run ${run} how late`);
      assert.equal(s.byMonth.reduce((a, m) => a + m.amount, 0), s.earned.total);
      // Earned = in less out, less what was given up.
      assert.equal(s.earned.total, t.all - t.writtenOff - (g.all - g.notPayable), `run ${run} earned identity`);
      for (const pc of all) if (!pc.issue) assert.equal(pc.lines.reduce((a, l) => a + (l.direction === "in" ? l.amount : -l.amount), 0), pc.myShare);
      // The period narrows earnings only; money to come stays as of today.
      const fy = summarise(all, f, periodRange("this_fy", TODAY));
      assert.deepEqual(fy.toCome, s.toCome);
      assert.ok(fy.earned.policies <= s.earned.policies);
      // Whole policies: the broker filters split the book exactly.
      const parts = ["b1", "b2", "direct", "other"].map((k) => summarise(all, { ...f, broker: k }, { from: null, to: null }).earned.total);
      assert.equal(parts.reduce((a, x) => a + x, 0), s.earned.total, `run ${run} broker split`);
      // Partners tab equals the "I still owe" card.
      assert.equal(partnerRows(all, partners).reduce((a, r) => a + r.give.owe, 0), g.owe);
      assert.equal(stillToCome(s), t.notDue + t.part + t.late);
    }
  });
});

describe("saving rates: the preview adds up", () => {
  it("every policy lands in exactly one group", () => {
    const b = book({
      policies: [pol("a"), pol("b"), pol("c", { sold_via: null, broker_id: null }), pol("d", { insurance_type: "travel" }), pol("e")],
      records: [rec("a", { frozen_total_paise: 1 }), rec("b", { basis: "amount", amount_paise: 5 })],
    });
    const p = previewRates(b, rates);
    assert.deepEqual(p, { total: 5, followRate: 1, byHand: 1, moneyRecorded: 1, noRate: 1, noBroker: 1 });
  });
});

describe("checks on writes", () => {
  const b = book({ policies: [pol("m")], records: [rec("m")], shares: [share("s1", "m", "pv")], payments: [pay("x", "m", "s1", 200_000)] });
  const before = one(b, "m");
  it("refuses dropping a paid part, cutting below paid, or changing the holder once money is in", () => {
    assert.equal(checkEdit(before, one({ ...b, shares: [] }, "m"))?.error, "LINE_HAS_MONEY");
    assert.equal(checkEdit(before, one({ ...b, shares: [share("s1", "m", "pv", { part_kind: "amount", bp: null, amount_paise: 100_000 })] }, "m"))?.error, "BELOW_PAID");
    assert.equal(checkEdit(before, one({ ...b, records: [rec("m", { holder_partner_id: "pv" })] }, "m"))?.error, "HOLDER_HAS_MONEY");
    assert.equal(checkEdit(before, one({ ...b, shares: [share("s1", "m", "pv", { bp: 6000 })] }, "m")), null);
  });
  it("a payment must fit what is left; no slack", () => {
    assert.equal(checkPayment(before, "s1", 220_000), null);
    assert.equal(checkPayment(before, "s1", 220_001)?.error, "ABOVE_BALANCE");
    assert.equal(checkPayment(before, "nope", 1)?.error, "NO_LINE");
    assert.equal(checkPayment(before, "source", 0)?.error, "BAD_AMOUNT");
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
    assert.deepEqual(periodRange("last_month", "2026-01-10"), { from: "2025-12-01", to: "2025-12-31" });
  });
});

describe("one policy on its own equals the same policy in the book", () => {
  it("policyCommission and allCommissions agree", () => {
    const b = book({ policies: [pol("m")], records: [rec("m")], shares: [share("s1", "m", "pv")] });
    const solo = policyCommission(b.policies[0], b, b.records[0], b.shares, [], new Map(partners.map((p) => [p.id, p])));
    assert.deepEqual(solo, one(b, "m"));
  });
});
