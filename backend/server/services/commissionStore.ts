/**
 * Commission, partners and money in and out
 * (docs/plans/2026-12-16-broker-commission-earnings.md, section 21).
 *
 * Entirely manual: every value here was typed or picked by the advisor. Nothing is read off a
 * document or a statement, no model is called. A policy counts only once its commission is saved.
 *
 * Reads hand the page the advisor's "book" (settings, partners, finished policies with their
 * premium and start date, records, shares, payments); shared/commission.ts works out every line
 * and total from it, in the page and here. Every write locks the policy's record, works the policy
 * out again with the same module, checks it, and logs what changed, all in one transaction.
 *
 * Every query carries the agent id verified from the JWT. Money in whole paise, percentages in
 * basis points.
 */
import type { Db, SaveResult } from "./policyValueStore";
import { isId, type RunTx } from "./bookStore";
import { BAD_PHONE, BROKER_GONE, brokerUsable, clean, readBrokerChoice, readPhone, type BrokerChoice } from "./brokerStore";
import {
  brokerKey, cardCannotShow, checkEdit, checkPayment, policyCommission, typeGroup, DEFAULT_SETTINGS,
  type Book, type CommissionRecord, type Partner, type PolicyCommission, type PolicyIn, type Refusal,
  type Share, type Payment,
} from "../../../shared/commission";
import { isoDate, periodStart, printedPremiumPaise, todayInIndia } from "../../../shared/commissionBase";

const bad = (error: string, message: string, status = 400): SaveResult => ({ status, body: { error, message } });
const notFound = (what = "Policy") => bad("NOT_FOUND", `${what} not found`, 404);
/** A refusal from the shared checks; `confirm` tells the page it may ask and send allow_over. */
const refuse = (r: Refusal): SaveResult => ({ status: 400, body: { error: r.error, message: r.message, ...(r.confirm ? { confirm: true } : {}) } });
const stale = () => bad("STALE", "This policy was changed somewhere else. Reload the page and try again.", 409);
const oldEntry = () => bad("OLD_ENTRY", "This policy has an older entry that cannot be changed here. Please write to us and we will fix it.", 409);
/** For pages opened before the redesign: they would save what the new card cannot show. */
export const pageChanged = (): SaveResult => bad("PAGE_CHANGED", "This page has changed. Reload it.", 409);
const MODES = ["upi", "bank", "cheque", "cash", "other"];
export const BULK_MAX = 500;

/** "15", "15.5", 15.25 -> basis points (1525). Null when empty; NaN when not a valid %. */
export function readPct(v: unknown, min = 0): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = typeof v === "number" ? v : Number(String(v).trim());
  if (!Number.isFinite(n)) return NaN;
  const bp = Math.round(n * 100);
  return Math.abs(n * 100 - bp) < 1e-6 && bp >= min && bp <= 10_000 ? bp : NaN;
}
const isPaise = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0 && v < 1e13;

/* ── Reading the book ───────────────────────────────────────────────────── */

const POLICY_COLS = `
  id, policyholder_name, insurer, insurance_type, sold_via, broker_id, broker_other_name, expiry_date::text AS expiry_date,
  coalesce(nullif(policy_identifier, ''), extracted_data->>'policy_number') AS policy_number,
  extracted_data->'premium' AS x_premium,
  extracted_data->'annualised_premium' AS x_annual,
  extracted_data->>'premium_frequency' AS x_freq,
  report_data->'premium' AS h_premium,
  extracted_data->>'start_date' AS x_start,
  extracted_data->>'policy_start_date' AS x_policy_start,
  extracted_data->>'trip_start_date' AS x_trip_start,
  extracted_data->>'project_start_date' AS x_project_start,
  report_data->'policy_timeline'->>'policy_expiry_date' AS h_expiry,
  report_data->'policy_timeline'->'policy_tenure_years' AS h_tenure`;

export function toPolicyIn(r: any): PolicyIn {
  return {
    id: r.id,
    label: (r.policyholder_name || "").trim() || "Policy",
    policy_number: r.policy_number ?? null,
    insurer: r.insurer ?? null,
    insurance_type: r.insurance_type ?? null,
    sold_via: r.sold_via ?? null,
    broker_id: r.broker_id ?? null,
    broker_other_name: r.broker_other_name ?? null,
    premium_paise: printedPremiumPaise(r),
    start: periodStart(r),
  };
}

const toRecord = (r: any): CommissionRecord => ({
  client_id: r.client_id, basis: r.basis, bp: r.bp ?? null,
  amount_paise: r.amount_paise == null ? null : Number(r.amount_paise),
  holder_partner_id: r.holder_partner_id ?? null,
  earned_on: isoDate(r.earned_on_text), expected_on: isoDate(r.expected_on_text),
  written_off_at: r.written_off_at ? new Date(r.written_off_at).toISOString() : null,
  frozen_total_paise: r.frozen_total_paise == null ? null : Number(r.frozen_total_paise),
  note: r.note ?? null, version: r.version,
});
const toShare = (r: any): Share => ({
  id: r.id, client_id: r.client_id, partner_id: r.partner_id, part_kind: r.part_kind, bp: r.bp ?? null,
  amount_paise: r.amount_paise == null ? null : Number(r.amount_paise),
  written_off_at: r.written_off_at ? new Date(r.written_off_at).toISOString() : null,
});
const toPayment = (r: any): Payment => ({
  id: r.id, client_id: r.client_id, share_id: r.share_id ?? null, amount_paise: Number(r.amount_paise),
  paid_on: isoDate(r.paid_on_text) as string, mode: r.mode, reference: r.reference ?? null, note: r.note ?? null,
  bulk_id: r.bulk_id ?? null,
});

const REC_COLS = `client_id, basis, bp, amount_paise, holder_partner_id, earned_on::text AS earned_on_text,
  expected_on::text AS expected_on_text, written_off_at, frozen_total_paise, note, version`;

/** The advisor's book: everything Earnings and the policy card need. `only` = one policy. */
export async function loadBook(db: Db, agentId: string, only?: string[]): Promise<Book & { partnerDetails: any[]; rates: any[] }> {
  const one = only && only.length > 0;
  const pol = await db.query(
    `SELECT ${POLICY_COLS} FROM clients WHERE agent_id = $1 AND status = 'done'${one ? " AND id = ANY($2::uuid[])" : ""}
      ORDER BY id`, one ? [agentId, only] : [agentId]);
  const ids = one ? only : null;
  const where = (alias = "") => `${alias}agent_id = $1${ids ? ` AND ${alias}client_id = ANY($2::uuid[])` : ""}`;
  const args = ids ? [agentId, ids] : [agentId];
  const [settings, rates, partners, recs, shares, pays] = await Promise.all([
    db.query(`SELECT posp_bp, partner_bp, default_payer, expected_days, track_from::text AS track_from
                FROM commission_settings WHERE agent_id = $1`, [agentId]),
    // Not used any more: sent only so a page opened before the redesign still loads.
    db.query(`SELECT row_kind, broker_id, type_group, bp FROM commission_rates WHERE agent_id = $1`, [agentId]),
    db.query(`SELECT id, name, kind, phone, email, code, note, usual_bp, archived_at FROM commission_partners
               WHERE agent_id = $1 ORDER BY archived_at NULLS FIRST, lower(name)`, [agentId]),
    db.query(`SELECT ${REC_COLS} FROM policy_commissions WHERE ${where()}`, args),
    db.query(`SELECT id, client_id, partner_id, part_kind, bp, amount_paise, written_off_at FROM commission_shares
               WHERE ${where()} ORDER BY created_at, id`, args),
    db.query(`SELECT id, client_id, share_id, amount_paise, paid_on::text AS paid_on_text, mode, reference, note, bulk_id
                FROM commission_payments WHERE ${where()} ORDER BY paid_on, created_at, id`, args),
  ]);
  const s = settings.rows[0];
  return {
    today: todayInIndia(),
    settings: s ? {
      posp_bp: s.posp_bp ?? null, partner_bp: s.partner_bp ?? null, default_payer: s.default_payer,
      expected_days: s.expected_days, track_from: isoDate(s.track_from),
    } : { ...DEFAULT_SETTINGS },
    rates: rates.rows.map((r: any) => ({ row_kind: r.row_kind, broker_id: r.broker_id ?? null, type_group: r.type_group, bp: r.bp })),
    partners: partners.rows.map((p: any): Partner => ({ id: p.id, name: p.name, kind: p.kind, archived: !!p.archived_at })),
    partnerDetails: partners.rows.map((p: any) => ({
      id: p.id, name: p.name, kind: p.kind, phone: p.phone ?? null, email: p.email ?? null, code: p.code ?? null,
      note: p.note ?? null, usual_bp: p.usual_bp ?? null, archived: !!p.archived_at,
    })),
    policies: pol.rows.map(toPolicyIn),
    records: recs.rows.map(toRecord),
    shares: shares.rows.map(toShare),
    payments: pays.rows.map(toPayment),
  };
}

export async function earningsData(db: Db, agentId: string): Promise<SaveResult> {
  return { status: 200, body: await loadBook(db, agentId) };
}

/** Broker ids and "direct": the ones a % can be remembered for. A typed "Other" name is not one broker. */
const pctKey = (p: Pick<PolicyIn, "sold_via" | "broker_id">): string | null => {
  const k = brokerKey(p);
  return k === "not_set" || k === "other" ? null : k;
};

/** The % the advisor typed last, per broker, for this kind of insurance: { brokerKey: bp }. */
async function lastTyped(db: Db, agentId: string, clientId: string, insuranceType: string | null): Promise<Record<string, number>> {
  const r = await db.query(
    `SELECT DISTINCT ON (r.pct_typed_for, lower(coalesce(c.insurance_type, 'health')))
            r.pct_typed_for AS k, c.insurance_type AS t, r.bp, r.pct_typed_at AS at
       FROM policy_commissions r JOIN clients c ON c.id = r.client_id
      WHERE r.agent_id = $1 AND r.client_id <> $2 AND r.basis = 'percent' AND r.pct_typed_for IS NOT NULL AND r.pct_typed_at IS NOT NULL
      ORDER BY r.pct_typed_for, lower(coalesce(c.insurance_type, 'health')), r.pct_typed_at DESC`, [agentId, clientId]);
  const newest = new Map<string, { bp: number; at: number }>();
  for (const x of r.rows) {
    if (typeGroup(x.t) !== typeGroup(insuranceType)) continue;
    const at = new Date(x.at).getTime();
    const was = newest.get(x.k);
    if (!was || was.at < at) newest.set(x.k, { bp: x.bp, at });
  }
  return Object.fromEntries([...newest].map(([k, v]) => [k, v.bp]));
}

/** On a renewal: last year's broker, %, partner and share, to fill the card in. Never counted until
 *  saved, and never for life or term, where only the first year is counted. */
async function lastYear(db: Db, agentId: string, clientId: string, insuranceType: string | null) {
  const g = typeGroup(insuranceType);
  if (g === "life" || g === "term") return null;
  const r = await db.query(
    `SELECT o.sold_via, o.broker_id, o.broker_other_name, r.basis, r.bp, r.holder_partner_id,
            (SELECT json_agg(json_build_object('partner_id', s.partner_id, 'part_kind', s.part_kind, 'bp', s.bp))
               FROM commission_shares s WHERE s.client_id = o.id) AS shares
       FROM clients n JOIN clients o ON o.id = n.renewed_from AND o.agent_id = n.agent_id
       LEFT JOIN policy_commissions r ON r.client_id = o.id
      WHERE n.id = $1 AND n.agent_id = $2`, [clientId, agentId]);
  const o = r.rows[0];
  if (!o) return null;
  const s = Array.isArray(o.shares) && o.shares.length === 1 && o.shares[0].part_kind === "percent" ? o.shares[0] : null;
  return {
    broker: { sold_via: o.sold_via ?? null, broker_id: o.broker_id ?? null, broker_other_name: o.broker_other_name ?? null },
    bp: o.basis === "percent" ? o.bp : null,
    share: s ? { partner_id: s.partner_id, bp: s.bp, way: o.holder_partner_id === s.partner_id ? "they_sold" : "i_give" } : null,
  };
}

const historyRow = (x: any) => ({
  id: String(x.id), area: x.area, action: x.action, old: x.old_value ?? null, new: x.new_value ?? null,
  by: x.actor_kind === "advisor" ? "you" : x.actor_kind, at: x.at,
});

export async function policyCommissionData(db: Db, agentId: string, clientId: string): Promise<SaveResult> {
  if (!isId(clientId)) return notFound();
  const own = (await db.query(
    "SELECT status, insurance_type, sold_via, broker_id, broker_other_name, broker_ref FROM clients WHERE id = $1 AND agent_id = $2",
    [clientId, agentId])).rows[0];
  if (!own) return notFound();
  if (own.status !== "done") return bad("NOT_READY", "This policy is still being read.", 409);
  const [book, hist, last_typed, last_year] = await Promise.all([
    loadBook(db, agentId, [clientId]),
    db.query(
      `SELECT id, area, action, old_value, new_value, actor_kind, at FROM policy_change_log
        WHERE agent_id = $1 AND client_id = $2 AND area IN ('commission', 'line', 'payment', 'broker')
        ORDER BY at DESC, id DESC LIMIT 200`, [agentId, clientId]),
    lastTyped(db, agentId, clientId, own.insurance_type ?? null),
    lastYear(db, agentId, clientId, own.insurance_type ?? null),
  ]);
  return {
    status: 200,
    body: {
      ...book,
      broker: { sold_via: own.sold_via ?? null, broker_id: own.broker_id ?? null, broker_other_name: own.broker_other_name ?? null, broker_ref: own.broker_ref ?? null },
      last_typed,
      last_year,
      // The page before the redesign knows only commission and money here; it does not know "broker".
      history: hist.rows.filter((x: any) => x.area !== "broker").map(historyRow),
      broker_history: hist.rows.filter((x: any) => x.area === "broker").map(historyRow),
    },
  };
}

/* ── Logging ── */

async function logRow(tx: Db, agentId: string, clientId: string | null, label: string | null, area: string,
  action: string, oldV: unknown, newV: unknown, bulkId: string | null = null) {
  await tx.query(
    `INSERT INTO policy_change_log (agent_id, client_id, policy_label, area, action, old_value, new_value, actor_kind, actor_id, bulk_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, 'advisor', $1, $8)`,
    [agentId, clientId, label, area, action, oldV == null ? null : JSON.stringify(oldV), newV == null ? null : JSON.stringify(newV), bulkId]
  );
}
const labelOf = (p: PolicyIn) => [p.label, p.policy_number].filter(Boolean).join(", ").slice(0, 160);

/* ── One policy, locked ── */

interface Locked {
  book: Book;
  policy: PolicyIn;
  record: CommissionRecord;
  created: boolean;
  shares: Share[];
  payments: Payment[];
  partners: Map<string, Partner>;
  pc: PolicyCommission;
}

/** Makes sure the record exists, locks it, and works the policy out. Null = not this advisor's. */
async function lockPolicy(tx: Db, agentId: string, clientId: string): Promise<Locked | null> {
  const own = await tx.query("SELECT 1 FROM clients WHERE id = $1 AND agent_id = $2 AND status = 'done'", [clientId, agentId]);
  if (!own.rows[0]) return null;
  const ins = await tx.query(
    `INSERT INTO policy_commissions (client_id, agent_id) VALUES ($1, $2) ON CONFLICT (client_id) DO NOTHING RETURNING client_id`,
    [clientId, agentId]);
  await tx.query("SELECT 1 FROM policy_commissions WHERE client_id = $1 AND agent_id = $2 FOR UPDATE", [clientId, agentId]);
  const book = await loadBook(tx, agentId, [clientId]);
  const policy = book.policies[0];
  const record = book.records[0];
  const partners = new Map(book.partners.map((p) => [p.id, p]));
  const pc = policyCommission(policy, book, record, book.shares, book.payments, partners);
  return { book, policy, record, created: !!ins.rows[0], shares: book.shares, payments: book.payments, partners, pc };
}

/** Every change to a policy's commission moves its version on, so a form opened earlier is refused. */
async function bump(tx: Db, clientId: string, set: string, params: unknown[]) {
  await tx.query(`UPDATE policy_commissions SET ${set ? `${set}, ` : ""}version = version + 1, updated_at = now() WHERE client_id = $1`,
    [clientId, ...params]);
}

const LABEL_SQL = `left(concat_ws(', ', nullif(btrim(c.policyholder_name), ''),
  nullif(btrim(coalesce(nullif(c.policy_identifier, ''), c.extracted_data->>'policy_number')), '')), 160)`;

/** A record holding nothing the advisor typed is the same as no record. It is taken away, so the
 *  policy-delete history (which logs real records only) never fills with empty ones. */
const EMPTY_RECORD = `p.basis = 'rate' AND p.holder_partner_id IS NULL AND p.earned_on IS NULL AND p.expected_on IS NULL
  AND p.written_off_at IS NULL AND p.frozen_total_paise IS NULL AND p.note IS NULL
  AND NOT EXISTS (SELECT 1 FROM commission_shares s WHERE s.client_id = p.client_id)
  AND NOT EXISTS (SELECT 1 FROM commission_payments x WHERE x.client_id = p.client_id)`;

async function dropEmpty(tx: Db, agentId: string, ids: string[]) {
  if (!ids.length) return;
  await tx.query(`DELETE FROM policy_commissions p WHERE p.agent_id = $1 AND p.client_id = ANY($2::uuid[]) AND ${EMPTY_RECORD}`,
    [agentId, ids]);
}

/** After a payment or write-off is removed: when nothing is left, the total follows the premium again. */
async function unfreezeIfClear(tx: Db, agentId: string, clientId: string, label: string) {
  const r = await tx.query(
    `SELECT (SELECT count(*) FROM commission_payments WHERE client_id = $1)::int AS pays,
            (SELECT count(*) FROM commission_shares WHERE client_id = $1 AND written_off_at IS NOT NULL)::int AS offs,
            (SELECT written_off_at IS NOT NULL OR frozen_total_paise IS NULL FROM policy_commissions WHERE client_id = $1) AS keep`,
    [clientId]);
  const x = r.rows[0];
  if (x && x.pays === 0 && x.offs === 0 && x.keep === false) {
    const before = await tx.query("SELECT frozen_total_paise FROM policy_commissions WHERE client_id = $1", [clientId]);
    await bump(tx, clientId, "frozen_total_paise = NULL", []);
    await logRow(tx, agentId, clientId, label, "commission", "unfreeze", { total: Number(before.rows[0]?.frozen_total_paise) }, null);
    await dropEmpty(tx, agentId, [clientId]);
  }
}

async function freezeIfNeeded(tx: Db, agentId: string, l: Locked) {
  if (l.record.frozen_total_paise != null) return;
  await bump(tx, l.policy.id, "frozen_total_paise = $2", [l.pc.total]);
  await logRow(tx, agentId, l.policy.id, labelOf(l.policy), "commission", "freeze", null, { total: l.pc.total });
}

/* ── Settings ───────────────────────────────────────────────────────────── */

/** "Money is late after __ days": the one setting left. The others stay as they are. */
export async function saveDays(runTx: RunTx, agentId: string, body: any): Promise<SaveResult> {
  const raw = body?.days;
  const days = typeof raw === "number" ? raw : typeof raw === "string" && /^\d{1,4}$/.test(raw.trim()) ? Number(raw) : NaN;
  if (!Number.isInteger(days) || days < 1 || days > 365) return bad("BAD_DAYS", "Type a number of days from 1 to 365.");
  return runTx<SaveResult>(async (tx) => {
    const old = (await tx.query("SELECT expected_days FROM commission_settings WHERE agent_id = $1 FOR UPDATE", [agentId])).rows[0];
    if (old?.expected_days === days) return { status: 200, body: { ok: true, days } };
    await tx.query(
      `INSERT INTO commission_settings (agent_id, expected_days, updated_at) VALUES ($1, $2, now())
       ON CONFLICT (agent_id) DO UPDATE SET expected_days = $2, updated_at = now()`, [agentId, days]);
    await logRow(tx, agentId, null, null, "rates", old ? "change" : "set", old ? { expected_days: old.expected_days } : null, { expected_days: days });
    return { status: 200, body: { ok: true, days } };
  });
}

/* ── Partners ───────────────────────────────────────────────────────────── */

function readPartner(body: any): { ok: true; v: any } | { ok: false; r: SaveResult } {
  const name = clean(body?.name, 120);
  if (!name) return { ok: false, r: bad("NAME_REQUIRED", "Type the partner's name.") };
  if (body?.kind !== "posp" && body?.kind !== "agent") return { ok: false, r: bad("KIND_REQUIRED", "Are they a POSP or a partner agent?") };
  const phone = readPhone(body?.phone);
  if (phone === undefined) return { ok: false, r: bad("BAD_PHONE", BAD_PHONE) };
  const email = clean(body?.email, 200);
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { ok: false, r: bad("BAD_EMAIL", "That email does not look right.") };
  // Not sent (a page opened before the redesign) = left as it is.
  const usual = body?.usual_pct === undefined ? undefined : readPct(body.usual_pct, 1);
  if (Number.isNaN(usual)) return { ok: false, r: bad("BAD_PCT", "The usual share is a % above 0, up to 100.") };
  return { ok: true, v: { name, kind: body.kind, phone, email, code: clean(body?.code, 40), note: clean(body?.note, 500), usual } };
}

export async function addPartner(runTx: RunTx, agentId: string, body: any): Promise<SaveResult> {
  const p = readPartner(body);
  if (!p.ok) return p.r;
  return runTx<SaveResult>(async (tx) => {
    const usual = p.v.usual ?? null;
    const r = await tx.query(
      `INSERT INTO commission_partners (agent_id, name, kind, phone, email, code, note, usual_bp)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
      [agentId, p.v.name, p.v.kind, p.v.phone, p.v.email, p.v.code, p.v.note, usual]);
    await logRow(tx, agentId, null, null, "partner", "add", null, { id: r.rows[0].id, name: p.v.name, kind: p.v.kind, usual_bp: usual });
    return { status: 200, body: { ok: true, id: r.rows[0].id } };
  });
}

export async function editPartner(runTx: RunTx, agentId: string, id: string, body: any): Promise<SaveResult> {
  if (!isId(id)) return notFound("Partner");
  const p = readPartner(body);
  if (!p.ok) return p.r;
  return runTx<SaveResult>(async (tx) => {
    const old = (await tx.query("SELECT name, kind, usual_bp FROM commission_partners WHERE id = $1 AND agent_id = $2 FOR UPDATE", [id, agentId])).rows[0];
    if (!old) return notFound("Partner");
    const usual = p.v.usual === undefined ? old.usual_bp ?? null : p.v.usual;
    await tx.query(
      `UPDATE commission_partners SET name = $3, kind = $4, phone = $5, email = $6, code = $7, note = $8, usual_bp = $9, updated_at = now()
        WHERE id = $1 AND agent_id = $2`, [id, agentId, p.v.name, p.v.kind, p.v.phone, p.v.email, p.v.code, p.v.note, usual]);
    await logRow(tx, agentId, null, null, "partner", "change", { id, name: old.name, kind: old.kind, usual_bp: old.usual_bp ?? null },
      { id, name: p.v.name, kind: p.v.kind, usual_bp: usual });
    return { status: 200, body: { ok: true } };
  });
}

export async function archivePartner(runTx: RunTx, agentId: string, id: string, archive: boolean): Promise<SaveResult> {
  if (!isId(id)) return notFound("Partner");
  return runTx(async (tx) => {
    const r = await tx.query(
      `UPDATE commission_partners SET archived_at = ${archive ? "now()" : "NULL"}, updated_at = now()
        WHERE id = $1 AND agent_id = $2 RETURNING name`, [id, agentId]);
    if (!r.rows[0]) return notFound("Partner");
    await logRow(tx, agentId, null, null, "partner", archive ? "archive" : "restore", null, { id, name: r.rows[0].name });
    return { status: 200, body: { ok: true } };
  });
}

/** Delete a partner who is on no policy (founder, 2026-12-17: "archive and delete both"). A partner
 *  on any policy, as a share or as the one holding the broker's money, is refused: their money
 *  history must stay right, so they can only be archived. The database refuses it too (051). */
export async function deletePartner(runTx: RunTx, agentId: string, id: string): Promise<SaveResult> {
  if (!isId(id)) return notFound("Partner");
  return runTx(async (tx) => {
    // Locking the row makes a share being added at the same moment wait for this to finish.
    const p = await tx.query("SELECT name, kind FROM commission_partners WHERE id = $1 AND agent_id = $2 FOR UPDATE", [id, agentId]);
    if (!p.rows[0]) return notFound("Partner");
    const used = await tx.query(
      `SELECT count(*)::int AS n FROM (
         SELECT client_id FROM commission_shares WHERE partner_id = $1
         UNION
         SELECT client_id FROM policy_commissions WHERE holder_partner_id = $1) u`, [id]);
    const n = used.rows[0]?.n ?? 0;
    if (n > 0) {
      return {
        status: 409,
        body: {
          error: "PARTNER_IN_USE", policies: n,
          message: `${p.rows[0].name} is on ${n} ${n === 1 ? "policy" : "policies"}, so they cannot be deleted. Archive them instead.`,
        },
      };
    }
    await tx.query("DELETE FROM commission_partners WHERE id = $1 AND agent_id = $2", [id, agentId]);
    // Name and kind only, as when they were added: the phone, email and code go with the row.
    await logRow(tx, agentId, null, null, "partner", "remove", { id, name: p.rows[0].name, kind: p.rows[0].kind }, null);
    return { status: 200, body: { ok: true } };
  });
}

/* ── One policy's commission ────────────────────────────────────────────── */

interface CardPayment { line: "source" | "partner"; amount: number; paid_on: string; mode: string; reference: string | null }
interface CardShare { partner_id: string; way: "i_give" | "they_sold"; bp: number }
interface Card {
  key: string;
  version: number;
  seen: string;
  broker?: BrokerChoice;
  keepRef: boolean;
  bp?: number;
  amount?: number;
  start?: string;
  /** Undefined = not sent, so unchanged; null = no, only me. */
  share?: CardShare | null;
  payments: CardPayment[];
  allowOver: boolean;
}

/** The broker as the card saw it when it opened, to notice a change made on another page since. */
const seenBroker = (b: any) => [b?.sold_via ?? "", b?.broker_id ?? "", b?.broker_other_name ?? ""].join("|").toLowerCase();

function readCard(body: any): { ok: true; v: Card } | { ok: false; r: SaveResult } {
  const no = (error: string, message: string) => ({ ok: false as const, r: bad(error, message) });
  const key = clean(body?.save_key, 80);
  if (!key || !Number.isInteger(body?.version) || body.version < 0 || !body?.seen_broker) return no("BAD_CARD", "Reload the page and try again.");
  const v: Card = { key, version: body.version, seen: seenBroker(body.seen_broker), keepRef: false, payments: [], allowOver: body.allow_over === true };
  if (body.broker !== undefined) {
    const b = readBrokerChoice(body.broker);
    if (!b.sent) return no("SOLD_VIA_REQUIRED", "Pick who this policy was sold through.");
    if (!b.ok) return no("BAD_BROKER", b.message);
    v.broker = b.value;
    v.keepRef = body.broker.broker_ref === undefined;
  }
  if (body.commission !== undefined) {
    const c = body.commission;
    if (c?.amount_paise !== undefined) {
      if (!isPaise(c.amount_paise)) return no("BAD_AMOUNT", "Type the commission in rupees.");
      v.amount = c.amount_paise;
    } else {
      const bp = readPct(c?.pct);
      if (bp === null || Number.isNaN(bp)) return no("BAD_PCT", "Type the commission as a % from 0 to 100, with at most two decimals.");
      v.bp = bp;
    }
  }
  if (body.start_date !== undefined) {
    const d = isoDate(body.start_date);
    if (!d || d < "1950-01-01") return no("BAD_DATE", "Pick the date the policy started.");
    v.start = d;
  }
  if (body.share !== undefined) {
    if (body.share === null) v.share = null;
    else {
      const way = body.share.way;
      if (!isId(body.share.partner_id)) return no("BAD_PARTNER", "Pick the partner.");
      if (way !== "i_give" && way !== "they_sold") return no("BAD_WAY", "Pick how it is shared.");
      const bp = readPct(body.share.pct, 1);
      if (way === "i_give" && (bp === null || Number.isNaN(bp))) return no("BAD_PCT", "Type their share as a % above 0, up to 100.");
      if (bp === null || Number.isNaN(bp) || (way === "they_sold" && bp >= 10_000)) return no("BAD_PCT", "Type your share as a % above 0 and below 100.");
      v.share = { partner_id: String(body.share.partner_id).toLowerCase(), way, bp };
    }
  }
  const pays = body.payments ?? [];
  if (!Array.isArray(pays) || pays.length > 4) return no("BAD_PAYMENT", "Reload the page and try again.");
  for (const p of pays) {
    if (p?.line !== "source" && p?.line !== "partner") return no("NO_LINE", "Pick which money this is.");
    const m = readMoney(p);
    if (!m.ok) return m;
    if (!isPaise(p.amount_paise) || p.amount_paise <= 0) return no("BAD_AMOUNT", "Type an amount above zero.");
    v.payments.push({ line: p.line, amount: p.amount_paise, paid_on: m.paid_on, mode: m.mode, reference: m.reference });
  }
  return { ok: true, v };
}

/**
 * One Save on the policy's card: broker, commission, partner's share and new payments, all or
 * nothing. A part that is not sent stays as it is. In this order, once the record is locked: the
 * same save sent twice (a lost reply, a double tap) is answered as saved; a card opened before
 * somebody else's change is refused; an entry the card cannot show is never saved over.
 */
export async function saveCard(runTx: RunTx, agentId: string, clientId: string, body: any): Promise<SaveResult> {
  if (!isId(clientId)) return notFound();
  const read = readCard(body);
  if (!read.ok) return read.r;
  const v = read.v;
  return runTx<SaveResult>(async (tx) => {
    const l = await lockPolicy(tx, agentId, clientId);
    if (!l) return notFound();
    // The broker is on the policy's own row, which other pages write without this lock. NO KEY
    // UPDATE, the lock a plain UPDATE takes, so payments being added elsewhere do not cross it.
    const cur = (await tx.query(
      "SELECT sold_via, broker_id, broker_other_name, broker_ref FROM clients WHERE id = $1 AND agent_id = $2 FOR NO KEY UPDATE", [clientId, agentId])).rows[0];
    if (!cur) return notFound();
    const saved = (await tx.query("SELECT last_save_key, pct_typed_for FROM policy_commissions WHERE client_id = $1", [clientId])).rows[0];
    if (saved?.last_save_key === v.key) return { status: 200, body: { ok: true, version: l.record.version, repeated: true } };

    const now: BrokerChoice = {
      sold_via: cur.sold_via ?? null, broker_id: cur.broker_id ?? null, broker_other_name: cur.broker_other_name ?? null, broker_ref: cur.broker_ref ?? null,
    };
    const broker: BrokerChoice = v.broker ? { ...v.broker, broker_ref: v.keepRef && v.broker.sold_via ? now.broker_ref : v.broker.broker_ref } : now;
    const brokerChanged = (["sold_via", "broker_id", "broker_other_name", "broker_ref"] as const).some((k) => broker[k] !== now[k]);
    const money = v.bp !== undefined || v.amount !== undefined || v.share !== undefined || v.start !== undefined || v.payments.length > 0;
    if (!money && !brokerChanged) {
      if (l.created) await dropEmpty(tx, agentId, [clientId]);
      return { status: 200, body: { ok: true, version: l.created ? 0 : l.record.version, repeated: true } };
    }
    if ((l.created ? 0 : l.record.version) !== v.version || seenBroker(now) !== v.seen) return stale();
    if (cardCannotShow(l.record, l.shares)) return oldEntry();
    if (brokerChanged && !(await brokerUsable(tx, broker, now.broker_id, agentId))) return bad("BAD_BROKER", BROKER_GONE);

    // The policy as it will be, worked out with the same module before anything is written.
    const policy: PolicyIn = { ...l.policy, sold_via: broker.sold_via, broker_id: broker.broker_id, broker_other_name: broker.broker_other_name };
    const basis = v.bp !== undefined ? "percent" : v.amount !== undefined ? "amount" : l.record.basis;
    const bp = v.bp ?? (v.amount !== undefined ? null : l.record.bp);
    const amount = v.amount ?? (v.bp !== undefined ? null : l.record.amount_paise);
    const typedAnew = basis !== l.record.basis || bp !== l.record.bp || amount !== l.record.amount_paise;
    const record: CommissionRecord = {
      ...l.record, basis, bp, amount_paise: amount,
      earned_on: v.start && !l.policy.start ? v.start : l.record.earned_on,
      holder_partner_id: v.share === undefined ? l.record.holder_partner_id : v.share?.way === "they_sold" ? v.share.partner_id : null,
      frozen_total_paise: typedAnew ? null : l.record.frozen_total_paise,
    };
    const had: Share | undefined = l.shares[0];
    let shares = l.shares;
    if (v.share === null) shares = [];
    else if (v.share) {
      const p = l.partners.get(v.share.partner_id);
      if (!p) return bad("BAD_PARTNER", "Pick the partner from your list.");
      const same = had?.partner_id === p.id;
      if (p.archived && !same) return bad("PARTNER_ARCHIVED", `${p.name} is archived. Bring them back first.`);
      shares = [{ id: same ? had.id : `new:${p.id}`, client_id: clientId, partner_id: p.id, part_kind: "percent", bp: v.share.bp, amount_paise: null, written_off_at: null }];
    }
    const workOut = (pays: Payment[]) => policyCommission(policy, l.book, record, shares, pays, l.partners);
    let after = workOut(l.payments);
    if (after.issue === "needs_premium" && (typedAnew || v.payments.length)) {
      return bad("NEEDS_PREMIUM", "This policy has no premium, so a % cannot be worked out. Type the commission in rupees.");
    }
    if (after.issue === "not_added" && (v.share || v.payments.length)) return bad("NO_COMMISSION", "Type the commission first.");
    const refused = checkEdit(l.pc, after, v.allowOver);
    if (refused) return refuse(refused);

    const pays = [...l.payments];
    for (const p of v.payments) {
      const line = p.line === "source" ? "source" : after.way === "i_give" ? shares[0]?.id : undefined;
      if (!line) return bad("NO_LINE", "There is no partner to pay on this policy.");
      const no = checkPayment(after, line, p.amount, v.allowOver);
      if (no) return refuse(no);
      pays.push({
        id: `new:${pays.length}`, client_id: clientId, share_id: line === "source" ? null : line, amount_paise: p.amount,
        paid_on: p.paid_on, mode: p.mode, reference: p.reference, note: null, bulk_id: null,
      });
      after = workOut(pays);
    }
    // The first payment fixes the total; a % or rupees typed again moves it to the new figure.
    const frozen = after.moneyRecorded ? record.frozen_total_paise ?? after.total : null;

    if (brokerChanged) {
      await tx.query(
        "UPDATE clients SET sold_via = $3, broker_id = $4, broker_other_name = $5, broker_ref = $6 WHERE id = $1 AND agent_id = $2",
        [clientId, agentId, broker.sold_via, broker.broker_id, broker.broker_other_name, broker.broker_ref]);
    }
    const typedFor = basis === "percent" ? pctKey(policy) : null;
    const typedNow = v.bp !== undefined && (typedAnew || typedFor !== (saved?.pct_typed_for ?? null));
    await bump(tx, clientId,
      `basis = $2, bp = $3, amount_paise = $4, holder_partner_id = $5, earned_on = $6, frozen_total_paise = $7, last_save_key = $8,
       pct_typed_at = CASE WHEN $9::boolean THEN now() ELSE pct_typed_at END, pct_typed_for = CASE WHEN $9::boolean THEN $10::text ELSE pct_typed_for END`,
      [basis, bp, amount, record.holder_partner_id, record.earned_on, frozen, v.key, typedNow, typedFor]);
    const shareChanged = v.share !== undefined && (shares[0]?.id !== had?.id || shares[0]?.bp !== had?.bp
      || record.holder_partner_id !== l.record.holder_partner_id);
    let shareId = shares[0]?.id ?? null;
    if (shareChanged) {
      if (had && shares[0]?.id !== had.id) await tx.query("DELETE FROM commission_shares WHERE id = $1 AND agent_id = $2", [had.id, agentId]);
      if (shares[0] && shares[0].id === had?.id) {
        await tx.query("UPDATE commission_shares SET bp = $3 WHERE id = $1 AND agent_id = $2", [had.id, agentId, shares[0].bp]);
      } else if (shares[0]) {
        const ins = await tx.query(
          "INSERT INTO commission_shares (client_id, agent_id, partner_id, part_kind, bp) VALUES ($1, $2, $3, 'percent', $4) RETURNING id",
          [clientId, agentId, shares[0].partner_id, shares[0].bp]);
        shareId = ins.rows[0].id;
      }
    }
    const label = labelOf(policy);
    if (typedAnew || shareChanged || record.earned_on !== l.record.earned_on) {
      const sum = (r: CommissionRecord, sh: Share[], total: number) => ({
        basis: r.basis, bp: r.bp, amount_paise: r.amount_paise, holder: r.holder_partner_id, earned_on: r.earned_on, total,
        shares: sh.map((s) => ({ partner: s.partner_id, kind: s.part_kind, bp: s.bp, amount_paise: s.amount_paise })),
      });
      const first = l.pc.issue === "not_added";
      await logRow(tx, agentId, clientId, label, "commission", first ? "set" : "change",
        first ? null : sum(l.record, l.shares, l.pc.total), sum(record, shares, after.total));
    }
    for (const p of v.payments) {
      const line = p.line === "source" ? null : shareId;
      const r = await tx.query(
        `INSERT INTO commission_payments (client_id, agent_id, share_id, amount_paise, paid_on, mode, reference)
         VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`, [clientId, agentId, line, p.amount, p.paid_on, p.mode, p.reference]);
      await logRow(tx, agentId, clientId, label, "payment", "add", null, {
        id: r.rows[0].id, line: line ?? "source", direction: line ? "out" : "in",
        partner: line ? shares[0].partner_id : record.holder_partner_id, amount_paise: p.amount, paid_on: p.paid_on, mode: p.mode,
      });
    }
    // Only the broker changed on a policy with no commission: no empty record is left behind.
    if (l.created && !money) await dropEmpty(tx, agentId, [clientId]);
    return { status: 200, body: { ok: true, version: l.created && !money ? 0 : l.record.version + 1 } };
  });
}

/** Takes the commission off a policy (saved on the wrong one): only when no money is recorded. */
export async function removePolicyCommission(runTx: RunTx, agentId: string, clientId: string): Promise<SaveResult> {
  if (!isId(clientId)) return notFound();
  return runTx(async (tx) => {
    const l = await lockPolicy(tx, agentId, clientId);
    if (!l) return notFound();
    if (l.pc.moneyRecorded) return bad("HAS_MONEY", "Money is recorded on this policy. Remove the payments first.");
    await tx.query("DELETE FROM policy_commissions WHERE client_id = $1 AND agent_id = $2", [clientId, agentId]);
    if (!l.created) await logRow(tx, agentId, clientId, labelOf(l.policy), "commission", "remove", { total: l.pc.total, shares: l.shares.length }, null);
    return { status: 200, body: { ok: true } };
  });
}

/* ── Money ──────────────────────────────────────────────────────────────── */

function readMoney(body: any): { ok: true; paid_on: string; mode: string; reference: string | null; note: string | null } | { ok: false; r: SaveResult } {
  const paid = isoDate(body?.paid_on);
  if (!paid) return { ok: false, r: bad("BAD_DATE", "Pick the date the money moved.") };
  if (paid > todayInIndia()) return { ok: false, r: bad("FUTURE_DATE", "That date is in the future.") };
  if (!MODES.includes(body?.mode)) return { ok: false, r: bad("MODE_REQUIRED", "Pick how the money was paid.") };
  return { ok: true, paid_on: paid, mode: body.mode, reference: clean(body?.reference, 80), note: clean(body?.note, 500) };
}

export async function addPayment(runTx: RunTx, agentId: string, clientId: string, body: any): Promise<SaveResult> {
  if (!isId(clientId)) return notFound();
  const m = readMoney(body);
  if (!m.ok) return m.r;
  const line = body?.line === "source" ? "source" : isId(body?.line) ? String(body.line).toLowerCase() : null;
  if (!line) return bad("NO_LINE", "Pick which money this is.");
  const idem = clean(body?.idem, 80);
  return runTx(async (tx) => {
    const l = await lockPolicy(tx, agentId, clientId);
    if (!l) return notFound();
    // Looked up after the lock: a double tap's second request waits above until the first is saved.
    if (idem) {
      const dup = await tx.query("SELECT id FROM commission_payments WHERE agent_id = $1 AND idem_key = $2", [agentId, idem]);
      if (dup.rows[0]) return { status: 200, body: { ok: true, id: dup.rows[0].id, repeated: true } };
    }
    const refused = checkPayment(l.pc, line, body?.amount_paise, body?.allow_over === true);
    if (refused) return refuse(refused);
    await freezeIfNeeded(tx, agentId, l);
    const r = await tx.query(
      `INSERT INTO commission_payments (client_id, agent_id, share_id, amount_paise, paid_on, mode, reference, note, idem_key)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
      [clientId, agentId, line === "source" ? null : line, body.amount_paise, m.paid_on, m.mode, m.reference, m.note, idem]);
    await bump(tx, clientId, "", []);
    const lineRow = l.pc.lines.find((x) => x.key === line)!;
    await logRow(tx, agentId, clientId, labelOf(l.policy), "payment", "add", null,
      { id: r.rows[0].id, line, direction: lineRow.direction, partner: lineRow.from.partner_id, amount_paise: body.amount_paise, paid_on: m.paid_on, mode: m.mode });
    return { status: 200, body: { ok: true, id: r.rows[0].id } };
  });
}

/** Fixes a payment typed wrong: its date, amount, how it was paid, reference or note. */
export async function editPayment(runTx: RunTx, agentId: string, paymentId: string, body: any): Promise<SaveResult> {
  if (!isId(paymentId)) return notFound("Payment");
  const m = readMoney(body);
  if (!m.ok) return m.r;
  return runTx<SaveResult>(async (tx) => {
    const p = await tx.query("SELECT client_id FROM commission_payments WHERE id = $1 AND agent_id = $2", [paymentId, agentId]);
    if (!p.rows[0]) return notFound("Payment");
    const clientId = p.rows[0].client_id;
    const l = await lockPolicy(tx, agentId, clientId);
    const old = l?.payments.find((x) => x.id === paymentId); // read after the lock: it may be gone by now
    if (!l || !old) return notFound("Payment");
    // Checked against the policy as it is without this payment.
    const without = policyCommission(l.policy, l.book, l.record, l.shares, l.payments.filter((x) => x.id !== paymentId), l.partners);
    const line = old.share_id ?? "source";
    const lower = typeof body?.amount_paise === "number" && body.amount_paise <= old.amount_paise;
    const refused = checkPayment(without, line, body?.amount_paise, body?.allow_over === true || lower);
    if (refused) return refuse(refused);
    const next = {
      amount_paise: body.amount_paise as number, paid_on: m.paid_on, mode: m.mode,
      reference: body.reference === undefined ? old.reference : m.reference, note: body.note === undefined ? old.note : m.note,
    };
    if ((Object.keys(next) as (keyof typeof next)[]).every((k) => next[k] === old[k])) return { status: 200, body: { ok: true } };
    await tx.query(
      "UPDATE commission_payments SET amount_paise = $3, paid_on = $4, mode = $5, reference = $6, note = $7 WHERE id = $1 AND agent_id = $2",
      [paymentId, agentId, next.amount_paise, next.paid_on, next.mode, next.reference, next.note]);
    await bump(tx, clientId, "", []);
    const ln = l.pc.lines.find((x) => x.key === line);
    const about = { id: paymentId, line, direction: old.share_id ? "out" : "in", partner: ln?.from.partner_id ?? null };
    const shown = (x: { amount_paise: number; paid_on: string; mode: string; reference: string | null }) =>
      ({ ...about, amount_paise: x.amount_paise, paid_on: x.paid_on, mode: x.mode, reference: x.reference });
    await logRow(tx, agentId, clientId, labelOf(l.policy), "payment", "change", shown(old), shown(next));
    return { status: 200, body: { ok: true } };
  });
}

export async function removePayment(runTx: RunTx, agentId: string, paymentId: string): Promise<SaveResult> {
  if (!isId(paymentId)) return notFound("Payment");
  return runTx(async (tx) => {
    const p = await tx.query("SELECT client_id FROM commission_payments WHERE id = $1 AND agent_id = $2", [paymentId, agentId]);
    if (!p.rows[0]) return notFound("Payment");
    const clientId = p.rows[0].client_id;
    const l = await lockPolicy(tx, agentId, clientId);
    if (!l) return notFound("Payment");
    const gone = await tx.query(
      `DELETE FROM commission_payments WHERE id = $1 AND agent_id = $2
       RETURNING share_id, amount_paise, paid_on::text AS paid_on, mode, reference`, [paymentId, agentId]);
    if (!gone.rows[0]) return notFound("Payment");
    await bump(tx, clientId, "", []);
    await logRow(tx, agentId, clientId, labelOf(l.policy), "payment", "remove", { id: paymentId, ...gone.rows[0], amount_paise: Number(gone.rows[0].amount_paise) }, null);
    await unfreezeIfClear(tx, agentId, clientId, labelOf(l.policy));
    return { status: 200, body: { ok: true } };
  });
}

/** Undo of a write-off made before the redesign. New ones are not made: the advisor changes the
 *  commission to what was paid, or to 0. */
export async function writeOff(runTx: RunTx, agentId: string, clientId: string, body: any): Promise<SaveResult> {
  if (!isId(clientId)) return notFound();
  if (body?.undo !== true) return pageChanged();
  const line = body?.line === "source" ? "source" : isId(body?.line) ? String(body.line).toLowerCase() : null;
  if (!line) return bad("NO_LINE", "Pick which money this is.");
  return runTx<SaveResult>(async (tx) => {
    const l = await lockPolicy(tx, agentId, clientId);
    if (!l) return notFound();
    if (!(line === "source" ? l.record.written_off_at : l.shares.find((s) => s.id === line)?.written_off_at)) {
      return bad("NOT_WRITTEN_OFF", "This part is not written off.");
    }
    if (line === "source") await bump(tx, clientId, "written_off_at = NULL", []);
    else {
      await tx.query("UPDATE commission_shares SET written_off_at = NULL WHERE id = $1 AND client_id = $2", [line, clientId]);
      await bump(tx, clientId, "", []);
    }
    const ln = l.pc.lines.find((x) => x.key === line);
    await logRow(tx, agentId, clientId, labelOf(l.policy), "line", "undo_write_off", null,
      { line, direction: ln?.direction ?? null, partner: ln?.from.partner_id ?? null });
    await unfreezeIfClear(tx, agentId, clientId, labelOf(l.policy));
    return { status: 200, body: { ok: true } };
  });
}

/** "Mark as received": the whole of what is left on each ticked line, one bulk id for Undo. */
export async function receiveBulk(runTx: RunTx, agentId: string, body: any): Promise<SaveResult> {
  const m = readMoney(body);
  if (!m.ok) return m.r;
  const items = Array.isArray(body?.items) ? body.items : [];
  if (!items.length) return bad("NOTHING_TICKED", "Tick the money that came in.");
  if (items.length > BULK_MAX) return bad("TOO_MANY", `At most ${BULK_MAX} at once.`);
  if (!isId(body?.bulk_id)) return bad("BAD_BULK", "Reload the page and try again.");
  const bulkId = String(body.bulk_id).toLowerCase();
  const want = new Map<string, Set<string>>();
  for (const it of items) {
    if (!isId(it?.client_id)) return bad("BAD_ITEM", "One of the ticked rows is not a policy.");
    const line = it.line === "source" ? "source" : isId(it.line) ? String(it.line).toLowerCase() : null;
    if (!line) return bad("BAD_ITEM", "One of the ticked rows is not a payment line.");
    const id = String(it.client_id).toLowerCase();
    want.set(id, (want.get(id) ?? new Set()).add(line));
  }
  return runTx(async (tx) => {
    const ids = [...want.keys()].sort();
    // Records for the ticked policies: made where missing, then all locked in one statement in id
    // order, so two saves over the same policies queue up instead of crossing.
    const made = await tx.query(
      `INSERT INTO policy_commissions (client_id, agent_id)
       SELECT id, $1 FROM clients WHERE agent_id = $1 AND status = 'done' AND id = ANY($2::uuid[]) ORDER BY id
       ON CONFLICT (client_id) DO NOTHING RETURNING client_id`, [agentId, ids]);
    await tx.query(
      `SELECT client_id FROM policy_commissions WHERE agent_id = $1 AND client_id = ANY($2::uuid[]) ORDER BY client_id FOR UPDATE`,
      [agentId, ids]);
    // Looked up after the locks: a double tap's second request waits above, then finds the first here.
    const dup = await tx.query(
      "SELECT count(*)::int AS n, coalesce(sum(amount_paise), 0)::float8 AS total FROM commission_payments WHERE agent_id = $1 AND bulk_id = $2", [agentId, bulkId]);
    if (dup.rows[0].n > 0) {
      return { status: 200, body: { ok: true, bulk_id: bulkId, recorded: dup.rows[0].n, skipped: 0, total_paise: Number(dup.rows[0].total), repeated: true } };
    }

    const book = await loadBook(tx, agentId, ids);
    const partners = new Map(book.partners.map((p) => [p.id, p]));
    const recBy = new Map(book.records.map((r) => [r.client_id, r]));
    const byClient = <T extends { client_id: string }>(list: T[]) => {
      const m = new Map<string, T[]>();
      for (const x of list) m.set(x.client_id, [...(m.get(x.client_id) ?? []), x]);
      return m;
    };
    const sharesBy = byClient(book.shares), paysBy = byClient(book.payments);
    const pay = { c: [] as string[], s: [] as (string | null)[], a: [] as number[] };
    const freeze = { c: [] as string[], t: [] as number[], l: [] as string[] };
    const touched = new Set<string>();
    const meta = new Map<string, { label: string; partner: string | null }>();
    const found = new Set(book.policies.map((p) => p.id));
    let skipped = 0, total = 0;
    for (const id of ids) if (!found.has(id)) skipped += want.get(id)!.size;
    for (const policy of book.policies) {
      const record = recBy.get(policy.id)!;
      const pc = policyCommission(policy, book, record, sharesBy.get(policy.id) ?? [], paysBy.get(policy.id) ?? [], partners);
      for (const key of want.get(policy.id)!) {
        const ln = pc.lines.find((x) => x.key === key);
        if (!ln || ln.direction !== "in" || ln.left <= 0) { skipped++; continue; }
        pay.c.push(policy.id); pay.s.push(key === "source" ? null : key); pay.a.push(ln.left);
        meta.set(`${policy.id}|${key}`, { label: labelOf(policy), partner: ln.from.partner_id ?? null });
        total += ln.left;
        touched.add(policy.id);
      }
      if (touched.has(policy.id) && record.frozen_total_paise == null) {
        freeze.c.push(policy.id); freeze.t.push(pc.total); freeze.l.push(labelOf(policy));
      }
    }
    if (!pay.c.length) return bad("NOTHING_TO_RECORD", "Nothing ticked has money left to come.");
    if (freeze.c.length) {
      await tx.query(
        `UPDATE policy_commissions p SET frozen_total_paise = t.total
           FROM unnest($1::uuid[], $2::bigint[]) AS t(id, total) WHERE p.client_id = t.id`, [freeze.c, freeze.t]);
      await tx.query(
        `INSERT INTO policy_change_log (agent_id, client_id, policy_label, area, action, new_value, actor_kind, actor_id, bulk_id)
         SELECT $1, t.id, t.label, 'commission', 'freeze', jsonb_build_object('total', t.total), 'advisor', $1, $5
           FROM unnest($2::uuid[], $3::text[], $4::bigint[]) AS t(id, label, total)`,
        [agentId, freeze.c, freeze.l, freeze.t, bulkId]);
    }
    const ins = await tx.query(
      `INSERT INTO commission_payments (client_id, agent_id, share_id, amount_paise, paid_on, mode, reference, note, bulk_id)
       SELECT t.c, $1, t.s, t.a, $5, $6, $7, $8, $9 FROM unnest($2::uuid[], $3::uuid[], $4::bigint[]) AS t(c, s, a)
       RETURNING id, client_id, share_id, amount_paise`,
      [agentId, pay.c, pay.s, pay.a, m.paid_on, m.mode, m.reference, m.note, bulkId]);
    // One history line per payment, the same as a single payment, so each policy's history shows it.
    const logs = ins.rows.map((r: any) => {
      const key = r.share_id ?? "source";
      const x = meta.get(`${r.client_id}|${key}`);
      return [r.client_id, x?.label ?? null, JSON.stringify({
        id: r.id, line: key, direction: "in", partner: x?.partner ?? null, amount_paise: Number(r.amount_paise),
        paid_on: m.paid_on, mode: m.mode, bulk: true,
      })];
    });
    await tx.query(
      `INSERT INTO policy_change_log (agent_id, client_id, policy_label, area, action, new_value, actor_kind, actor_id, bulk_id)
       SELECT $1, t.c, t.l, 'payment', 'add', t.v::jsonb, 'advisor', $1, $5 FROM unnest($2::uuid[], $3::text[], $4::text[]) AS t(c, l, v)`,
      [agentId, logs.map((x) => x[0]), logs.map((x) => x[1]), logs.map((x) => x[2]), bulkId]);
    await tx.query("UPDATE policy_commissions SET version = version + 1, updated_at = now() WHERE client_id = ANY($1::uuid[])", [[...touched]]);
    // Records made only for this save and not used are taken away again.
    const unused = made.rows.map((r: any) => r.client_id as string).filter((id) => !touched.has(id));
    if (unused.length) await tx.query("DELETE FROM policy_commissions WHERE agent_id = $1 AND client_id = ANY($2::uuid[])", [agentId, unused]);
    return { status: 200, body: { ok: true, bulk_id: bulkId, recorded: pay.c.length, skipped, total_paise: total } };
  });
}

export async function undoReceiveBulk(runTx: RunTx, agentId: string, bulkId: string): Promise<SaveResult> {
  if (!isId(bulkId)) return notFound("Bulk save");
  return runTx(async (tx) => {
    const found = await tx.query(
      "SELECT DISTINCT client_id FROM commission_payments WHERE agent_id = $1 AND bulk_id = $2 ORDER BY client_id", [agentId, bulkId]);
    const ids: string[] = found.rows.map((r: any) => r.client_id);
    if (!ids.length) return notFound("Bulk save");
    await tx.query(
      `SELECT client_id FROM policy_commissions WHERE agent_id = $1 AND client_id = ANY($2::uuid[]) ORDER BY client_id FOR UPDATE`,
      [agentId, ids]);
    const r = await tx.query(
      `DELETE FROM commission_payments WHERE agent_id = $1 AND bulk_id = $2
       RETURNING id, client_id, share_id, amount_paise, paid_on::text AS paid_on, mode, reference`, [agentId, bulkId]);
    const removed = r.rowCount ?? 0;
    // A double tap on Undo: the first request already took them away.
    if (!removed) return { status: 200, body: { ok: true, removed: 0, repeated: true } };
    // One history line per payment taken away, the same as removing a single payment.
    await tx.query(
      `INSERT INTO policy_change_log (agent_id, client_id, policy_label, area, action, old_value, actor_kind, actor_id, bulk_id)
       SELECT $1, c.id, ${LABEL_SQL}, 'payment', 'remove', t.v::jsonb, 'advisor', $1, $4
         FROM unnest($2::uuid[], $3::text[]) AS t(id, v) JOIN clients c ON c.id = t.id`,
      [agentId, r.rows.map((x: any) => x.client_id),
        r.rows.map((x: any) => JSON.stringify({ id: x.id, share_id: x.share_id, amount_paise: Number(x.amount_paise), paid_on: x.paid_on, mode: x.mode, reference: x.reference })),
        bulkId]);
    await tx.query("UPDATE policy_commissions SET version = version + 1, updated_at = now() WHERE client_id = ANY($1::uuid[])", [ids]);
    // With nothing left on a policy, its total follows the premium again (old value read from the row before the update).
    const thawed = await tx.query(
      `UPDATE policy_commissions p SET frozen_total_paise = NULL
         FROM policy_commissions old
        WHERE old.client_id = p.client_id AND p.agent_id = $1 AND p.client_id = ANY($2::uuid[])
          AND p.written_off_at IS NULL AND p.frozen_total_paise IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM commission_payments x WHERE x.client_id = p.client_id)
          AND NOT EXISTS (SELECT 1 FROM commission_shares s WHERE s.client_id = p.client_id AND s.written_off_at IS NOT NULL)
        RETURNING p.client_id, old.frozen_total_paise AS total`, [agentId, ids]);
    if (thawed.rows.length) {
      await tx.query(
        `INSERT INTO policy_change_log (agent_id, client_id, policy_label, area, action, old_value, actor_kind, actor_id, bulk_id)
         SELECT $1, c.id, ${LABEL_SQL}, 'commission', 'unfreeze', jsonb_build_object('total', t.total), 'advisor', $1, $4
           FROM unnest($2::uuid[], $3::bigint[]) AS t(id, total) JOIN clients c ON c.id = t.id`,
        [agentId, thawed.rows.map((x: any) => x.client_id), thawed.rows.map((x: any) => Number(x.total)), bulkId]);
    }
    await dropEmpty(tx, agentId, ids);
    return { status: 200, body: { ok: true, removed } };
  });
}
