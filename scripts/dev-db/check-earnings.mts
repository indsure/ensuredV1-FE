// Earnings end to end, against the LOCAL stack only: the dev server (npm run dev, or the
// devdb-wtbroker preview) on this laptop and the local database. Signs in as the seeded local
// advisor (scripts/dev-db/seed.mjs). Refuses any address that is not this laptop.
//
//   npx tsx scripts/dev-db/check-earnings.mts [http://127.0.0.1:5412]
//
// Leaves the local data as it found it, except up to three health policies it tags to a broker
// when none is tagged (kept, so the Earnings page has something to show).
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { localStack } = await import(pathToFileURL(path.join(ROOT, "scripts/dev-db/env.mjs")).href);
const { allCommissions, summarise, policyCommission } = await import(pathToFileURL(path.join(ROOT, "shared/commission.ts")).href);
const s = localStack();
const pw = /DEV_PASSWORD = "([^"]+)"/.exec(readFileSync(path.join(ROOT, "scripts/dev-db/seed.mjs"), "utf8"))![1];
const BASE = process.argv[2] || "http://127.0.0.1:5412";
for (const u of [BASE, s.API_URL]) {
  if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/.test(u)) { console.error(`Not this laptop: ${u}`); process.exit(2); }
}

const tok = await fetch(`${s.API_URL}/auth/v1/token?grant_type=password`, {
  method: "POST", headers: { apikey: s.ANON_KEY, "Content-Type": "application/json" },
  body: JSON.stringify({ email: "advisor@example.test", password: pw }),
}).then((r) => r.json());
const H = { Authorization: `Bearer ${tok.access_token}`, "Content-Type": "application/json" };
const call = async (method: string, path: string, body?: unknown) => {
  const r = await fetch(BASE + path, { method, headers: H, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await r.text();
  let j: any; try { j = JSON.parse(t); } catch { j = t.slice(0, 200); }
  return { status: r.status, body: j };
};
const results: [string, boolean, string?][] = [];
const ok = (name: string, cond: boolean, info = "") => results.push([name, cond, info]);

const f = await call("GET", "/api/agent/features");
ok("features says brokers and earnings on", f.body?.brokers === true && f.body?.earnings === true, JSON.stringify(f.body));

let d = await call("GET", "/api/agent/earnings/data");
ok("data loads", d.status === 200 && Array.isArray(d.body.policies), `status ${d.status}, ${d.body?.policies?.length} policies`);
const book = d.body;
// Local data has no tags: tag up to 3 health policies with the first broker (Phase 1 API).
if (!book.policies.some((p: any) => p.sold_via === "broker" && p.premium_paise && p.start)) {
  const brokers = (await call("GET", "/api/agent/brokers")).body;
  const first = (brokers.brokers ?? brokers.list ?? brokers)[0];
  for (const p of book.policies.filter((p: any) => p.insurance_type === "health" && p.premium_paise && p.start).slice(0, 3)) {
    const t = await call("PATCH", `/api/agent/policies/${p.id}/broker`, { sold_via: "broker", broker_id: first.id });
    if (t.status !== 200) console.log("tag failed", t.status, JSON.stringify(t.body));
    p.sold_via = "broker"; p.broker_id = first.id;
  }
}
const viaBroker = book.policies.filter((p: any) => p.sold_via === "broker" && p.premium_paise && p.start);
ok("some broker policies have premium and start", viaBroker.length > 0, `${viaBroker.length}`);
const target = viaBroker.find((p: any) => !book.records.some((r: any) => r.client_id === p.id)) ?? viaBroker[0];
const group = (t: string) => ({ health: "health", motor: "motor", life: "life", term: "term", travel: "travel" } as any)[t] ?? "others";

// Rates: 15% for target's broker on its type, 10% direct health; POSP default 40%.
const before = book.settings;
let r = await call("PUT", "/api/agent/earnings/rates", {
  rates: [
    { row_kind: "broker", broker_id: target.broker_id, type_group: group(target.insurance_type), pct: "15" },
    { row_kind: "direct", type_group: "health", pct: 10 },
  ],
  settings: { posp_pct: "40", partner_pct: null, default_payer: "me", expected_days: 45 },
});
ok("rates save", r.status === 200 && r.body.saved === 2, JSON.stringify(r.body));
ok("first save tracks from 1 April", before.track_from !== null || /^\d{4}-04-01$/.test(r.body.track_from), r.body.track_from);
r = await call("PUT", "/api/agent/earnings/rates", { rates: [{ row_kind: "direct", type_group: "health", pct: "12.345" }], settings: {} });
ok("rate with 3 decimals refused", r.status === 400 && r.body.error === "BAD_PCT");
// put back the good rates
await call("PUT", "/api/agent/earnings/rates", {
  rates: [
    { row_kind: "broker", broker_id: target.broker_id, type_group: group(target.insurance_type), pct: "15" },
    { row_kind: "direct", type_group: "health", pct: 10 },
  ],
  settings: { posp_pct: "40", default_payer: "me", expected_days: 45, track_from: "2026-04-01" },
});

// Partner
r = await call("POST", "/api/agent/partners", { name: "Smoke Test POSP", kind: "posp", phone: "98765 43210" });
ok("partner added", r.status === 200 && !!r.body.id);
const partnerId = r.body.id;
r = await call("POST", "/api/agent/partners", { name: "", kind: "posp" });
ok("partner without name refused", r.status === 400 && r.body.error === "NAME_REQUIRED");

// Policy commission: following the rate, 40% to the POSP.
const pc0 = await call("GET", `/api/agent/policies/${target.id}/commission`);
ok("policy card data loads", pc0.status === 200 && pc0.body.policies.length === 1);
r = await call("PUT", `/api/agent/policies/${target.id}/commission`, {
  basis: "rate", shares: [{ partner_id: partnerId, part_kind: "percent", pct: 40 }],
});
ok("commission saved with a partner", r.status === 200, JSON.stringify(r.body));
r = await call("DELETE", `/api/agent/partners/${partnerId}`);
ok("a partner on a policy cannot be deleted", r.status === 409 && r.body.error === "PARTNER_IN_USE" && r.body.policies === 1, JSON.stringify(r.body));
d = await call("GET", "/api/agent/earnings/data");
const idx = (b: any) => { const parts = new Map(b.partners.map((p: any) => [p.id, p])); return parts; };
let pc = policyCommission(d.body.policies.find((p: any) => p.id === target.id), d.body,
  d.body.records.find((x: any) => x.client_id === target.id), d.body.shares.filter((x: any) => x.client_id === target.id),
  d.body.payments.filter((x: any) => x.client_id === target.id), idx(d.body));
const expectTotal = Math.floor(target.premium_paise * 1500 / 10000);
ok("total = 15% of printed premium, floored", pc.total === expectTotal, `${pc.total} vs ${expectTotal}`);
const src = pc.lines.find((l: any) => l.key === "source");
const out = pc.lines.find((l: any) => l.direction === "out");
ok("one money-in line and one money-out line", !!src && !!out && src.amount === pc.total && out.amount === Math.floor(pc.total * 4000 / 10000),
  `${src?.amount} / ${out?.amount}`);

// Payments
const idem = randomUUID();
const today = d.body.today;
r = await call("POST", `/api/agent/policies/${target.id}/payments`, { line: "source", amount_paise: 100000, paid_on: today, mode: "bank", idem });
ok("payment in recorded", r.status === 200 && !!r.body.id, JSON.stringify(r.body));
const payId = r.body.id;
const again = await call("POST", `/api/agent/policies/${target.id}/payments`, { line: "source", amount_paise: 100000, paid_on: today, mode: "bank", idem });
ok("same tap twice saves once", again.status === 200 && again.body.repeated === true && again.body.id === payId);
r = await call("POST", `/api/agent/policies/${target.id}/payments`, { line: "source", amount_paise: pc.total, paid_on: today, mode: "bank" });
ok("more than is left refused", r.status === 400, JSON.stringify(r.body));
r = await call("POST", `/api/agent/policies/${target.id}/payments`, { line: "source", amount_paise: 100, paid_on: "2099-01-01", mode: "bank" });
ok("future date refused", r.status === 400 && r.body.error === "FUTURE_DATE");
const rec1 = (await call("GET", `/api/agent/policies/${target.id}/commission`)).body.records[0];
ok("record frozen at the total on first payment", rec1.frozen_total_paise === pc.total, `${rec1.frozen_total_paise}`);

// Rate change after money: total stays frozen
await call("PUT", "/api/agent/earnings/rates", {
  rates: [{ row_kind: "broker", broker_id: target.broker_id, type_group: group(target.insurance_type), pct: "20" }, { row_kind: "direct", type_group: "health", pct: 10 }],
  settings: { posp_pct: "40", default_payer: "me", expected_days: 45, track_from: "2026-04-01" },
});
d = await call("GET", `/api/agent/policies/${target.id}/commission`);
pc = policyCommission(d.body.policies[0], d.body, d.body.records[0], d.body.shares, d.body.payments, idx(d.body));
ok("rate change does not move a policy with money", pc.total === expectTotal, `${pc.total}`);

// Removing the share that has no money is fine; trying to cut the total below what came in is refused
r = await call("PUT", `/api/agent/policies/${target.id}/commission`, { basis: "amount", amount_paise: 50000, shares: [{ partner_id: partnerId, part_kind: "percent", pct: 40 }], version: d.body.records[0].version });
ok("total below money received refused", r.status === 400, JSON.stringify(r.body));
r = await call("PUT", `/api/agent/policies/${target.id}/commission`, { basis: "rate", shares: [], version: 1 });
ok("stale version refused", r.status === 409 && r.body.error === "STALE", JSON.stringify(r.body));

// Pay the POSP part, try to delete the partner's share, write off, undo
const outLine = pc.lines.find((l: any) => l.direction === "out");
r = await call("POST", `/api/agent/policies/${target.id}/payments`, { line: outLine.key, amount_paise: 5000, paid_on: today, mode: "upi" });
ok("payment out recorded", r.status === 200);
const outPay = r.body.id;
d = await call("GET", `/api/agent/policies/${target.id}/commission`);
r = await call("PUT", `/api/agent/policies/${target.id}/commission`, { basis: "rate", shares: [], version: d.body.records[0].version });
ok("partner with money paid cannot be taken off", r.status === 400, JSON.stringify(r.body));
r = await call("POST", `/api/agent/policies/${target.id}/write-off`, { line: "source" });
ok("write off what is left", r.status === 200, JSON.stringify(r.body));
r = await call("POST", `/api/agent/policies/${target.id}/payments`, { line: "source", amount_paise: 100, paid_on: today, mode: "bank" });
ok("no payment on a written-off line", r.status === 400, JSON.stringify(r.body));
r = await call("POST", `/api/agent/policies/${target.id}/write-off`, { line: "source", undo: true });
ok("undo write-off", r.status === 200, JSON.stringify(r.body));

// Remove all money: record unfreezes and follows the new 20% rate
await call("DELETE", `/api/agent/commission-payments/${payId}`);
await call("DELETE", `/api/agent/commission-payments/${outPay}`);
d = await call("GET", `/api/agent/policies/${target.id}/commission`);
pc = policyCommission(d.body.policies[0], d.body, d.body.records[0], d.body.shares, d.body.payments, idx(d.body));
ok("unfrozen after last payment removed; follows the rate again", d.body.records[0].frozen_total_paise === null
  && pc.total === Math.floor(target.premium_paise * 2000 / 10000), `${d.body.records[0].frozen_total_paise} ${pc.total}`);

// Bulk receive and undo
d = await call("GET", "/api/agent/earnings/data");
const all = allCommissions(d.body);
const due = all.filter((x: any) => x.lines.some((l: any) => l.key === "source" && l.balance > 0 && l.status !== "written_off")).slice(0, 3);
const bulkId = randomUUID();
r = await call("POST", "/api/agent/earnings/receive-bulk", { items: due.map((x: any) => ({ client_id: x.policy.id, line: "source" })), paid_on: today, mode: "bank", bulk_id: bulkId });
ok("bulk receive", r.status === 200 && r.body.recorded === due.length, JSON.stringify(r.body));
const rep = await call("POST", "/api/agent/earnings/receive-bulk", { items: due.map((x: any) => ({ client_id: x.policy.id, line: "source" })), paid_on: today, mode: "bank", bulk_id: bulkId });
ok("bulk repeat saves once", rep.body.repeated === true);
r = await call("POST", `/api/agent/earnings/receive-bulk/${bulkId}/undo`);
ok("bulk undo", r.status === 200 && r.body.removed === due.length, JSON.stringify(r.body));
{
  const h = await call("GET", `/api/agent/policies/${due[0].policy.id}/commission`);
  const mine = (h.body.history ?? []).filter((x: any) => x.area === "payment");
  ok("bulk payment and its undo show in the policy's history",
    mine.some((x: any) => x.action === "add" && x.new?.bulk === true) && mine.some((x: any) => x.action === "remove"),
    JSON.stringify(mine.map((x: any) => x.action)));
}

// Double taps: two identical requests at the same moment save once.
{
  d = await call("GET", "/api/agent/earnings/data");
  const open = allCommissions(d.body).filter((x: any) => x.lines.some((l: any) => l.key === "source" && l.balance > 1000 && l.status !== "written_off"));
  const p = open[0].policy.id;
  const key = randomUUID();
  const body = { line: "source", amount_paise: 1000, paid_on: today, mode: "upi", idem: key };
  const [a, b] = await Promise.all([call("POST", `/api/agent/policies/${p}/payments`, body), call("POST", `/api/agent/policies/${p}/payments`, body)]);
  ok("double tap on a payment: both fine, one saved", a.status === 200 && b.status === 200 && a.body.id === b.body.id,
    `${a.status} ${b.status} ${JSON.stringify(b.body)}`);
  await call("DELETE", `/api/agent/commission-payments/${a.body.id}`);
  const bid = randomUUID();
  const items = open.slice(0, 4).map((x: any) => ({ client_id: x.policy.id, line: "source" }));
  const bb = { items, paid_on: today, mode: "bank", bulk_id: bid };
  const [x, y] = await Promise.all([call("POST", "/api/agent/earnings/receive-bulk", bb), call("POST", "/api/agent/earnings/receive-bulk", bb)]);
  ok("double tap on bulk receive: both fine, one saved", x.status === 200 && y.status === 200 && (x.body.repeated || y.body.repeated)
    && x.body.recorded === items.length, `${x.status} ${y.status} ${JSON.stringify([x.body, y.body])}`);
  const [u, v] = await Promise.all([call("POST", `/api/agent/earnings/receive-bulk/${bid}/undo`), call("POST", `/api/agent/earnings/receive-bulk/${bid}/undo`)]);
  ok("double tap on bulk undo: both fine", u.status === 200 && v.status === 200 && u.body.removed + v.body.removed === items.length,
    `${JSON.stringify([u.body, v.body])}`);
}

// Summary works on the whole book
d = await call("GET", "/api/agent/earnings/data");
const sum = summarise(allCommissions(d.body), d.body, { period: "fy" } as any);
ok("summary works on the whole book", typeof sum.toCome.all === "number", `toCome ${sum.toCome.all} issues ${JSON.stringify(sum.issues)}`);

// Broker history shows broker rows only
const hist = await call("GET", `/api/agent/policies/${target.id}/history`);
const areas = new Set((hist.body?.rows ?? []).map((h: any) => h.area ?? "broker"));
ok("broker history has no commission rows", hist.status === 200 && ![...areas].some((a) => a !== "broker"), JSON.stringify([...areas]));

// Clean up: back to the rates, archive the partner? (record removal needs no money)
r = await call("DELETE", `/api/agent/policies/${target.id}/commission`);
ok("back to following the rates", r.status === 200, JSON.stringify(r.body));
r = await call("POST", `/api/agent/partners/${partnerId}/archive`);
ok("archive partner", r.status === 200);
r = await call("DELETE", `/api/agent/partners/${partnerId}`);
ok("a partner on no policy is deleted", r.status === 200, JSON.stringify(r.body));
r = await call("DELETE", `/api/agent/partners/${partnerId}`);
ok("deleting again finds nothing", r.status === 404);
d = await call("GET", "/api/agent/earnings/data");
ok("no empty records left behind", d.body.records.length === 0, `${d.body.records.length} records`);
ok("deleted partner is gone from Earnings", !d.body.partners.some((p: any) => p.id === partnerId));

for (const [n, c, i] of results) console.log(`${c ? "PASS" : "FAIL"}  ${n}${c ? "" : "  -> " + i}`);
const passed = results.filter((x) => x[1]).length;
console.log(`${passed}/${results.length} pass`);
if (passed !== results.length) process.exitCode = 1;
