/**
 * Playground (demo) fakes for Earnings (services/commissionRoutes.ts on the server). Same
 * endpoints, same rules: every total, line and refusal comes from shared/commission.ts, exactly
 * as on the server. Nothing is saved; a reload starts the demo book again.
 *
 * The demo book: rates for every demo broker (Travel left empty for Mitra and for "Any other
 * broker", so two policies show "no rate yet"), four made-up partners, shares on some policies, and payments on most money that was
 * due, with a few late, one part paid and one written off. Fixed per policy, never random.
 */
import {
  checkEdit, checkPayment, policyCommission, TYPE_GROUPS,
  type CommissionRecord, type Partner, type Payment, type PolicyIn, type RateRow, type Settings, type Share, type TypeGroup,
} from "@shared/commission";
import { addDays, financialYearStart, isoDate, periodStart, printedPremiumPaise, todayInIndia } from "@shared/commissionBase";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const bad = (error: string, message: string, status = 400) => json({ error, message }, status);

interface PartnerDetail extends Partner { phone: string | null; email: string | null; code: string | null; note: string | null }
interface Hist { id: string; client_id: string; area: string; action: string; old: any; new: any; by: string; at: string }
interface State {
  settings: Settings;
  rates: RateRow[];
  partners: PartnerDetail[];
  records: Map<string, CommissionRecord>;
  shares: Share[];
  payments: (Payment & { idem?: string | null })[];
  history: Hist[];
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

/* ── The demo book ── */

const BASE_RATE: Record<TypeGroup, number> = { health: 1500, motor: 1000, life: 2000, term: 2500, travel: 1200, others: 1000 };
const MODES = ["upi", "bank", "cheque", "upi", "bank"];

function seed(rows: any[]): State {
  const today = todayInIndia();
  const s: State = {
    settings: { posp_bp: 4000, partner_bp: 5000, default_payer: "me", expected_days: 45, track_from: financialYearStart(today) },
    rates: [],
    // Made-up people; the numbers are placeholders, not anyone's phone.
    partners: [
      { id: "demo-partner-1", name: "Pooja Nair", kind: "posp", archived: false, phone: "90000 10001", email: null, code: null, note: "Brings families from her society" },
      { id: "demo-partner-2", name: "Rahul Desai", kind: "posp", archived: false, phone: "90000 10002", email: null, code: null, note: null },
      { id: "demo-partner-3", name: "Asha Menon", kind: "agent", archived: false, phone: "90000 10003", email: null, code: "AM-1180", note: null },
      { id: "demo-partner-4", name: "Vijay Kulkarni", kind: "agent", archived: false, phone: "90000 10004", email: null, code: "VK-2231", note: "Holds the Sahyog payout on our shared policies" },
    ],
    records: new Map(), shares: [], payments: [], history: [], n: 0,
  };
  for (let b = 1; b <= 8; b++) {
    for (const g of TYPE_GROUPS) {
      if (b === 2 && g === "travel") continue; // the one empty box: "needs a rate"
      s.rates.push({ row_kind: "broker", broker_id: `demo-broker-${b}`, type_group: g, bp: BASE_RATE[g] - (b % 3) * 100 });
    }
  }
  for (const g of TYPE_GROUPS) {
    s.rates.push({ row_kind: "direct", broker_id: null, type_group: g, bp: BASE_RATE[g] - 300 });
    if (g !== "travel") s.rates.push({ row_kind: "any_other", broker_id: null, type_group: g, bp: BASE_RATE[g] - 200 });
  }

  const policies = rows.filter((r) => r.status === "done").map(demoPolicy)
    .filter((p) => p.sold_via && p.premium_paise && p.start)
    .sort((a, b) => a.id.localeCompare(b.id));
  const partnerMap = new Map<string, Partner>(s.partners.map((p) => [p.id, p]));
  let wroteOff = false;
  policies.forEach((p, i) => {
    const rec: CommissionRecord = {
      client_id: p.id, basis: "rate", bp: null, amount_paise: null, holder_partner_id: null, earned_on: null,
      expected_on: null, written_off_at: null, frozen_total_paise: null, note: null, version: 1,
    };
    const mine: Share[] = [];
    const share = (partner: string, bp: number) => mine.push({
      id: `demo-share-${++s.n}`, client_id: p.id, partner_id: partner, part_kind: "percent", bp, amount_paise: null, written_off_at: null,
    });
    if (i % 9 === 1) share("demo-partner-1", 4000);
    else if (i % 9 === 4) share("demo-partner-2", 4000);
    else if (i % 11 === 3) share("demo-partner-3", 5000);
    else if (i % 11 === 7) { share("demo-partner-4", 5000); if (p.sold_via === "broker") rec.holder_partner_id = "demo-partner-4"; }

    const pc = policyCommission(p, { today, settings: s.settings, rates: s.rates }, rec, mine, [], partnerMap);
    if (pc.issue) return;
    const pays: Payment[] = [];
    for (const l of pc.lines) {
      // Only money due since tracking began: older money stays "Before tracking", as for an advisor starting today.
      if (!l.expected || l.expected >= today || l.expected < (s.settings.track_from ?? "") || l.amount <= 0) continue;
      const k = i % 10;
      const on = (d: number) => { const x = addDays(l.expected as string, d); return x > today ? today : x; };
      const pay = (amount: number, d: number) => pays.push({
        id: `demo-pay-${++s.n}`, client_id: p.id, share_id: l.key === "source" ? null : l.key, amount_paise: amount,
        paid_on: on(d), mode: MODES[(i + d) % MODES.length], reference: d % 2 ? `UTR ${String(400000 + i * 37).slice(0, 6)}` : null, note: null, bulk_id: null,
      });
      if (l.direction === "in") {
        if (k <= 6) pay(l.amount, 6 + (i % 5));
        else if (k === 7) pay(Math.floor(l.amount / 2), 9);
      } else if (k <= 5 && i % 4 !== 0) pay(l.amount, 12);
    }
    const late = pc.lines.find((l) => l.direction === "in" && l.status === "late" && l.daysLate > 120);
    if (!wroteOff && late && i % 10 === 9) { rec.written_off_at = new Date().toISOString(); wroteOff = true; }
    if (pays.length || rec.written_off_at) rec.frozen_total_paise = pc.total;
    if (mine.length || pays.length || rec.written_off_at) {
      s.records.set(p.id, rec);
      s.shares.push(...mine);
      s.payments.push(...pays);
      if (mine.length) s.history.push({ id: `h${++s.n}`, client_id: p.id, area: "commission", action: "set", old: null, new: { total: pc.total }, by: "you", at: `${p.start}T10:00:00.000Z` });
      for (const x of pays) s.history.push({ id: `h${++s.n}`, client_id: p.id, area: "payment", action: "add", old: null, new: { amount_paise: x.amount_paise }, by: "you", at: `${x.paid_on}T10:00:00.000Z` });
    }
  });
  s.history.sort((a, b) => b.at.localeCompare(a.at));
  return s;
}

/* ── The API ── */

export function playgroundEarningsApi(url: string, init: any, store: () => any): Response | null {
  if (!/\/api\/agent\/(earnings\/|partners|commission-payments\/|policies\/[^/]+\/(commission|payments|write-off))/.test(url)) return null;
  const rows: any[] = store().clients ?? [];
  const s = (state ??= seed(rows));
  const method = (init?.method ?? "GET").toUpperCase();
  let body: any = {};
  try { body = JSON.parse(init?.body ?? "{}"); } catch { /* ignore */ }
  const at = (re: RegExp) => { const m = url.match(re); return m ? decodeURIComponent(m[1]) : null; };
  const today = todayInIndia();
  const partnerMap = () => new Map<string, Partner>(s.partners.map(({ id, name, kind, archived }) => [id, { id, name, kind, archived }]));

  const book = (only?: string) => {
    const policies = rows.filter((r) => r.status === "done" && (!only || r.id === only)).map(demoPolicy);
    const ids = new Set(policies.map((p) => p.id));
    return {
      today, settings: s.settings, rates: s.rates,
      partners: s.partners.map(({ id, name, kind, archived }) => ({ id, name, kind, archived })),
      partnerDetails: s.partners,
      policies,
      records: [...s.records.values()].filter((r) => ids.has(r.client_id)),
      shares: s.shares.filter((x) => ids.has(x.client_id)),
      payments: s.payments.filter((x) => ids.has(x.client_id)).map(({ idem: _i, ...x }) => x),
    };
  };
  const ensure = (id: string): CommissionRecord => {
    let r = s.records.get(id);
    if (!r) {
      r = { client_id: id, basis: "rate", bp: null, amount_paise: null, holder_partner_id: null, earned_on: null, expected_on: null,
        written_off_at: null, frozen_total_paise: null, note: null, version: 1 };
      s.records.set(id, r);
    }
    return r;
  };
  const pcOf = (id: string, rec = s.records.get(id), shares = s.shares.filter((x) => x.client_id === id)) => {
    const row = rows.find((r) => r.id === id && r.status === "done");
    if (!row) return null;
    return policyCommission(demoPolicy(row), { today, settings: s.settings, rates: s.rates }, rec, shares,
      s.payments.filter((x) => x.client_id === id), partnerMap());
  };
  const log = (client_id: string, area: string, action: string, oldV: any, newV: any) =>
    s.history.unshift({ id: `h${++s.n}`, client_id, area, action, old: oldV, new: newV, by: "you", at: new Date().toISOString() });
  const freeze = (id: string, total: number) => {
    const r = ensure(id);
    if (r.frozen_total_paise == null) { r.frozen_total_paise = total; log(id, "commission", "freeze", null, { total }); }
    r.version++;
  };
  const unfreezeIfClear = (id: string) => {
    const r = s.records.get(id);
    if (!r || r.written_off_at || r.frozen_total_paise == null) return;
    if (s.payments.some((x) => x.client_id === id) || s.shares.some((x) => x.client_id === id && x.written_off_at)) return;
    log(id, "commission", "unfreeze", { total: r.frozen_total_paise }, null);
    r.frozen_total_paise = null;
    r.version++;
  };
  const pct = (v: any, min = 0) => {
    if (v === null || v === undefined || v === "") return null;
    const n = Number(v);
    const bp = Math.round(n * 100);
    return Number.isFinite(n) && Math.abs(n * 100 - bp) < 1e-6 && bp >= min && bp <= 10000 ? bp : NaN;
  };
  const missing = bad("NOT_FOUND", "Not found", 404);

  if (url.includes("/api/agent/earnings/data")) return json(book());

  if (url.includes("/api/agent/earnings/rates")) {
    const next: RateRow[] = [];
    for (const r of body.rates ?? []) {
      const bp = pct(r.pct);
      if (bp === null) continue;
      if (Number.isNaN(bp)) return bad("BAD_PCT", "Rates are a % from 0 to 100, with at most two decimals.");
      next.push({ row_kind: r.row_kind, broker_id: r.row_kind === "broker" ? r.broker_id : null, type_group: r.type_group, bp });
    }
    const st = body.settings ?? {};
    const posp = pct(st.posp_pct, 1), partner = pct(st.partner_pct, 1);
    if (Number.isNaN(posp) || Number.isNaN(partner)) return bad("BAD_PCT", "Shares are a % from 0.01 to 100.");
    s.rates = next;
    s.settings = {
      posp_bp: posp, partner_bp: partner, default_payer: st.default_payer === "partner" ? "partner" : "me",
      expected_days: Number(st.expected_days ?? 45),
      track_from: st.track_from === undefined ? s.settings.track_from : isoDate(st.track_from) ?? financialYearStart(today),
    };
    return json({ ok: true, saved: next.length, track_from: s.settings.track_from });
  }

  const undoBulk = at(/\/api\/agent\/earnings\/receive-bulk\/([^/]+)\/undo/);
  if (undoBulk) {
    const gone = s.payments.filter((x) => x.bulk_id === undoBulk);
    if (!gone.length) return json({ ok: true, removed: 0, repeated: true });
    s.payments = s.payments.filter((x) => x.bulk_id !== undoBulk);
    for (const x of gone) log(x.client_id, "payment", "remove", { amount_paise: x.amount_paise }, null);
    for (const id of new Set(gone.map((x) => x.client_id))) unfreezeIfClear(id);
    return json({ ok: true, removed: gone.length });
  }
  if (url.includes("/api/agent/earnings/receive-bulk")) {
    const bulk = String(body.bulk_id ?? "");
    const already = s.payments.filter((x) => x.bulk_id === bulk).length;
    if (already) return json({ ok: true, bulk_id: bulk, recorded: already, repeated: true });
    let recorded = 0, skipped = 0, total = 0;
    for (const it of body.items ?? []) {
      const pc = pcOf(it.client_id);
      const l = pc?.lines.find((x) => x.key === it.line);
      if (!pc || !l || l.direction !== "in" || l.balance <= 0 || l.status === "written_off") { skipped++; continue; }
      freeze(pc.policy.id, pc.total);
      s.payments.push({ id: `demo-pay-${++s.n}`, client_id: pc.policy.id, share_id: l.key === "source" ? null : l.key, amount_paise: l.balance,
        paid_on: body.paid_on, mode: body.mode, reference: body.reference ?? null, note: null, bulk_id: bulk });
      log(pc.policy.id, "payment", "add", null, { amount_paise: l.balance, bulk: true });
      recorded++; total += l.balance;
    }
    if (!recorded) return bad("NOTHING_TO_RECORD", "Nothing ticked has money left to come.");
    return json({ ok: true, bulk_id: bulk, recorded, skipped, total_paise: total });
  }

  const pid = at(/\/api\/agent\/partners\/([^/?]+)/);
  if (url.includes("/api/agent/partners")) {
    if (pid && method === "DELETE") {
      const p = s.partners.find((x) => x.id === pid);
      if (!p) return missing;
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
    if (pid && /\/(archive|restore)$/.test(url.split("?")[0])) {
      const p = s.partners.find((x) => x.id === pid);
      if (!p) return missing;
      p.archived = url.split("?")[0].endsWith("/archive");
      return json({ ok: true });
    }
    const name = String(body.name ?? "").replace(/\s+/g, " ").trim();
    if (!name) return bad("NAME_REQUIRED", "Type the partner's name.");
    if (body.kind !== "posp" && body.kind !== "agent") return bad("KIND_REQUIRED", "Is this a POSP or a partner agent?");
    const v = { name, kind: body.kind, phone: body.phone || null, email: body.email || null, code: body.code || null, note: body.note || null };
    if (pid) {
      const p = s.partners.find((x) => x.id === pid);
      if (!p) return missing;
      Object.assign(p, v);
      return json({ ok: true });
    }
    const id = `demo-partner-${++s.n}`;
    s.partners.push({ id, archived: false, ...v });
    return json({ ok: true, id });
  }

  const payId = at(/\/api\/agent\/commission-payments\/([^/?]+)/);
  if (payId) {
    const x = s.payments.find((p) => p.id === payId);
    if (!x) return missing;
    s.payments = s.payments.filter((p) => p.id !== payId);
    log(x.client_id, "payment", "remove", { amount_paise: x.amount_paise }, null);
    unfreezeIfClear(x.client_id);
    return json({ ok: true });
  }

  const id = at(/\/api\/agent\/policies\/([^/]+)\/(?:commission|payments|write-off)/);
  if (!id || !rows.some((r) => r.id === id && r.status === "done")) return missing;
  const before = pcOf(id)!;

  if (url.includes("/payments")) {
    if (body.idem && s.payments.some((x) => x.idem === body.idem)) {
      return json({ ok: true, id: s.payments.find((x) => x.idem === body.idem)!.id, repeated: true });
    }
    if (!isoDate(body.paid_on) || body.paid_on > today) return bad("BAD_DATE", "Pick a date that is today or earlier.");
    const refused = checkPayment(before, body.line, body.amount_paise);
    if (refused) return bad(refused.error, refused.message);
    freeze(id, before.total);
    const x = { id: `demo-pay-${++s.n}`, client_id: id, share_id: body.line === "source" ? null : body.line, amount_paise: body.amount_paise,
      paid_on: body.paid_on, mode: body.mode, reference: body.reference ?? null, note: body.note ?? null, bulk_id: null, idem: body.idem ?? null };
    s.payments.push(x);
    log(id, "payment", "add", null, { amount_paise: x.amount_paise });
    return json({ ok: true, id: x.id });
  }

  if (url.includes("/write-off")) {
    const l = before.lines.find((x) => x.key === body.line);
    if (!l) return bad("NO_LINE", "That part is not on this policy.");
    const rec = ensure(id);
    const share = s.shares.find((x) => x.id === body.line);
    if (body.undo) {
      if (body.line === "source") rec.written_off_at = null; else if (share) share.written_off_at = null;
      log(id, "line", "undo_write_off", null, null);
      unfreezeIfClear(id);
    } else {
      if (l.balance <= 0 || l.status === "written_off" || l.status === "not_payable") return bad("NOTHING_LEFT", "Nothing is left to write off on this part.");
      freeze(id, before.total);
      if (body.line === "source") rec.written_off_at = new Date().toISOString(); else if (share) share.written_off_at = new Date().toISOString();
      log(id, "line", "write_off", null, { left_paise: l.balance });
    }
    rec.version++;
    return json({ ok: true });
  }

  // The policy's commission.
  if (method === "GET") {
    return json({ ...book(id), history: s.history.filter((h) => h.client_id === id).map(({ client_id: _c, ...h }) => h) });
  }
  if (method === "DELETE") {
    if (before.moneyRecorded) return bad("HAS_MONEY", "Money is recorded on this policy. Remove the payments and write-offs first.");
    s.records.delete(id);
    s.shares = s.shares.filter((x) => x.client_id !== id);
    log(id, "commission", "remove", null, null);
    return json({ ok: true });
  }
  const old = s.records.get(id);
  if (old && body.version != null && Number(body.version) !== old.version) return bad("STALE", "Someone changed this. Reload the page and try again.", 409);
  const basis = body.basis;
  const bp = basis === "percent" ? pct(body.pct) : null;
  const amount = basis === "amount" ? body.amount_paise : null;
  if (basis === "percent" && (bp === null || Number.isNaN(bp))) return bad("BAD_PCT", "Type the % of the premium.");
  const handChanged = basis !== (old?.basis ?? "rate") || bp !== (old?.bp ?? null) || amount !== (old?.amount_paise ?? null);
  const next: CommissionRecord = {
    client_id: id, basis, bp, amount_paise: amount, holder_partner_id: body.holder_partner_id ?? null,
    earned_on: body.earned_on ?? null, expected_on: body.expected_on ?? null, written_off_at: old?.written_off_at ?? null,
    frozen_total_paise: handChanged ? null : old?.frozen_total_paise ?? null, note: body.note ?? null, version: (old?.version ?? 0) + 1,
  };
  const shares: Share[] = (body.shares ?? []).map((x: any) => {
    const had = s.shares.find((y) => y.client_id === id && y.partner_id === x.partner_id);
    return { id: had?.id ?? `demo-share-${++s.n}`, client_id: id, partner_id: x.partner_id, part_kind: x.part_kind,
      bp: x.part_kind === "percent" ? pct(x.pct, 1) : null, amount_paise: x.part_kind === "amount" ? x.amount_paise : null,
      written_off_at: had?.written_off_at ?? null };
  });
  const after = pcOf(id, next, shares)!;
  if (after.issue && after.issue !== "needs_date") {
    return bad(after.issue.toUpperCase(), after.issue === "needs_look" ? "The partners' parts add up to more than the commission."
      : after.issue === "needs_rate" ? "There is no rate for this broker and type yet. Add it in My rates, or type the commission yourself."
      : after.issue === "needs_premium" ? "This policy has no premium on record, so a % cannot be worked out. Type the amount instead."
      : "Set who this policy was sold through, or type the commission yourself.");
  }
  const refused = checkEdit(before, after);
  if (refused) return bad(refused.error, refused.message);
  if (before.moneyRecorded) next.frozen_total_paise = handChanged ? after.total : old?.frozen_total_paise ?? after.total;
  s.records.set(id, next);
  s.shares = [...s.shares.filter((x) => x.client_id !== id), ...shares];
  log(id, "commission", old ? "change" : "set", old ? { total: before.total } : null, { total: after.total });
  return json({ ok: true, version: next.version });
}
