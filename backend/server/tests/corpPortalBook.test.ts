/**
 * IndSure Commercial: two people saving at once, what each role may save, and the money in the reports.
 * The portal's own code runs on its fictional demo records. No database, no browser.
 */
import { before, test } from "node:test";
import assert from "node:assert/strict";
import { portal } from "./helpers/corpPortal";
import { applyPatch, diffBook, premiumNames, refusal, same, validPatch } from "../services/corpBook";

let P: any, base: any;
const edit = (fn: (d: any) => void, from = base) => { const d = structuredClone(from); fn(d); return d; };
const confirmed = (d: any) => d.terms.filter((t: any) => t.status === "confirmed" && !t.cancelled);
before(async () => { P = await portal(); base = P.data.seed(); });

// ---------------------------------------------------------------- saving only what changed
test("the changes, put on the old book, give the new book, and browser and server agree on them", () => {
  const next = edit((d) => { d.customers[0].city = "Pune"; d.policies.splice(1, 1); d.audit.push({ id: "A999", at: "2026-12-23T10:00:00", action: "x" }); d.settings = { ...d.settings, balanceThresholdPct: 12 }; d.team[0].code = "NEW1"; delete d.inbox; d.fx[0].versions = []; });
  const p = P.merge.diffBook(base, next);
  assert.ok(validPatch(JSON.parse(JSON.stringify(p))));
  assert.ok(P.merge.same(P.merge.applyPatch(base, p), next));
  assert.ok(P.merge.same(applyPatch(base, JSON.parse(JSON.stringify(p))), next));
  assert.ok(P.merge.isEmptyPatch(P.merge.diffBook(base, structuredClone(base))));
  assert.deepEqual(diffBook(base, structuredClone(base)), { set: {}, drop: [], rows: {} });
});
test("one changed policy sends one policy, not the whole book", () => {
  const p = P.merge.diffBook(base, edit((d) => { d.terms[0].values.sumInsured = 1; }));
  assert.deepEqual(Object.keys(p.rows), ["terms"]);
  assert.equal(p.rows.terms.up.length, 1);
});
test("a broken or hostile list of changes is not accepted", () => {
  for (const x of [null, {}, { set: {}, drop: [], rows: { policies: { up: [{}], del: [] } } }, { set: JSON.parse('{"__proto__":{}}'), drop: [], rows: {} }, { set: {}, drop: "x", rows: {} }]) assert.ok(!validPatch(x));
  assert.ok(same({ a: 1, b: undefined }, { a: 1 }) && !same({ a: 1 }, { a: 1, b: 2 }) && !same([1], { 0: 1 }));
});

// ---------------------------------------------------------------- two people at once
const merge = (mine: any, theirs: any) => {
  const r = P.merge.mergeBooks(base, mine, theirs), d = r.book;
  // Whatever happened, nothing points at a record that is not there.
  const has = (l: any[]) => new Set(l.map((x) => x.id));
  const pols = has(d.policies), custs = has(d.customers), ins = has(d.insurers), terms = has(d.terms);
  for (const [l, k] of [["policies", "id"], ["terms", "id"], ["customers", "id"], ["documents", "id"], ["customers", "code"], ["policies", "controlNo"]]) assert.equal(new Set(d[l].map((x: any) => x[k])).size, d[l].length, `${l} ${k} repeats`);
  for (const p of d.policies) { assert.ok(custs.has(p.customerId)); assert.ok(ins.has(p.insurerId)); assert.ok(p.termIds.length && p.termIds.every((x: string) => terms.has(x))); }
  for (const t of d.terms) assert.ok(pols.has(t.policyId));
  for (const x of d.documents) assert.ok(!x.policyId || pols.has(x.policyId));
  return r;
};
test("changes to different records, and to different fields of one record, are both kept", () => {
  const [t0] = confirmed(base);
  const mine = edit((d) => { d.customers[0].city = "Pune"; d.terms.find((t: any) => t.id === t0.id).receipts.push({ id: "R-mine", amount: 5 }); });
  const theirs = edit((d) => { d.customers[0].phone = "1234"; d.customers[1].city = "Surat"; d.terms.find((t: any) => t.id === t0.id).receipts.push({ id: "R-theirs", amount: 7 }); });
  const { book, lost } = merge(mine, theirs);
  assert.deepEqual(lost, []);
  assert.equal(book.customers[0].city, "Pune"); assert.equal(book.customers[0].phone, "1234"); assert.equal(book.customers[1].city, "Surat");
  const ids = book.terms.find((t: any) => t.id === t0.id).receipts.map((r: any) => r.id);
  assert.ok(ids.includes("R-mine") && ids.includes("R-theirs"));
});
test("the same field changed by both keeps the one already saved, and says what was not kept", () => {
  const { book, lost } = merge(edit((d) => { d.customers[0].city = "Pune"; }), edit((d) => { d.customers[0].city = "Surat"; }));
  assert.equal(book.customers[0].city, "Surat");
  assert.equal(lost.length, 1); assert.equal(lost[0].what, "City"); assert.equal(lost[0].yours, "Pune"); assert.ok(lost[0].where.includes(base.customers[0].name));
});
test("premium figures are never a mix of two people's", () => {
  const id = confirmed(base)[0].id, at = (d: any) => d.terms.find((t: any) => t.id === id).values;
  const { book, lost } = merge(edit((d) => { at(d).grossPremium = 100; at(d).netPremium = 118; }), edit((d) => { at(d).gst = 50; at(d).netPremium = 999; }));
  assert.equal(at(book).netPremium, 999); assert.equal(at(book).grossPremium, at(base).grossPremium); assert.equal(at(book).gst, 50);
  assert.ok(lost.length > 0);
});
test("both add a customer: both stay, with different codes, and the history follows", () => {
  const add = (id: string, name: string) => edit((d) => { const code = P.merge.nextCustomerCode(d); d.customers.push({ ...d.customers[0], id, name, code }); d.audit.push({ id: "A" + id, at: "2026-12-23T10:00:00", customerId: id, detail: `${name} (${code})` }); });
  const { book } = merge(add("C-m", "Mine"), add("C-t", "Theirs"));
  const m = book.customers.find((c: any) => c.id === "C-m"), t = book.customers.find((c: any) => c.id === "C-t");
  assert.notEqual(m.code, t.code);
  assert.ok(book.audit.find((a: any) => a.id === "AC-m").detail.includes(m.code) && book.audit.find((a: any) => a.id === "AC-t").detail.includes(t.code));
});
test("deleted by one, changed by the other: nothing is left hanging and it is said", () => {
  const p = base.policies.find((x: any) => confirmed(base).some((t: any) => t.policyId === x.id)), tid = p.termIds.at(-1);
  const del = (d: any) => { d.policies = d.policies.filter((x: any) => x.id !== p.id); d.terms = d.terms.filter((t: any) => t.policyId !== p.id); d.documents = d.documents.filter((x: any) => x.policyId !== p.id); };
  const work = (d: any) => { d.terms.find((t: any) => t.id === tid).endorsements.push({ id: "E-new", no: "1" }); };
  const a = merge(edit(del), edit(work)); assert.ok(a.lost.length); assert.ok(a.book.terms.find((t: any) => t.id === tid)?.endorsements.some((e: any) => e.id === "E-new"));
  const b = merge(edit(work), edit(del)); assert.ok(b.lost.length); assert.ok(!b.book.policies.some((x: any) => x.id === p.id));
  // They delete the customer while I add a policy to it: the customer comes back.
  const lone = base.customers.find((c: any) => !base.policies.some((x: any) => x.customerId === c.id)) || base.customers.at(-1);
  const c = merge(edit((d) => { d.policies.push({ ...p, id: "P-new", controlNo: "CN-9999", customerId: lone.id, termIds: ["T-new"] }); d.terms.push({ ...confirmed(base)[0], id: "T-new", policyId: "P-new", prevTermId: null }); }),
    edit((d) => { d.customers = d.customers.filter((x: any) => x.id !== lone.id); for (const x of d.policies.filter((y: any) => y.customerId === lone.id)) x.customerId = d.customers[0].id; }));
  assert.ok(c.book.customers.some((x: any) => x.id === lone.id));
});
test("both renew the same policy: one renewal, and the second person is told", () => {
  const t = confirmed(base).find((x: any) => !x.nextTermId && base.policies.find((p: any) => p.id === x.policyId).termIds.at(-1) === x.id && !base.terms.some((y: any) => y.prevTermId === x.id));
  const renew = (id: string) => edit((d) => { d.terms.push({ ...structuredClone(t), id, status: "draft", prevTermId: t.id, termNo: t.termNo + 1, receipts: [], endorsements: [] }); d.policies.find((p: any) => p.id === t.policyId).termIds.push(id); });
  const { book, lost } = merge(renew("T-m"), renew("T-t"));
  assert.deepEqual(book.terms.filter((x: any) => x.prevTermId === t.id).map((x: any) => x.id), ["T-t"]);
  assert.ok(lost.some((l: any) => l.what === "Renewal"));
});
test("300 pairs of random changes: always sound, and nothing changed by only one person is lost", () => {
  let n = 7; const rnd = (k: number) => { n = (n * 1103515245 + 12345) & 0x7fffffff; return n % k; };
  for (let i = 0; i < 300; i++) {
    const act = (who: string) => edit((d) => { for (let k = 0; k <= rnd(4); k++) {
      const c = d.customers[rnd(d.customers.length)], t = d.terms[rnd(d.terms.length)];
      [() => { c.city = who + rnd(3); }, () => { c.phone = who + rnd(3); }, () => { t.values.remarks = who + rnd(3); }, () => { t.receipts.push({ id: `R${who}${i}${k}`, amount: 1 }); },
        () => { d.policies = d.policies.filter((p: any) => p.id !== t.policyId); d.documents = d.documents.filter((x: any) => x.policyId !== t.policyId); d.terms = d.terms.filter((x: any) => x.policyId !== t.policyId); }][rnd(5)]();
    } });
    const mine = act("m"), theirs = act("t"), { book } = merge(mine, theirs);
    for (const c of base.customers) for (const f of ["city", "phone"]) {
      const g = (d: any) => d.customers.find((x: any) => x.id === c.id)[f];
      if (g(mine) !== c[f] && g(theirs) === c[f]) assert.equal(g(book), g(mine));
      if (g(theirs) !== c[f]) assert.equal(g(book), g(theirs));
    }
  }
});
test("two windows never give out the same id", () => {
  const seen = new Set(); let last = 0;
  for (let i = 0; i < 5000; i++) { const x = P.merge.freshSeq(); assert.ok(x > last && Number.isSafeInteger(x) && !seen.has(x)); seen.add(x); last = x; }
});

// ---------------------------------------------------------------- roles
const role = (k: string) => P.access.DEFAULT_ROLES.find((r: any) => r.key === k);
const says = (k: string | { key: string; actions: string[] }, fn: (d: any) => void, from = base) => refusal(from, diffBook(from, edit(fn, from)), typeof k === "string" ? role(k) : k);
test("the server refuses what the screen hides", () => {
  const t = confirmed(base)[0], T = (d: any) => d.terms.find((x: any) => x.id === t.id);
  const no: [string, (d: any) => void][] = [
    ["ops", (d) => { d.fx[0].versions = [{ v: 1, rate: 1 }]; }], ["ops", (d) => { d.settings = { ...d.settings, balanceThresholdPct: 1 }; }], ["ops", (d) => { d.team.pop(); }], ["ops", (d) => { d.audit = d.audit.slice(1); }],
    ["ops", (d) => { d.audit[0].detail = "changed"; }], ["ops", (d) => { d.policies = d.policies.filter((p: any) => p.id !== t.policyId); d.terms = d.terms.filter((x: any) => x.policyId !== t.policyId); }], ["ops", (d) => { d.snapshots = [{ id: "S1" }]; }],
    ["ops", (d) => { T(d).status = "draft"; }], ["accounts", (d) => { T(d).values.grossPremium = 1; }], ["accounts", (d) => { T(d).cancelled = true; T(d).cancellation = { date: "2026-10-01" }; }], ["accounts", (d) => { d.customers[0].name = "Other"; }],
    ["accounts", (d) => { d.customers.push({ id: "C-x" }); }], ["accounts", (d) => { d.policies[0].customerId = d.customers[1].id === d.policies[0].customerId ? d.customers[0].id : d.customers[1].id; }], ["readonly", (d) => { T(d).receipts.push({ id: "R9" }); }],
    ["accounts", (d) => { d.insurers.push({ id: "I9", branches: [] }); }], ["accounts", (d) => { d.madeUp = [1]; }],
  ];
  no.forEach(([k, fn], i) => assert.match(says(k, fn) || "", /^Your role cannot /, `${k} ${i}`));
  assert.match(refusal(base, diffBook(base, edit((d) => { d.fx = []; })), null) || "", /cannot/);
});
test("and allows what the role does have, and everything to an Admin", () => {
  const t = confirmed(base)[0], T = (d: any) => d.terms.find((x: any) => x.id === t.id);
  const line = (d: any) => { d.audit.push({ id: "A-n", at: "2026-12-23T10:00:00", action: "x" }); d.seq = (d.seq || 0) + 1; };
  assert.equal(says("ops", (d) => { T(d).cancelled = true; T(d).cancellation = { date: "2026-10-01" }; line(d); }), null);
  assert.equal(says("ops", (d) => { T(d).values.sumInsured = 5; T(d).endorsements.push({ id: "E1" }); line(d); }), null);
  assert.equal(says("accounts", (d) => { T(d).receipts.push({ id: "R9", amount: 1 }); line(d); }), null);
  assert.equal(says("accounts", (d) => { T(d).receipts = []; d.snapshots.push({ id: "S-n" }); line(d); }), null);
  assert.equal(says("admin", (d) => { d.audit = []; d.fx = []; d.policies = []; d.terms = []; }), null);
  assert.match(says({ key: "r1", actions: ["addDoc"] }, (d) => { T(d).receipts.push({ id: "R9" }); }) || "", /record payments/);
  assert.equal(says({ key: "r1", actions: ["receipt"] }, (d) => { T(d).receipts.push({ id: "R9" }); }), null);
});

test("bringing an old book up to date is allowed for anyone who may save, but hides nothing else", () => {
  const { premiumModel, ...old } = P.lib.upgradeBook({ ...structuredClone(base), premiumModel: 1 }); // names swapped back to the old way
  assert.equal(premiumModel, 2);
  const next = P.lib.upgradeBook(structuredClone(old)), why = (n: any) => refusal(premiumNames(old, n), diffBook(premiumNames(old, n), n), role("accounts"));
  assert.equal(why(next), null);
  assert.match(why({ ...next, policies: [], terms: [] }) || "", /cannot delete policies/);
});

// ---------------------------------------------------------------- money
const FY = (P0: any) => ({ basis: "bookDate", vertical: "ALL", insurer: "", team: "", dept: "", cse: "", rm: "", nr: "", currency: "", useRange: true, from: "2000-01-01", to: "2100-01-01", fy: P0.lib.currentFy(), teamCodes: null });
test("a cancelled policy: its returned premium comes off the reports, the amount due and the brokerage", () => {
  const t = confirmed(base).find((x: any) => x.values.currency === "INR" && +x.values.grossPremium > 1000 && !x.instalments.length)!;
  const d = edit((b) => { const x = b.terms.find((y: any) => y.id === t.id); x.cancelled = true; x.cancellation = { date: "2026-10-15", premiumBack: 1000, gstBack: 180, brokerageBack: 100 }; });
  const before = P.lib.totals(P.lib.businessRows(base, FY(P)).rows), rows = P.lib.businessRows(d, FY(P)).rows, after = P.lib.totals(rows);
  assert.equal(Math.round(before.grossInr - after.grossInr), 1000); assert.equal(Math.round(before.gstInr - after.gstInr), 180); assert.equal(Math.round(before.brokerageInr - after.brokerageInr), 100);
  const row = rows.filter((r: any) => r.nr === "Cancellation"); assert.equal(row.length, 1); assert.equal(row[0].basisDate, "2026-10-15");
  const x = d.terms.find((y: any) => y.id === t.id);
  assert.equal(Math.round(P.lib.paymentSummary(t).due - P.lib.paymentSummary(x).due), 1180);
  const due = (b: any) => P.brokerageLedger(b).find((r: any) => r.t.id === t.id).expected;
  assert.equal(Math.round(due(base) - due(d)), 100);
  assert.equal(P.lib.coverage(x).label, "Cancelled");
});
test("IRDAI register: foreign currency is in rupees, and blank rather than wrong with no rate", () => {
  const usd = P.lib.businessRows(base, FY(P)).rows.find((r: any) => r.currency !== "INR" && r.fxRate != null && +r.grossPremium);
  assert.ok(usd, "the demo has a foreign-currency policy");
  const cells = (r: any) => P.irdai.irdaiRows(base, [r])[0].map(String), num = (c: string[], v: number) => c.some((x) => x !== "" && Math.abs(+x - v) < 0.02);
  assert.ok(num(cells(usd), usd.grossPremium * usd.fxRate)); assert.ok(!num(cells(usd), usd.grossPremium));
  const none = { ...usd, fxRate: null, grossInr: null, gstInr: null, netInr: null, brokerageInr: null };
  assert.ok(!num(cells(none), usd.grossPremium)); assert.equal(P.irdai.irdaiMissingRates([none]).rows, 1);
});
test("a payment covering two currencies shows both, never their sum", () => {
  const inr = confirmed(base).find((t: any) => t.values.currency === "INR"), usd = confirmed(base).find((t: any) => t.values.currency !== "INR");
  const text = P.lib.remittanceText(base, { lines: [{ termId: inr.id, amount: 100 }, { termId: usd.id, amount: 20 }] });
  assert.ok(text.includes("₹100") && text.includes(`${usd.values.currency} 20`) && !text.includes("120"), text);
});
test("financial years follow the calendar", async () => {
  const Q = await portal("2027-06-15T10:00:00");
  assert.equal(Q.lib.currentFy(), "2027-28");
  const list = Q.lib.fyOptions({ terms: [{ values: { bookDate: "2024-02-10" } }] });
  assert.equal(list[0], "2023-24"); assert.equal(list.at(-1), "2028-29");
  assert.equal(Q.lib.fyOf("2027-03-31"), "2026-27"); assert.equal(Q.lib.fyOf("2027-04-01"), "2027-28");
});
