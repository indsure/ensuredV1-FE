/**
 * Playground (demo) fakes for Earnings (services/commissionRoutes.ts on the server). Same
 * endpoints, same rules: every total, line and refusal comes from shared/commission.ts, exactly
 * as on the server. Nothing is saved; a reload starts the demo book again.
 *
 * The demo book: a commission on most policies of this year and last, four made-up partners, and
 * payments so that every state is on screen: received, part paid, waiting, late, a partner to pay
 * now, a partner paid, a partner who sold it, one old due, and a few policies with nothing typed yet.
 * Fixed per policy and by its age, never random.
 */
import {
  brokerKey, checkEdit, checkPayment, DEFAULT_SETTINGS, policyCommission, typeGroup,
  type CommissionRecord, type Partner, type Payment, type PolicyCommission, type PolicyIn, type Refusal, type Settings, type Share, type TypeGroup,
} from "@shared/commission";
import { addDays, daysBetween, financialYearStart, isoDate, periodStart, printedPremiumPaise, todayInIndia } from "@shared/commissionBase";
import { BAD_PHONE, badPhone, DEMO_RENEWAL, demoBrokerLog, demoBrokerOf, saveDemoBroker } from "./brokerSeed";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const bad = (error: string, message: string, status = 400) => json({ error, message }, status);
const refuse = (r: Refusal) => json(r, 400);

interface PartnerDetail extends Partner { phone: string | null; email: string | null; code: string | null; note: string | null; usual_bp: number | null }
interface Hist { id: string; client_id: string; area: string; action: string; old: any; new: any; by: string; at: string }
interface State {
  settings: Settings;
  partners: PartnerDetail[];
  records: Map<string, CommissionRecord>;
  shares: Share[];
  payments: (Payment & { idem?: string | null })[];
  history: Hist[];
  /** The % typed last, by kind of insurance and broker. */
  typed: Map<string, number>;
  saveKeys: Map<string, string>;
  n: number;
}
let state: State | null = null;

/** A demo store row, read the way the server's SQL reads a policy (commissionStore POLICY_COLS). */
export function demoPolicy(r: any): PolicyIn {
  const x = r.extracted_data ?? {};
  const h = r.report_data ?? {};
  const base: any = {
    insurance_type: r.insurance_type ?? null, expiry_date: r.expiry_date ?? null,
    x_premium: x.premium ?? null, x_annual: x.annualised_premium ?? null, x_freq: x.premium_frequency ?? null,
    h_premium: h.premium ?? null, x_start: x.start_date ?? null, x_policy_start: x.policy_start_date ?? null,
    x_trip_start: x.trip_start_date ?? null, x_project_start: x.project_start_date ?? null,
    h_expiry: h.policy_timeline?.policy_expiry_date ?? null, h_tenure: h.policy_timeline?.policy_tenure_years ?? null,
  };
  return {
    id: r.id, label: String(r.policyholder_name || r.name || "").trim() || "Policy",
    policy_number: r.policy_identifier || x.policy_number || null, insurer: r.insurer ?? null,
    insurance_type: r.insurance_type ?? null, sold_via: r.sold_via ?? null, broker_id: r.broker_id ?? null,
    broker_other_name: r.broker_other_name ?? null, premium_paise: printedPremiumPaise(base), start: periodStart(base),
  };
}

const typedKey = (p: PolicyIn) => `${typeGroup(p.insurance_type)}|${brokerKey(p)}`;
const newRecord = (client_id: string): CommissionRecord => ({
  client_id, basis: "rate", bp: null, amount_paise: null, holder_partner_id: null, earned_on: null, expected_on: null,
  written_off_at: null, frozen_total_paise: null, note: null, version: 1,
});
/** What a history row keeps, as on the server. */
const summary = (r: CommissionRecord, shares: Share[], total: number) => ({
  basis: r.basis, bp: r.bp, amount_paise: r.amount_paise, holder: r.holder_partner_id, earned_on: r.earned_on, total,
  shares: shares.map((x) => ({ partner: x.partner_id, kind: x.part_kind, bp: x.bp, amount_paise: x.amount_paise })),
});

/* ── The demo book ── */

const USUAL_BP: Record<TypeGroup, number> = { health: 1500, motor: 1000, life: 2000, term: 2500, travel: 1200, others: 1000 };
const MODES = ["upi", "bank", "cheque", "upi", "bank"];
const [POOJA, RAHUL, ASHA, VIJAY] = [1, 2, 3, 4].map((n) => `demo-partner-${n}`);

/** Made with the demo book itself: made on the first visit, it would invent money for a policy just added. */
export function seedDemoEarnings(rows: any[]): void {
  state = seed(rows);
}

function seed(rows: any[]): State {
  const today = todayInIndia();
  const s: State = {
    settings: { ...DEFAULT_SETTINGS },
    // Made-up people; the numbers are placeholders, not anyone's phone.
    partners: [
      { id: POOJA, name: "Pooja Nair", kind: "posp", archived: false, usual_bp: 4000, phone: "90000 10001", email: null, code: null, note: "Brings families from her society" },
      { id: RAHUL, name: "Rahul Desai", kind: "posp", archived: false, usual_bp: 4000, phone: "90000 10002", email: null, code: null, note: null },
      { id: ASHA, name: "Asha Menon", kind: "agent", archived: false, usual_bp: 5000, phone: "90000 10003", email: null, code: "AM-1180", note: null },
      { id: VIJAY, name: "Vijay Kulkarni", kind: "agent", archived: false, usual_bp: 5000, phone: "90000 10004", email: null, code: "VK-2231", note: null },
    ],
    records: new Map(), shares: [], payments: [], history: [], typed: new Map(), saveKeys: new Map(), n: 0,
  };
  const thisYear = financialYearStart(today), from = financialYearStart(addDays(thisYear, -1));
  const partners = new Map<string, Partner>(s.partners.map((p) => [p.id, p]));
  const policies = rows.filter((r) => r.status === "done").map(demoPolicy)
    .filter((p) => p.sold_via && p.premium_paise && p.start && p.start >= from && p.start <= today)
    .sort((a, b) => (a.start as string).localeCompare(b.start as string) || a.id.localeCompare(b.id));
  let oldDue = false;
  policies.forEach((p, i) => {
    const age = daysBetween(p.start as string, today), older = (p.start as string) < thisYear;
    // A few are left for the advisor to type, so "Add commission" is on screen too.
    if (p.id === DEMO_RENEWAL.renewal || (i % 9 === 8 && p.id !== DEMO_RENEWAL.previous)) return;
    const rec = newRecord(p.id);
    if (i % 7 === 5) {
      rec.basis = "amount";
      rec.amount_paise = Math.max(500, Math.round((p.premium_paise as number) / 100_000) * 100) * 100;
    } else {
      rec.basis = "percent";
      rec.bp = USUAL_BP[typeGroup(p.insurance_type)] - (brokerKey(p).charCodeAt(brokerKey(p).length - 1) % 3) * 100;
      s.typed.set(typedKey(p), rec.bp);
    }
    const mine: Share[] = [];
    const share = (partner_id: string, bp: number) => mine.push({
      id: `demo-share-${++s.n}`, client_id: p.id, partner_id, part_kind: "percent", bp, amount_paise: null, written_off_at: null,
    });
    if (p.id === DEMO_RENEWAL.previous || i % 5 === 1) share(POOJA, 4000);
    else if (i % 7 === 3) share(RAHUL, 4000);
    else if (i % 11 === 4) share(ASHA, 5000);
    else if (i % 11 === 7 && p.sold_via === "broker") { share(VIJAY, 5000); rec.holder_partner_id = VIJAY; }

    const pays: Payment[] = [];
    const pay = (line: string, amount: number, day: number) => {
      const on = addDays(p.start as string, Math.min(day, age));
      pays.push({
        id: `demo-pay-${++s.n}`, client_id: p.id, share_id: line === "source" ? null : line, amount_paise: amount,
        paid_on: on, mode: MODES[(i + day) % MODES.length], reference: day % 2 ? `UTR ${400000 + i * 37}` : null, note: null, bulk_id: null,
      });
    };
    const work = (list: Payment[]): PolicyCommission => policyCommission(p, { today, settings: s.settings }, rec, mine, list, partners);
    const inLine = work([]).lines.find((l) => l.direction === "in");
    if (inLine) {
      const all = inLine.amount, half = Math.round(all / 200) * 100;
      const k = i % 8;
      if (older) {
        // Last year is settled, but for one that was missed.
        if (!oldDue && age > 280 && mine.length === 0) oldDue = true;
        else pay("source", all, 30 + (i % 20));
      } else if (age > 60) {
        if (rec.holder_partner_id ? i % 2 === 0 : k <= 4) pay("source", all, 28 + (i % 25));
        else if (k === 5) pay("source", half, 45);
      } else if (age > 15) {
        if (k <= 2) pay("source", all, 14);
        else if (k === 3) pay("source", half, 12);
      }
    }
    const out = work(pays).lines.find((l) => l.direction === "out");
    if (out?.status === "pay_now" && (older || i % 3 === 0)) pay(out.key, out.amount, 60);

    const pc = work(pays);
    if (pays.length) rec.frozen_total_paise = pc.total;
    s.records.set(p.id, rec);
    s.shares.push(...mine);
    s.payments.push(...pays);
    s.history.push({ id: `h${++s.n}`, client_id: p.id, area: "commission", action: "set", old: null, new: summary(rec, mine, pc.total), by: "you", at: `${p.start}T10:00:00.000Z` });
    for (const x of pays) {
      s.history.push({ id: `h${++s.n}`, client_id: p.id, area: "payment", action: "add", old: null, by: "you", at: `${x.paid_on}T11:00:00.000Z`,
        new: { direction: x.share_id ? "out" : "in", partner: x.share_id ? mine[0]?.partner_id : rec.holder_partner_id, amount_paise: x.amount_paise } });
    }
  });
  s.history.sort((a, b) => b.at.localeCompare(a.at));
  return s;
}

/* ── The API ── */

export function playgroundEarningsApi(url: string, init: any, store: () => any): Response | null {
  if (!/\/api\/agent\/(earnings\/|partners|commission-payments\/|policies\/[^/]+\/(commission|payments|write-off))/.test(url)) return null;
  const rows: any[] = store().clients ?? [];
  const s = (state ??= seed(rows)); // Already made by seedDemoEarnings, but for a hot reload in dev.
  const method = (init?.method ?? "GET").toUpperCase();
  let body: any = {};
  try { body = JSON.parse(init?.body ?? "{}"); } catch { /* ignore */ }
  const path = url.split("?")[0];
  const at = (re: RegExp) => { const m = path.match(re); return m ? decodeURIComponent(m[1]) : null; };
  const today = todayInIndia();
  const partnerMap = () => new Map<string, Partner>(s.partners.map(({ id, name, kind, archived }) => [id, { id, name, kind, archived }]));
  const missing = bad("NOT_FOUND", "Not found", 404);

  const book = (only?: string) => {
    const policies = rows.filter((r) => r.status === "done" && (!only || r.id === only)).map(demoPolicy);
    const ids = new Set(policies.map((p) => p.id));
    return {
      today, settings: s.settings,
      partners: s.partners.map(({ id, name, kind, archived }) => ({ id, name, kind, archived })),
      partnerDetails: s.partners,
      policies,
      records: [...s.records.values()].filter((r) => ids.has(r.client_id)),
      shares: s.shares.filter((x) => ids.has(x.client_id)),
      payments: s.payments.filter((x) => ids.has(x.client_id)).map(({ idem: _i, ...x }) => x),
    };
  };
  const rowOf = (id: string) => rows.find((r) => r.id === id && r.status === "done");
  const sharesOf = (id: string) => s.shares.filter((x) => x.client_id === id);
  const paysOf = (id: string) => s.payments.filter((x) => x.client_id === id);
  const work = (p: PolicyIn, rec: CommissionRecord | undefined, shares: Share[], pays: Payment[]) =>
    policyCommission(p, { today, settings: s.settings }, rec, shares, pays, partnerMap());
  const pcOf = (id: string) => { const r = rowOf(id); return r ? work(demoPolicy(r), s.records.get(id), sharesOf(id), paysOf(id)) : null; };
  const log = (client_id: string, area: string, action: string, oldV: any, newV: any) =>
    s.history.unshift({ id: `h${++s.n}`, client_id, area, action, old: oldV, new: newV, by: "you", at: new Date().toISOString() });
  const ensure = (id: string) => { let r = s.records.get(id); if (!r) s.records.set(id, (r = newRecord(id))); return r; };
  /** The first payment fixes the total; the last one gone frees it. */
  const settle = (id: string, total: number) => {
    const r = ensure(id);
    r.frozen_total_paise = paysOf(id).length ? r.frozen_total_paise ?? total : null;
    r.version++;
  };
  const pct = (v: any, min = 0) => {
    if (v === null || v === undefined || v === "") return null;
    const bp = Math.round(Number(v) * 100);
    return Number.isFinite(bp) && bp >= min && bp <= 10_000 ? bp : NaN;
  };
  const badDate = (d: any) => !isoDate(d) || d > today;
  const about = (id: string, line: string) => ({
    direction: line === "source" ? "in" : "out",
    partner: line === "source" ? s.records.get(id)?.holder_partner_id ?? null : s.shares.find((x) => x.id === line)?.partner_id ?? null,
  });

  if (path.includes("/api/agent/earnings/data")) return json(book());
  if (path.includes("/api/agent/earnings/days")) {
    const n = Number(body.days);
    if (!Number.isInteger(n) || n < 1 || n > 365) return bad("BAD_DAYS", "Type a number of days from 1 to 365.");
    s.settings = { ...s.settings, expected_days: n };
    return json({ ok: true, days: n });
  }

  const undoBulk = at(/\/api\/agent\/earnings\/receive-bulk\/([^/]+)\/undo/);
  if (undoBulk) {
    const gone = s.payments.filter((x) => x.bulk_id === undoBulk);
    s.payments = s.payments.filter((x) => x.bulk_id !== undoBulk);
    for (const x of gone) { log(x.client_id, "payment", "remove", { amount_paise: x.amount_paise }, null); settle(x.client_id, 0); }
    return json({ ok: true, removed: gone.length });
  }
  if (path.includes("/api/agent/earnings/receive-bulk")) {
    if (badDate(body.paid_on)) return bad("BAD_DATE", "Pick a date that is today or earlier.");
    const bulk = String(body.bulk_id ?? "");
    const done = s.payments.filter((x) => x.bulk_id === bulk);
    if (done.length) return json({ ok: true, bulk_id: bulk, recorded: done.length, skipped: 0, total_paise: done.reduce((a, x) => a + x.amount_paise, 0), repeated: true });
    let recorded = 0, skipped = 0, total = 0;
    for (const it of body.items ?? []) {
      const pc = pcOf(it.client_id);
      const l = pc?.lines.find((x) => x.key === it.line);
      if (!pc || !l || l.direction !== "in" || l.left <= 0) { skipped++; continue; }
      s.payments.push({ id: `demo-pay-${++s.n}`, client_id: pc.policy.id, share_id: null, amount_paise: l.left,
        paid_on: body.paid_on, mode: body.mode, reference: body.reference ?? null, note: null, bulk_id: bulk });
      settle(pc.policy.id, pc.total);
      log(pc.policy.id, "payment", "add", null, { ...about(pc.policy.id, "source"), amount_paise: l.left });
      recorded++; total += l.left;
    }
    if (!recorded) return bad("NOTHING_TO_RECORD", "Nothing ticked has money left to come.");
    return json({ ok: true, bulk_id: bulk, recorded, skipped, total_paise: total });
  }

  const pid = at(/\/api\/agent\/partners\/([^/]+)/);
  if (path.includes("/api/agent/partners")) {
    const p = pid ? s.partners.find((x) => x.id === pid) : undefined;
    if (pid && !p) return missing;
    if (p && method === "DELETE") {
      // Same rule as the server: a partner on any policy can only be archived.
      const on = new Set([...s.shares.filter((x) => x.partner_id === pid).map((x) => x.client_id),
        ...[...s.records.values()].filter((r) => r.holder_partner_id === pid).map((r) => r.client_id)]).size;
      if (on > 0) {
        return json({ error: "PARTNER_IN_USE", policies: on,
          message: `${p.name} is on ${on} ${on === 1 ? "policy" : "policies"}, so they cannot be deleted. Archive them instead.` }, 409);
      }
      s.partners = s.partners.filter((x) => x.id !== pid);
      return json({ ok: true });
    }
    if (p && /\/(archive|restore)$/.test(path)) { p.archived = path.endsWith("/archive"); return json({ ok: true }); }
    const name = String(body.name ?? "").replace(/\s+/g, " ").trim();
    if (!name) return bad("NAME_REQUIRED", "Type the partner's name.");
    if (body.kind !== "posp" && body.kind !== "agent") return bad("KIND_REQUIRED", "Is this a POSP or a partner agent?");
    const usual = pct(body.usual_pct);
    if (Number.isNaN(usual)) return bad("BAD_PCT", "Type the usual share as a % from 0 to 100.");
    if (badPhone(body.phone)) return json(BAD_PHONE, 400);
    const v = { name, kind: body.kind, phone: body.phone || null, email: body.email || null, code: body.code || null, note: body.note || null, usual_bp: usual };
    if (p) { Object.assign(p, v); return json({ ok: true }); }
    const id = `demo-partner-${100 + ++s.n}`;
    s.partners.push({ id, archived: false, ...v });
    return json({ ok: true, id });
  }

  const payId = at(/\/api\/agent\/commission-payments\/([^/]+)/);
  if (payId) {
    const x = s.payments.find((p) => p.id === payId);
    if (!x) return missing;
    const id = x.client_id, line = x.share_id ?? "source", total = pcOf(id)!.total;
    if (method === "PATCH") {
      if (badDate(body.paid_on)) return bad("BAD_DATE", "Pick a date that is today or earlier.");
      const without = work(demoPolicy(rowOf(id)), s.records.get(id), sharesOf(id), paysOf(id).filter((p) => p.id !== payId));
      const refused = checkPayment(without, line, body.amount_paise, body.allow_over === true || body.amount_paise <= x.amount_paise);
      if (refused) return refuse(refused);
      const old = { ...about(id, line), amount_paise: x.amount_paise };
      Object.assign(x, { amount_paise: body.amount_paise, paid_on: body.paid_on, mode: body.mode });
      log(id, "payment", "change", old, { ...about(id, line), amount_paise: x.amount_paise });
      settle(id, total);
      return json({ ok: true });
    }
    s.payments = s.payments.filter((p) => p.id !== payId);
    log(id, "payment", "remove", { ...about(id, line), amount_paise: x.amount_paise }, null);
    settle(id, total);
    return json({ ok: true });
  }

  const id = at(/\/api\/agent\/policies\/([^/]+)\/(?:commission|payments|write-off)/);
  const row = id ? rowOf(id) : undefined;
  if (!id || !row) return missing;
  const before = pcOf(id)!;
  const old = s.records.get(id);

  if (path.endsWith("/payments")) {
    const again = body.idem ? s.payments.find((x) => x.idem === body.idem) : undefined;
    if (again) return json({ ok: true, id: again.id, repeated: true });
    if (badDate(body.paid_on)) return bad("BAD_DATE", "Pick a date that is today or earlier.");
    const refused = checkPayment(before, body.line, body.amount_paise, body.allow_over === true);
    if (refused) return refuse(refused);
    const x = { id: `demo-pay-${++s.n}`, client_id: id, share_id: body.line === "source" ? null : body.line, amount_paise: body.amount_paise,
      paid_on: body.paid_on, mode: body.mode, reference: body.reference ?? null, note: body.note ?? null, bulk_id: null, idem: body.idem ?? null };
    s.payments.push(x);
    settle(id, before.total);
    log(id, "payment", "add", null, { ...about(id, body.line), amount_paise: x.amount_paise });
    return json({ ok: true, id: x.id });
  }

  if (path.endsWith("/commission-card")) {
    if (s.saveKeys.get(id) === body.save_key) return json({ ok: true, version: old?.version ?? 0, repeated: true });
    const now = demoBrokerOf(row), seen = body.seen_broker ?? {};
    if ((old?.version ?? 0) !== body.version || (now.sold_via ?? null) !== (seen.sold_via ?? null) || (now.broker_id ?? null) !== (seen.broker_id ?? null)) {
      return bad("STALE", "This policy was changed somewhere else. Reload the page and try again.", 409);
    }
    const c = body.commission;
    const bp = c?.pct !== undefined ? pct(c.pct) : null;
    if (Number.isNaN(bp)) return bad("BAD_PCT", "Type the commission as a % from 0 to 100, with at most two decimals.");
    const rec: CommissionRecord = { ...(old ?? newRecord(id)) };
    if (c) { rec.basis = bp !== null ? "percent" : "amount"; rec.bp = bp; rec.amount_paise = bp !== null ? null : c.amount_paise; }
    const typedAnew = rec.basis !== (old?.basis ?? "rate") || rec.bp !== (old?.bp ?? null) || rec.amount_paise !== (old?.amount_paise ?? null);
    if (typedAnew) rec.frozen_total_paise = null;
    if (body.start_date) rec.earned_on = body.start_date;
    let shares = sharesOf(id);
    if (body.share === null) { shares = []; rec.holder_partner_id = null; }
    else if (body.share) {
      const had = shares[0]?.partner_id === body.share.partner_id ? shares[0] : null;
      if (!s.partners.some((p) => p.id === body.share.partner_id)) return bad("BAD_PARTNER", "Pick the partner from your list.");
      shares = [{ id: had?.id ?? `demo-share-${++s.n}`, client_id: id, partner_id: body.share.partner_id, part_kind: "percent",
        bp: pct(body.share.pct, 1), amount_paise: null, written_off_at: null }];
      rec.holder_partner_id = body.share.way === "they_sold" ? body.share.partner_id : null;
    }
    const b = body.broker;
    const policy: PolicyIn = b ? { ...demoPolicy(row), sold_via: b.sold_via, broker_id: b.broker_id ?? null, broker_other_name: b.broker_other_name ?? null } : demoPolicy(row);
    const pays: Payment[] = paysOf(id);
    let after = work(policy, rec, shares, pays);
    if (after.issue === "needs_premium") return bad("NEEDS_PREMIUM", "This policy has no premium, so a % cannot be worked out. Type the commission in rupees.");
    if (after.issue === "not_added" && (body.share || body.payments?.length)) return bad("NO_COMMISSION", "Type the commission first.");
    const refused = checkEdit(before, after, body.allow_over === true);
    if (refused) return refuse(refused);
    const added: Payment[] = [];
    for (const x of body.payments ?? []) {
      const line = x.line === "source" ? "source" : after.way === "i_give" ? shares[0]?.id : undefined;
      if (!line) return bad("NO_LINE", "There is no partner to pay on this policy.");
      if (badDate(x.paid_on)) return bad("BAD_DATE", "Pick a date that is today or earlier.");
      const no = checkPayment(after, line, x.amount_paise, body.allow_over === true);
      if (no) return refuse(no);
      added.push({ id: `demo-pay-${++s.n}`, client_id: id, share_id: line === "source" ? null : line, amount_paise: x.amount_paise,
        paid_on: x.paid_on, mode: x.mode, reference: null, note: null, bulk_id: null });
      after = work(policy, rec, shares, [...pays, ...added]);
    }
    if (b && !saveDemoBroker(row, b)) return bad("BAD_BROKER", "That broker is no longer in the list. Pick another.");
    s.saveKeys.set(id, body.save_key);
    if (!c && body.share === undefined && !body.start_date && !added.length) return json({ ok: true, version: old?.version ?? 0 });
    const hadSummary = old && before.issue === null ? summary(old, sharesOf(id), before.total) : null;
    s.shares = [...s.shares.filter((x) => x.client_id !== id), ...shares];
    s.payments.push(...added);
    s.records.set(id, { ...rec, version: old?.version ?? 0 });
    settle(id, after.total);
    if (rec.basis === "percent" && c) s.typed.set(typedKey(policy), rec.bp as number);
    const nowSummary = summary(rec, shares, after.total);
    if (JSON.stringify(hadSummary) !== JSON.stringify(nowSummary)) log(id, "commission", hadSummary ? "change" : "set", hadSummary, nowSummary);
    for (const x of added) log(id, "payment", "add", null, { ...about(id, x.share_id ?? "source"), amount_paise: x.amount_paise });
    return json({ ok: true, version: s.records.get(id)!.version });
  }

  if (method === "GET") {
    const g = typeGroup(row.insurance_type), last_typed: Record<string, number> = {};
    for (const [k, v] of s.typed) { const [group, key] = k.split("|"); if (group === g) last_typed[key] = v; }
    const was = row.renewed_from && g !== "life" && g !== "term" ? rowOf(row.renewed_from) : undefined;
    const wasRec = was ? s.records.get(was.id) : undefined, wasShare = was ? sharesOf(was.id)[0] : undefined;
    return json({
      ...book(id), broker: demoBrokerOf(row), last_typed,
      last_year: was ? {
        broker: { ...demoBrokerOf(was), broker_ref: undefined }, bp: wasRec?.basis === "percent" ? wasRec.bp : null,
        share: wasShare ? { partner_id: wasShare.partner_id, bp: wasShare.bp, way: wasRec?.holder_partner_id === wasShare.partner_id ? "they_sold" : "i_give" } : null,
      } : null,
      history: s.history.filter((h) => h.client_id === id).map(({ client_id: _c, ...h }) => h),
      broker_history: demoBrokerLog(id),
    });
  }
  if (method === "DELETE") {
    if (before.moneyRecorded) return bad("HAS_MONEY", "Money is recorded on this policy. Remove the payments first.");
    s.records.delete(id);
    s.shares = s.shares.filter((x) => x.client_id !== id);
    log(id, "commission", "remove", null, null);
    return json({ ok: true });
  }
  return missing;
}
