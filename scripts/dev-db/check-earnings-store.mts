// Brokers and Earnings, the server's own functions on a real Postgres in memory (memory-db.mjs),
// with two advisors: the unhappy paths of docs/plans/2026-12-16-broker-commission-earnings.md, 21.8.
// Made-up names only. No Docker, no network, nothing kept.
//
//   PGLITE_FROM=<package.json next to @electric-sql/pglite> npx tsx scripts/dev-db/check-earnings-store.mts
import { randomUUID } from "node:crypto";
import { asPg, asRunTx, openMemoryDb } from "./memory-db.mjs";
import { allCommissions, brokerRows, partnerRows, totals } from "../../shared/commission";

// The backend is CommonJS: its functions arrive on `default` here.
const server = async (m: Promise<any>) => { const x = await m; return x.default ?? x; };
const B: typeof import("../../backend/server/services/brokerStore") = await server(import("../../backend/server/services/brokerStore"));
const C: typeof import("../../backend/server/services/commissionStore") = await server(import("../../backend/server/services/commissionStore"));
const { AGENT_TABLES, deleteForTable, selectForTable }: typeof import("../../backend/server/services/accountData") =
  await server(import("../../backend/server/services/accountData"));

const raw = await openMemoryDb();
const db: any = asPg(raw), tx: any = asRunTx(raw);
const A = "aaaaaaaa-0000-4000-8000-00000000000a", Z = "bbbbbbbb-0000-4000-8000-00000000000b";
const q = async (sql: string, p: any[] = []) => (await db.query(sql, p)).rows as any[];
let failed = 0, passed = 0;
const ok = (what: string, cond: unknown, info: unknown = "") => {
  if (cond) passed++;
  else { failed++; console.log("  FAIL", what, typeof info === "string" ? info : JSON.stringify(info)); }
};
const is = (what: string, r: any, status: number, error?: string) =>
  ok(what, r.status === status && (error === undefined || r.body.error === error), { status: r.status, body: r.body });

await raw.exec(`INSERT INTO auth.users (id, email) VALUES ('${A}', 'a@example.test'), ('${Z}', 'z@example.test');
  INSERT INTO agents (id, name, email) VALUES ('${A}', 'A', 'a@example.test'), ('${Z}', 'Z', 'z@example.test') ON CONFLICT (id) DO NOTHING;`);
const shared = (await q("INSERT INTO brokers (name, source) VALUES ('Sahyog Insurance Brokers', 'irdai') RETURNING id"))[0].id;
const mitra = (await q("INSERT INTO brokers (name, source) VALUES ('Mitra Insurance Broking', 'irdai') RETURNING id"))[0].id;
await q("INSERT INTO brokers (name, source, active) VALUES ('Purana Brokers', 'irdai', false)");

const policy = async (o: { agent?: string; type?: string; premium?: number | null; start?: string | null; status?: string; from?: string; name?: string } = {}) =>
  (await q(
    `INSERT INTO clients (agent_id, status, filename, file_size, policyholder_name, insurance_type, extracted_data, renewed_from)
     VALUES ($1, $2, 'x', 0, $3, $4, $5, $6) RETURNING id`,
    [o.agent ?? A, o.status ?? "done", o.name ?? "Meena Shah", o.type ?? "motor",
      JSON.stringify({ premium: o.premium === undefined ? 20000 : o.premium, policy_start_date: o.start === undefined ? "2026-12-01" : o.start, trip_start_date: o.start }), o.from ?? null]))[0].id as string;
const card = async (id: string, agent = A) => (await C.policyCommissionData(db, agent, id)).body as any;
/** What the page sends: the version and broker it loaded, a fresh key, and only what changed. */
const save = async (id: string, body: any, o: { agent?: string; data?: any; key?: string } = {}) => {
  const d = o.data ?? await card(id);
  return C.saveCard(tx, o.agent ?? A, id, {
    save_key: o.key ?? randomUUID(), version: d.records?.[0]?.version ?? 0, seen_broker: d.broker, ...body,
  });
};
const work = async (id: string) => { const d = await card(id); return { d, pc: allCommissions(d)[0] }; };
const via = (broker_id: string) => ({ sold_via: "broker", broker_id });
const today = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
const money = (line: string, rupees: number, o: any = {}) => ({ line, amount_paise: Math.round(rupees * 100), paid_on: today, mode: "bank", ...o });

/* ── My brokers ── */
let r: any = await B.addBroker(tx, A, { broker_id: shared, contact_name: "Ritu", contact_phone: "90000 20001" });
is("add from the IRDAI list", r, 200);
r = await B.addBroker(tx, A, { name: "  sahyog  insurance BROKERS " });
ok("a name already on the list gives that broker back", r.body.id === shared && !r.body.own && !r.body.added, r.body);
r = await B.addBroker(tx, A, { name: "Shubh Insurance Brokers" });
const mine = r.body.id;
ok("a new name becomes my own broker", r.status === 200 && r.body.own && r.body.added, r.body);
r = await B.addBroker(tx, A, { name: "SHUBH insurancebrokers" });
ok("the same new name twice is one broker", r.body.id === mine && !r.body.added, r.body);
r = await B.addBroker(tx, A, { name: "Purana Brokers" });
ok("a name Ops switched off becomes my own", r.status === 200 && r.body.own, r.body);
const purana = r.body.id;
is("a broker needs a name", await B.addBroker(tx, A, { name: "  " }), 400, "NAME_REQUIRED");
is("a short phone number is refused", await B.addBroker(tx, A, { name: "X", contact_phone: "12345" }), 400, "BAD_PHONE");
const listA = (await B.listBrokers(db, A)).body as any, listZ = (await B.listBrokers(db, Z)).body as any;
ok("I see my own brokers", listA.brokers.some((b: any) => b.id === mine && b.own));
ok("another advisor does not see them", !listZ.brokers.some((b: any) => b.own || /Shubh/.test(b.name)) && listZ.kept.length === 0, listZ);
ok("contact kept on the first add, not wiped by the second", listA.kept.find((k: any) => k.broker_id === shared).contact_name === "Ritu", listA.kept);
r = await B.addBroker(tx, Z, { name: "Shubh Insurance Brokers" });
ok("another advisor may have the same name of their own", r.status === 200 && r.body.id !== mine, r.body);
is("another advisor cannot star mine", await B.setPin(db, Z, mine, true), 404);
is("another advisor cannot edit mine", await B.editBroker(tx, Z, mine, { contact_name: "x" }), 404);
is("another advisor cannot delete mine", await B.deleteBroker(tx, Z, mine), 404);
is("the shared list cannot be renamed", await B.editBroker(tx, A, shared, { name: "New" }), 400, "NOT_YOURS");
is("nor deleted", await B.deleteBroker(tx, A, shared), 404);
is("my own cannot take a name already there", await B.editBroker(tx, A, purana, { name: "mitra insurance broking" }), 400, "NAME_TAKEN");
is("my own can be renamed", await B.editBroker(tx, A, purana, { name: "Purana Brokers Pune" }), 200);
await B.setPin(db, A, shared, false);
let kept = ((await B.listBrokers(db, A)).body as any).kept.find((k: any) => k.broker_id === shared);
ok("taking the star off keeps the contact", kept && !kept.starred && kept.contact_phone === "9000020001", kept);
await B.editBroker(tx, A, shared, { archived: true });
await B.editBroker(tx, A, shared, { contact_name: "Ritu Rao" });
kept = ((await B.listBrokers(db, A)).body as any).kept.find((k: any) => k.broker_id === shared);
ok("archived, contact name changed, phone untouched", kept.archived && kept.contact_name === "Ritu Rao" && kept.contact_phone === "9000020001", kept);
await B.addBroker(tx, A, { name: "Sahyog Insurance Brokers" });
kept = ((await B.listBrokers(db, A)).body as any).kept.find((k: any) => k.broker_id === shared);
ok("adding an archived one brings it back", !kept.archived && kept.starred && kept.contact_name === "Ritu Rao", kept);
const failedUpload = await policy({ status: "error" });
await q("UPDATE clients SET sold_via = 'broker', broker_id = $1 WHERE id = $2", [purana, failedUpload]);
is("my own broker on a failed upload cannot be deleted", await B.deleteBroker(tx, A, purana), 409, "BROKER_IN_USE");
await q("DELETE FROM clients WHERE id = $1", [failedUpload]);
is("on no policy, it can", await B.deleteBroker(tx, A, purana), 200);

/* ── Partners ── */
const pooja = ((await C.addPartner(tx, A, { name: "Pooja Nair", kind: "posp", usual_pct: "40" })).body as any).id;
const vijay = ((await C.addPartner(tx, A, { name: "Vijay Kulkarni", kind: "agent", usual_pct: 50, phone: "9000010004" })).body as any).id;
const theirs = ((await C.addPartner(tx, Z, { name: "Kiran", kind: "posp" })).body as any).id;
is("a usual share of 0% is refused", await C.addPartner(tx, A, { name: "N", kind: "posp", usual_pct: "0" }), 400, "BAD_PCT");
await C.editPartner(tx, A, pooja, { name: "Pooja Nair", kind: "posp" });
ok("an old page's edit leaves the usual share alone", (await q("SELECT usual_bp FROM commission_partners WHERE id = $1", [pooja]))[0].usual_bp === 4000);

/* ── One Save ── */
const p1 = await policy();
const before = await card(p1);
ok("a policy with nothing typed has no commission", allCommissions(before)[0].issue === "not_added" && before.records.length === 0);
const key = randomUUID();
const first = { broker: { ...via(mine), broker_ref: "SHU/1" }, commission: { pct: "15" }, share: { partner_id: pooja, way: "i_give", pct: "40" }, payments: [money("source", 3000), money("partner", 1200)] };
r = await save(p1, first, { data: before, key });
ok("broker, %, partner and both payments in one Save", r.status === 200 && r.body.version === 2, r.body);
let w = await work(p1);
ok("worked out right", w.pc.total === 300_000 && w.pc.myShare === 180_000 && w.pc.toGet === 0 && w.pc.owe === 0, w.pc);
ok("the total is fixed by the payment", w.d.records[0].frozen_total_paise === 300_000);
ok("broker and reference saved", w.d.broker.broker_id === mine && w.d.broker.broker_ref === "SHU/1", w.d.broker);
r = await save(p1, first, { data: before, key });
ok("the same Save again (lost reply) says saved", r.status === 200 && r.body.repeated && r.body.version === 2, r.body);
ok("and records nothing twice", (await q("SELECT 1 FROM commission_payments WHERE client_id = $1", [p1])).length === 2);
is("a card opened before that is refused", await save(p1, first, { data: before }), 409, "STALE");
ok("the refused Save changed nothing", (await q("SELECT 1 FROM commission_payments WHERE client_id = $1", [p1])).length === 2);
const h = (await card(p1));
ok("history: broker with its name, commission, both payments", h.broker_history[0].new.broker_name === "Shubh Insurance Brokers"
  && h.history.filter((x: any) => x.area === "payment").length === 2 && h.history.some((x: any) => x.area === "commission" && x.action === "set"), h.history);

const p2 = await policy({ name: "Suresh Pillai" });
const d2 = await card(p2);
const only = { broker: via(mitra) };
r = await save(p2, only, { data: d2 });
ok("only the broker: saved, and no empty commission left", r.status === 200 && r.body.version === 0 && (await q("SELECT 1 FROM policy_commissions WHERE client_id = $1", [p2])).length === 0, r.body);
r = await save(p2, only, { data: d2 });
ok("the same again after a lost reply says saved", r.status === 200 && r.body.repeated, r.body);
const open = await card(p2);
await B.setPolicyBroker(db, A, p2, { sold_via: "direct" });
is("broker changed on another page while the card is open", await save(p2, { commission: { pct: 10 } }, { data: open }), 409, "STALE");
r = await save(p2, { commission: { pct: 10 } });
ok("a Save that does not send the broker leaves it", r.status === 200 && (await card(p2)).broker.sold_via === "direct", r.body);
r = await save(p2, { broker: { ...via(mitra) } });
await save(p2, { broker: { ...via(mitra), broker_ref: "M/9" } });
await save(p2, { broker: via(shared) });
ok("a broker sent without its number keeps the number", (await card(p2)).broker.broker_ref === "M/9");

/* Confirmations, and what a yes cannot do */
r = await save(p1, { commission: { amount_paise: 200_000 } });
ok("cutting below what came in asks first", r.status === 400 && r.body.error === "BELOW_PAID" && r.body.confirm === true, r.body);
ok("asking wrote nothing", (await work(p1)).pc.total === 300_000);
is("after a yes it saves", await save(p1, { commission: { amount_paise: 200_000 }, allow_over: true }), 200);
w = await work(p1);
ok("the fixed total moved to the new figure", w.pc.total === 200_000 && w.pc.toGet === 0 && w.pc.lines[0].status === "received", w.pc);
is("a partner who was paid cannot be swapped", await save(p1, { share: { partner_id: vijay, way: "i_give", pct: 40 }, allow_over: true }), 400, "LINE_HAS_MONEY");
is("nor taken off", await save(p1, { share: null, allow_over: true }), 400, "LINE_HAS_MONEY");
is("nor turned into 'they sold it'", await save(p1, { share: { partner_id: pooja, way: "they_sold", pct: 40 }, allow_over: true }), 400, "HOLDER_HAS_MONEY");
r = await save(p1, { payments: [money("source", 500)] });
ok("more than agreed asks first", r.body.error === "ABOVE_BALANCE" && r.body.confirm === true, r.body);
is("and saves after a yes", await save(p1, { payments: [money("source", 500)], allow_over: true }), 200);
is("nothing nobody can remove: no commission off while money is on it", await C.removePolicyCommission(tx, A, p1), 400, "HAS_MONEY");

/* The third choice */
const p3 = await policy({ name: "Geeta Bhatt", premium: 36000 });
is("my share must be below 100", await save(p3, { commission: { pct: 15 }, share: { partner_id: vijay, way: "they_sold", pct: 100 } }), 400, "BAD_PCT");
is("and theirs above 0", await save(p3, { commission: { pct: 15 }, share: { partner_id: vijay, way: "i_give", pct: 0 } }), 400, "BAD_PCT");
is("a partner sold it", await save(p3, { broker: via(shared), commission: { pct: 15 }, share: { partner_id: vijay, way: "they_sold", pct: 50 } }), 200);
w = await work(p3);
ok("they owe me my half", w.pc.way === "they_sold" && w.pc.toGet === 270_000 && w.pc.owe === 0, w.pc);
is("nothing to pay a partner who sold it", await save(p3, { payments: [money("partner", 100)] }), 400, "NO_LINE");
is("no commission yet, no payment", await save(await policy(), { payments: [money("source", 100)] }), 400, "NO_COMMISSION");

/* Policies with something missing */
const noPrem = await policy({ premium: null });
is("no premium: a % cannot be saved", await save(noPrem, { commission: { pct: 15 } }), 400, "NEEDS_PREMIUM");
is("rupees can", await save(noPrem, { commission: { amount_paise: 90_000 } }), 200);
const noStart = await policy({ start: null });
is("no start date: the date typed is kept", await save(noStart, { commission: { pct: 10 }, start_date: "2026-08-01", payments: [money("source", 500)] }), 200);
w = await work(noStart);
ok("and used for lateness", w.pc.start === "2026-08-01" && w.pc.lines[0].status === "late", w.pc);
await save(p3, { start_date: "2020-01-01" });
ok("a policy that has its own date ignores it", (await work(p3)).pc.start === "2026-12-01");
const zero = await policy();
await save(zero, { commission: { pct: 10 }, share: { partner_id: pooja, way: "i_give", pct: 40 } });
is("a broker that pays nothing: commission 0 with a partner on it", await save(zero, { commission: { amount_paise: 0 } }), 200);
ok("nothing to get, nothing owed", (({ pc }) => pc.issue === null && pc.toGet === 0 && pc.owe === 0)(await work(zero)));
is("then taken off again", await C.removePolicyCommission(tx, A, zero), 200);
ok("and the policy is back to no commission", (await work(zero)).pc.issue === "not_added");

/* Another advisor */
is("another advisor's policy", await save(p1, { commission: { pct: 5 } }, { agent: Z }), 404);
is("another advisor's policy cannot be read", await C.policyCommissionData(db, Z, p1), 404);
is("another advisor's partner", await save(zero, { commission: { pct: 5 }, share: { partner_id: theirs, way: "i_give", pct: 10 } }), 400, "BAD_PARTNER");
const pz = await policy({ agent: Z });
is("my own broker, sent by another advisor", await C.saveCard(tx, Z, pz, { save_key: "z", version: 0, seen_broker: {}, broker: via(mine) }), 400, "BAD_BROKER");
is("the same through the broker page", await B.setPolicyBroker(db, Z, pz, via(mine)), 400, "BAD_BROKER");
is("the same for many at once", await B.bulkSetBroker(tx, Z, { ids: [pz], ...via(mine) }, randomUUID), 400, "BAD_BROKER");
let direct = "";
try { await q("UPDATE clients SET sold_via = 'broker', broker_id = $1 WHERE id = $2", [mine, pz]); } catch (e: any) { direct = e.message; }
ok("written straight to the database: refused there too", /not in the list/.test(direct), direct);

/* Archived, still on a policy */
await C.archivePartner(tx, A, vijay, true);
is("an archived partner cannot be newly picked", await save(zero, { commission: { pct: 10 }, share: { partner_id: vijay, way: "i_give", pct: 10 } }), 400, "PARTNER_ARCHIVED");
is("but stays where they are", await save(p3, { share: { partner_id: vijay, way: "they_sold", pct: 60 } }), 200);
await B.editBroker(tx, A, shared, { archived: true });
is("the same for an archived broker already on the policy", await save(p3, { broker: { ...via(shared), broker_ref: "S/7" } }), 200);

/* The % typed last, and last year */
const next = await policy({ name: "Ramesh Patel" });
let d = await card(next);
ok("last typed %, per broker, for motor", d.last_typed[mine] === undefined && d.last_typed[shared] === 1500 && d.last_typed.direct === 1000, d.last_typed);
await save(p2, { commission: { pct: 10 } });
d = await card(next);
ok("the same % saved again for the broker now on the policy counts for that broker", d.last_typed.direct === undefined && d.last_typed[shared] === 1000, d.last_typed);
await save(p3, { commission: { pct: 14 } }); await save(p3, { commission: { pct: 15 } });
ok("not for another kind of insurance", (await card(await policy({ type: "travel" }))).last_typed[shared] === undefined);
await save(p3, { payments: [money("source", 100)] });
await save(next, { broker: via(shared), commission: { pct: 12.5 } });
ok("the newest % wins, and recording money is not typing a %", (await card(await policy())).last_typed[shared] === 1250);
const renewal = await policy({ from: p3, name: "Geeta Bhatt", start: today });
d = await card(renewal);
ok("a renewal gets last year's %, partner and share to fill in", d.last_year.bp === 1500 && d.last_year.share.way === "they_sold" && d.last_year.share.bp === 6000 && d.last_year.broker.broker_id === shared, d.last_year);
ok("and counts nothing until saved", allCommissions(d)[0].issue === "not_added");
ok("never for life", (await card(await policy({ type: "life", from: p3 }))).last_year === null);

/* Payments: edit, remove, many at once */
const p4 = await policy({ name: "Lata Iyer", premium: 30000 });
await save(p4, { broker: via(mitra), commission: { pct: 15 }, share: { partner_id: pooja, way: "i_give", pct: 40 }, payments: [money("source", 2000)] });
const pay = (await q("SELECT id FROM commission_payments WHERE client_id = $1", [p4]))[0].id;
is("edit a payment", await C.editPayment(tx, A, pay, { amount_paise: 250_000, paid_on: "2026-12-10", mode: "upi" }), 200);
ok("the new amount counts", (await work(p4)).pc.toGet === 200_000);
r = await C.editPayment(tx, A, pay, { amount_paise: 460_000, paid_on: today, mode: "upi" });
ok("above the agreed amount asks first", r.body.error === "ABOVE_BALANCE" && r.body.confirm, r.body);
is("another advisor cannot edit it", await C.editPayment(tx, Z, pay, { amount_paise: 1, paid_on: today, mode: "upi" }), 404);
const versions = async () => (await q("SELECT version FROM policy_commissions WHERE client_id = $1", [p4]))[0].version;
const v0 = await versions();
is("saving a payment unchanged", await C.editPayment(tx, A, pay, { amount_paise: 250_000, paid_on: "2026-12-10", mode: "upi" }), 200);
ok("writes nothing", (await versions()) === v0);
await q("UPDATE clients SET extracted_data = extracted_data || '{\"premium\": 40000}' WHERE id = $1", [p4]);
ok("a premium changed after money came in does not move the total", (await work(p4)).pc.total === 450_000);
const bulk = randomUUID();
r = await C.receiveBulk(tx, A, { bulk_id: bulk, paid_on: today, mode: "bank", items: [{ client_id: p4, line: "source" }, { client_id: next, line: "source" }, { client_id: pz, line: "source" }] });
ok("many at once: what is left on each, another advisor's skipped", r.status === 200 && r.body.recorded === 2 && r.body.total_paise === 200_000 + 250_000, r.body);
const bulkFirst = r.body;
r = await C.receiveBulk(tx, A, { bulk_id: bulk, paid_on: today, mode: "bank", items: [{ client_id: p4, line: "source" }] });
ok("the same again after a lost reply gives the same count and total", r.body.repeated && r.body.recorded === bulkFirst.recorded && r.body.total_paise === bulkFirst.total_paise && bulkFirst.total_paise > 0, r.body);
r = await C.undoReceiveBulk(tx, A, bulk);
ok("and undone", r.body.removed === 2 && (await work(p4)).pc.toGet === 200_000 && (await work(next)).pc.toGet === 250_000, r.body);
await C.removePayment(tx, A, pay);
ok("with no money left, the total follows the premium again", (await work(p4)).pc.total === 600_000);

/* Entries from before the redesign */
const old = await policy({ name: "Old Entry" });
await q("INSERT INTO policy_commissions (client_id, agent_id, basis, amount_paise) VALUES ($1, $2, 'amount', 100000)", [old, A]);
await q("INSERT INTO commission_shares (client_id, agent_id, partner_id, part_kind, bp) VALUES ($1, $2, $3, 'percent', 1000), ($1, $2, $4, 'percent', 2000)", [old, A, pooja, vijay]);
is("two partners: the card refuses to save over them", await save(old, { share: null }), 409, "OLD_ENTRY");
ok("and deletes neither", (await q("SELECT 1 FROM commission_shares WHERE client_id = $1", [old])).length === 2);
is("a new write-off is refused", await C.writeOff(tx, A, old, { line: "source" }), 409, "PAGE_CHANGED");
await q("UPDATE policy_commissions SET written_off_at = now(), frozen_total_paise = 100000 WHERE client_id = $1", [old]);
is("undoing an old one works", await C.writeOff(tx, A, old, { line: "source", undo: true }), 200);
ok("and is undone", (await q("SELECT written_off_at, frozen_total_paise FROM policy_commissions WHERE client_id = $1", [old]))[0].written_off_at === null);

/* Days */
is("0 days is refused", await C.saveDays(tx, A, { days: 0 }), 400, "BAD_DAYS");
ok("60 days unless changed", ((await C.earningsData(db, A)).body as any).settings.expected_days === 60);
is("30 days", await C.saveDays(tx, A, { days: "30" }), 200);
const book = (await C.earningsData(db, A)).body as any;
ok("used", book.settings.expected_days === 30 && book.settings.default_payer === "me", book.settings);
ok("the old page still gets its rates field", Array.isArray(book.rates));

/* The pages add up on what the server really returns */
const all = allCommissions(book), t = totals(all), pr = partnerRows(all, book.partners);
ok("partners: I owe", pr.reduce((a, x) => a + x.give.owe, 0) === t.owe);
ok("brokers + partners = still to get", [...brokerRows(all).values()].reduce((a, x) => a + x.toGet, 0) + pr.reduce((a, x) => a + x.get.toGet, 0) === t.toGet);

/* History after a broker of my own is deleted; account export and deletion */
await save(p1, { broker: via(shared) }).catch(() => {});
r = await save(p1, { broker: via(mitra) });
is("my own broker, on no policy any more, is deleted", await B.deleteBroker(tx, A, mine), 200);
ok("history still names it", (await card(p1)).broker_history.some((x: any) => x.new.broker_name === "Shubh Insurance Brokers"));
await B.addBroker(tx, A, { name: "Shubh Insurance Brokers", contact_name: "Asha" });
const inExport = await q(selectForTable(AGENT_TABLES.find((x) => x.table === "brokers")!), [A]);
ok("export holds only the brokers I added", inExport.length === 1 && inExport[0].name === "Shubh Insurance Brokers", inExport);
const zRows = (await q("SELECT count(*)::int AS n FROM clients WHERE agent_id = $1", [Z]))[0].n;
try {
  for (const x of AGENT_TABLES) await q(deleteForTable(x), [A]);
  ok("account deletion runs in its order", true);
} catch (e: any) { ok("account deletion runs in its order", false, e.message); }
ok("the shared list and the other advisor are untouched", (await q("SELECT 1 FROM brokers WHERE agent_id IS NULL")).length === 3
  && (await q("SELECT 1 FROM brokers WHERE agent_id = $1", [Z])).length === 1 && (await q("SELECT count(*)::int AS n FROM clients WHERE agent_id = $1", [Z]))[0].n === zRows);

console.log(failed ? `${failed} FAILED, ${passed} passed` : `all ${passed} passed`);
process.exit(failed ? 1 : 0);
