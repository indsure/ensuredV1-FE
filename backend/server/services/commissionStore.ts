/**
 * Commission, partners and money in and out (Phases 2 and 3 of
 * docs/plans/2026-12-16-broker-commission-earnings.md, section 18; 18.11 wins).
 *
 * Entirely manual: every value here was typed or picked by the advisor. Nothing is read off a
 * document or a statement, nothing is suggested, no model is called.
 *
 * Reads hand the page the advisor's "book" (rates, settings, partners, finished policies with
 * their premium and start date, records, shares, payments); shared/commission.ts works out every
 * line and total from it, in the page and here. Every write locks the policy's record, works the
 * policy out again with the same module, checks it, and logs one row in policy_change_log, all in
 * one transaction.
 *
 * Every query carries the agent id verified from the JWT. Money in whole paise, percentages in
 * basis points.
 */
import type { Db, SaveResult } from "./policyValueStore";
import { isId, type RunTx } from "./bookStore";
import {
  checkEdit, checkPayment, policyCommission, DEFAULT_SETTINGS, TYPE_GROUPS,
  type Book, type CommissionRecord, type Partner, type PolicyCommission, type PolicyIn, type RateRow,
  type Settings, type Share, type Payment, type TypeGroup,
} from "../../../shared/commission";
import { financialYearStart, isoDate, periodStart, printedPremiumPaise, todayInIndia } from "../../../shared/commissionBase";

const bad = (error: string, message: string, status = 400): SaveResult => ({ status, body: { error, message } });
const notFound = (what = "Policy") => bad("NOT_FOUND", `${what} not found`, 404);
const clean = (v: unknown, max: number): string | null => {
  if (typeof v !== "string") return null;
  const s = v.replace(/\s+/g, " ").trim();
  return s ? s.slice(0, max) : null;
};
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
export async function loadBook(db: Db, agentId: string, only?: string[]): Promise<Book & { partnerDetails: any[] }> {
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
    db.query(`SELECT row_kind, broker_id, type_group, bp FROM commission_rates WHERE agent_id = $1`, [agentId]),
    db.query(`SELECT id, name, kind, phone, email, code, note, archived_at FROM commission_partners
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
      note: p.note ?? null, archived: !!p.archived_at,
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

export async function policyCommissionData(db: Db, agentId: string, clientId: string): Promise<SaveResult> {
  if (!isId(clientId)) return notFound();
  const own = await db.query("SELECT status FROM clients WHERE id = $1 AND agent_id = $2", [clientId, agentId]);
  if (!own.rows[0]) return notFound();
  if (own.rows[0].status !== "done") return bad("NOT_READY", "This policy is still being read.", 409);
  const [book, hist] = await Promise.all([
    loadBook(db, agentId, [clientId]),
    // Commission and money only: the broker card has its own history.
    db.query(
      `SELECT id, area, action, old_value, new_value, actor_kind, at FROM policy_change_log
        WHERE agent_id = $1 AND client_id = $2 AND area IN ('commission', 'line', 'payment')
        ORDER BY at DESC, id DESC LIMIT 100`, [agentId, clientId]),
  ]);
  return {
    status: 200,
    body: {
      ...book,
      history: hist.rows.map((x: any) => ({
        id: String(x.id), area: x.area, action: x.action, old: x.old_value ?? null, new: x.new_value ?? null,
        by: x.actor_kind === "advisor" ? "you" : x.actor_kind, at: x.at,
      })),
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

/** After a payment or write-off is removed: when nothing is left, the total follows the rates again. */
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

/* ── Rates and settings ─────────────────────────────────────────────────── */

export async function saveRates(runTx: RunTx, agentId: string, body: any): Promise<SaveResult> {
  const rows: RateRow[] = [];
  const seen = new Set<string>();
  const list = Array.isArray(body?.rates) ? body.rates : [];
  if (list.length > 2000) return bad("TOO_MANY", "That is too many rates at once.");
  for (const r of list) {
    const kind = r?.row_kind;
    if (kind !== "broker" && kind !== "direct" && kind !== "any_other") return bad("BAD_RATE", "A rate row is not one we know.");
    if (kind === "broker" && !isId(r.broker_id)) return bad("BAD_RATE", "Pick the broker for each row.");
    if (!TYPE_GROUPS.includes(r?.type_group)) return bad("BAD_RATE", "A type of insurance is not one we know.");
    const bp = readPct(r?.pct);
    if (bp === null) continue;
    if (Number.isNaN(bp)) return bad("BAD_PCT", "Rates are a % from 0 to 100, with at most two decimals.");
    const broker = kind === "broker" ? String(r.broker_id).toLowerCase() : null;
    const key = `${kind}|${broker}|${r.type_group}`;
    if (seen.has(key)) return bad("BAD_RATE", "The same rate is there twice.");
    seen.add(key);
    rows.push({ row_kind: kind, broker_id: broker, type_group: r.type_group as TypeGroup, bp });
  }
  const st = body?.settings ?? {};
  const posp = readPct(st.posp_pct, 1), partner = readPct(st.partner_pct, 1);
  if (Number.isNaN(posp) || Number.isNaN(partner)) return bad("BAD_PCT", "Shares are a % from 0.01 to 100.");
  const payer = st.default_payer === "partner" ? "partner" : "me";
  const days = Number(st.expected_days ?? 45);
  if (!Number.isInteger(days) || days < 0 || days > 365) return bad("BAD_DAYS", "Days until money comes: 0 to 365.");
  const trackSent = st.track_from === undefined ? undefined : st.track_from === null || st.track_from === "" ? null : isoDate(st.track_from);
  if (st.track_from && !trackSent) return bad("BAD_DATE", "That date is not one we can read.");

  return runTx(async (tx) => {
    const brokerIds = [...new Set(rows.filter((r) => r.broker_id).map((r) => r.broker_id))];
    if (brokerIds.length) {
      const found = await tx.query("SELECT id FROM brokers WHERE id = ANY($1::uuid[])", [brokerIds]);
      if (found.rows.length !== brokerIds.length) return bad("BAD_BROKER", "One of the brokers is not in the list.");
    }
    const before = await tx.query(
      `SELECT posp_bp, partner_bp, default_payer, expected_days, track_from::text AS track_from
         FROM commission_settings WHERE agent_id = $1 FOR UPDATE`, [agentId]);
    const old = before.rows[0] ?? null;
    // D18: the first save tracks money from 1 April of this financial year unless told otherwise.
    const track = trackSent !== undefined ? trackSent : old ? isoDate(old.track_from) : financialYearStart(todayInIndia());
    const oldRates = await tx.query("SELECT row_kind, broker_id, type_group, bp FROM commission_rates WHERE agent_id = $1 ORDER BY id", [agentId]);
    await tx.query(
      `INSERT INTO commission_settings (agent_id, posp_bp, partner_bp, default_payer, expected_days, track_from, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, now())
       ON CONFLICT (agent_id) DO UPDATE SET posp_bp = $2, partner_bp = $3, default_payer = $4, expected_days = $5,
         track_from = $6, updated_at = now()`,
      [agentId, posp, partner, payer, days, track]);
    await tx.query("DELETE FROM commission_rates WHERE agent_id = $1", [agentId]);
    for (const r of rows) {
      await tx.query(
        `INSERT INTO commission_rates (agent_id, row_kind, broker_id, type_group, bp) VALUES ($1, $2, $3, $4, $5)`,
        [agentId, r.row_kind, r.broker_id, r.type_group, r.bp]);
    }
    await logRow(tx, agentId, null, null, "rates", old ? "change" : "set",
      old ? { settings: old, rates: oldRates.rows } : null,
      { settings: { posp_bp: posp, partner_bp: partner, default_payer: payer, expected_days: days, track_from: track }, rates: rows });
    return { status: 200, body: { ok: true, saved: rows.length, track_from: track } };
  });
}

/* ── Partners ───────────────────────────────────────────────────────────── */

function readPartner(body: any): { ok: true; v: any } | { ok: false; r: SaveResult } {
  const name = clean(body?.name, 120);
  if (!name) return { ok: false, r: bad("NAME_REQUIRED", "Type the partner's name.") };
  if (body?.kind !== "posp" && body?.kind !== "agent") return { ok: false, r: bad("KIND_REQUIRED", "Is this a POSP or a partner agent?") };
  const phoneRaw = clean(body?.phone, 30);
  const digits = phoneRaw ? phoneRaw.replace(/[^\d+]/g, "") : null;
  if (digits && (digits.replace(/\D/g, "").length < 10 || digits.length > 16)) {
    return { ok: false, r: bad("BAD_PHONE", "That phone number looks too short.") };
  }
  const email = clean(body?.email, 200);
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { ok: false, r: bad("BAD_EMAIL", "That email does not look right.") };
  return { ok: true, v: { name, kind: body.kind, phone: digits, email, code: clean(body?.code, 40), note: clean(body?.note, 500) } };
}

export async function addPartner(runTx: RunTx, agentId: string, body: any): Promise<SaveResult> {
  const p = readPartner(body);
  if (!p.ok) return p.r;
  return runTx(async (tx) => {
    const r = await tx.query(
      `INSERT INTO commission_partners (agent_id, name, kind, phone, email, code, note)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
      [agentId, p.v.name, p.v.kind, p.v.phone, p.v.email, p.v.code, p.v.note]);
    await logRow(tx, agentId, null, null, "partner", "add", null, { id: r.rows[0].id, name: p.v.name, kind: p.v.kind });
    return { status: 200, body: { ok: true, id: r.rows[0].id } };
  });
}

export async function editPartner(runTx: RunTx, agentId: string, id: string, body: any): Promise<SaveResult> {
  if (!isId(id)) return notFound("Partner");
  const p = readPartner(body);
  if (!p.ok) return p.r;
  return runTx(async (tx) => {
    const old = await tx.query("SELECT name, kind, phone, email, code, note FROM commission_partners WHERE id = $1 AND agent_id = $2 FOR UPDATE", [id, agentId]);
    if (!old.rows[0]) return notFound("Partner");
    await tx.query(
      `UPDATE commission_partners SET name = $3, kind = $4, phone = $5, email = $6, code = $7, note = $8, updated_at = now()
        WHERE id = $1 AND agent_id = $2`, [id, agentId, p.v.name, p.v.kind, p.v.phone, p.v.email, p.v.code, p.v.note]);
    await logRow(tx, agentId, null, null, "partner", "change", { id, name: old.rows[0].name, kind: old.rows[0].kind },
      { id, name: p.v.name, kind: p.v.kind });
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

export async function savePolicyCommission(runTx: RunTx, agentId: string, clientId: string, body: any): Promise<SaveResult> {
  if (!isId(clientId)) return notFound();
  const basis = body?.basis;
  if (basis !== "rate" && basis !== "percent" && basis !== "amount") return bad("BAD_BASIS", "Pick how the commission is worked out.");
  const bp = basis === "percent" ? readPct(body.pct) : null;
  if (basis === "percent" && (bp === null || Number.isNaN(bp))) return bad("BAD_PCT", "Type the % of the premium.");
  const amount = basis === "amount" ? body.amount_paise : null;
  if (basis === "amount" && !isPaise(amount)) return bad("BAD_AMOUNT", "Type the commission in rupees.");
  const earned = body?.earned_on ? isoDate(body.earned_on) : null;
  const expected = body?.expected_on ? isoDate(body.expected_on) : null;
  if ((body?.earned_on && !earned) || (body?.expected_on && !expected)) return bad("BAD_DATE", "That date is not one we can read.");
  const holder = body?.holder_partner_id ? String(body.holder_partner_id).toLowerCase() : null;
  const sharesIn = Array.isArray(body?.shares) ? body.shares : [];
  if (sharesIn.length > 10) return bad("TOO_MANY", "At most 10 partners on one policy.");
  const wanted: { partner_id: string; part_kind: "percent" | "amount"; bp: number | null; amount_paise: number | null }[] = [];
  for (const s of sharesIn) {
    if (!isId(s?.partner_id)) return bad("BAD_PARTNER", "Pick each partner from your list.");
    if (s.part_kind === "percent") {
      const v = readPct(s.pct, 1);
      if (v === null || Number.isNaN(v)) return bad("BAD_PCT", "Each partner's part is a % from 0.01 to 100, or an amount.");
      wanted.push({ partner_id: s.partner_id.toLowerCase(), part_kind: "percent", bp: v, amount_paise: null });
    } else if (s.part_kind === "amount") {
      if (!isPaise(s.amount_paise) || s.amount_paise <= 0) return bad("BAD_AMOUNT", "Each partner's part is above zero.");
      wanted.push({ partner_id: s.partner_id.toLowerCase(), part_kind: "amount", bp: null, amount_paise: s.amount_paise });
    } else return bad("BAD_PART", "Each partner's part is a % or an amount.");
  }
  if (new Set(wanted.map((w) => w.partner_id)).size !== wanted.length) return bad("BAD_PARTNER", "The same partner is there twice.");
  if (holder && !wanted.some((w) => w.partner_id === holder)) return bad("BAD_HOLDER", "The partner who gets paid must be one of the partners on this policy.");
  const note = clean(body?.note, 500);

  return runTx(async (tx) => {
    const l = await lockPolicy(tx, agentId, clientId);
    if (!l) return notFound();
    if (!l.created && body?.version != null && Number(body.version) !== l.record.version) {
      return bad("STALE", "Someone changed this. Reload the page and try again.", 409);
    }
    for (const w of wanted) {
      const p = l.partners.get(w.partner_id);
      if (!p) return bad("BAD_PARTNER", "Pick each partner from your list.");
      const already = l.shares.some((s) => s.partner_id === w.partner_id);
      if (p.archived && !already) return bad("PARTNER_ARCHIVED", `${p.name} is archived. Bring them back first.`);
    }
    // The proposed record and shares, worked out with the same module before anything is written.
    const handChanged = basis !== l.record.basis || bp !== l.record.bp || amount !== l.record.amount_paise;
    const nextRecord: CommissionRecord = {
      ...l.record, basis, bp, amount_paise: amount, holder_partner_id: holder, earned_on: earned,
      expected_on: expected, note, frozen_total_paise: handChanged ? null : l.record.frozen_total_paise,
    };
    const nextShares: Share[] = wanted.map((w) => {
      const had = l.shares.find((s) => s.partner_id === w.partner_id);
      return { id: had?.id ?? `new:${w.partner_id}`, client_id: clientId, partner_id: w.partner_id, part_kind: w.part_kind,
        bp: w.bp, amount_paise: w.amount_paise, written_off_at: had?.written_off_at ?? null };
    });
    const after = policyCommission(l.policy, l.book, nextRecord, nextShares, l.payments, l.partners);
    if (after.issue && after.issue !== "needs_date") {
      const why: Record<string, string> = {
        needs_broker: "Set who this policy was sold through, or type the commission yourself.",
        needs_rate: "There is no rate for this broker and type yet. Add it in My rates, or type the commission yourself.",
        needs_premium: "This policy has no premium on record, so a % cannot be worked out. Type the amount instead.",
        needs_look: "The partners' parts add up to more than the commission.",
      };
      return bad(after.issue.toUpperCase(), why[after.issue] ?? "This cannot be saved.");
    }
    const refused = checkEdit(l.pc, after);
    if (refused) return bad(refused.error, refused.message);
    // Money already recorded: the total stays fixed, at the new hand figure when one was typed.
    const frozen = l.pc.moneyRecorded ? (handChanged ? after.total : l.record.frozen_total_paise ?? after.total) : null;

    await bump(tx, clientId,
      `basis = $2, bp = $3, amount_paise = $4, holder_partner_id = $5, earned_on = $6, expected_on = $7, note = $8,
       frozen_total_paise = $9`,
      [basis, bp, amount, holder, earned, expected, note, frozen]);
    const keep = new Set(wanted.map((w) => w.partner_id));
    for (const s of l.shares) {
      if (!keep.has(s.partner_id)) await tx.query("DELETE FROM commission_shares WHERE id = $1", [s.id]);
    }
    for (const w of wanted) {
      const had = l.shares.find((s) => s.partner_id === w.partner_id);
      if (had) {
        await tx.query("UPDATE commission_shares SET part_kind = $2, bp = $3, amount_paise = $4 WHERE id = $1",
          [had.id, w.part_kind, w.bp, w.amount_paise]);
      } else {
        await tx.query(
          `INSERT INTO commission_shares (client_id, agent_id, partner_id, part_kind, bp, amount_paise) VALUES ($1, $2, $3, $4, $5, $6)`,
          [clientId, agentId, w.partner_id, w.part_kind, w.bp, w.amount_paise]);
      }
    }
    const summary = (r: CommissionRecord | null, sh: Share[], total: number) => r && ({
      basis: r.basis, bp: r.bp, amount_paise: r.amount_paise, holder: r.holder_partner_id, earned_on: r.earned_on,
      expected_on: r.expected_on, total, shares: sh.map((s) => ({ partner: s.partner_id, kind: s.part_kind, bp: s.bp, amount_paise: s.amount_paise })),
    });
    await logRow(tx, agentId, clientId, labelOf(l.policy), "commission", l.created ? "set" : "change",
      l.created ? null : summary(l.record, l.shares, l.pc.total), summary(nextRecord, nextShares, after.total));
    return { status: 200, body: { ok: true, version: l.record.version + 1 } };
  });
}

/** Back to following the rates: only when no money is recorded. */
export async function removePolicyCommission(runTx: RunTx, agentId: string, clientId: string): Promise<SaveResult> {
  if (!isId(clientId)) return notFound();
  return runTx(async (tx) => {
    const l = await lockPolicy(tx, agentId, clientId);
    if (!l) return notFound();
    if (l.pc.moneyRecorded) return bad("HAS_MONEY", "Money is recorded on this policy. Remove the payments and write-offs first.");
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
    const refused = checkPayment(l.pc, line, body?.amount_paise);
    if (refused) return bad(refused.error, refused.message);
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

export async function writeOff(runTx: RunTx, agentId: string, clientId: string, body: any): Promise<SaveResult> {
  if (!isId(clientId)) return notFound();
  const undo = body?.undo === true;
  const line = body?.line === "source" ? "source" : isId(body?.line) ? String(body.line).toLowerCase() : null;
  if (!line) return bad("NO_LINE", "Pick which money this is.");
  return runTx(async (tx) => {
    const l = await lockPolicy(tx, agentId, clientId);
    if (!l) return notFound();
    const ln = l.pc.lines.find((x) => x.key === line);
    if (!ln) return bad("NO_LINE", "That part is not on this policy.");
    const isOff = ln.status === "written_off" || ln.status === "not_payable";
    if (!undo && (isOff || ln.balance <= 0)) return bad("NOTHING_LEFT", "Nothing is left to write off on this part.");
    if (undo && !(line === "source" ? l.record.written_off_at : l.shares.find((s) => s.id === line)?.written_off_at)) {
      return bad("NOT_WRITTEN_OFF", "This part is not written off.");
    }
    if (!undo) await freezeIfNeeded(tx, agentId, l);
    if (line === "source") await bump(tx, clientId, `written_off_at = ${undo ? "NULL" : "now()"}`, []);
    else {
      await tx.query(`UPDATE commission_shares SET written_off_at = ${undo ? "NULL" : "now()"} WHERE id = $1 AND client_id = $2`, [line, clientId]);
      await bump(tx, clientId, "", []);
    }
    await logRow(tx, agentId, clientId, labelOf(l.policy), "line", undo ? "undo_write_off" : "write_off", null,
      { line, direction: ln.direction, partner: ln.from.partner_id, left_paise: ln.balance });
    if (undo) await unfreezeIfClear(tx, agentId, clientId, labelOf(l.policy));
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
    const dup = await tx.query("SELECT count(*)::int AS n FROM commission_payments WHERE agent_id = $1 AND bulk_id = $2", [agentId, bulkId]);
    if (dup.rows[0].n > 0) return { status: 200, body: { ok: true, bulk_id: bulkId, recorded: dup.rows[0].n, repeated: true } };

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
        if (!ln || ln.direction !== "in" || ln.balance <= 0 || ln.status === "written_off") { skipped++; continue; }
        pay.c.push(policy.id); pay.s.push(key === "source" ? null : key); pay.a.push(ln.balance);
        meta.set(`${policy.id}|${key}`, { label: labelOf(policy), partner: ln.from.partner_id ?? null });
        total += ln.balance;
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
    // With nothing left on a policy, its total follows the rates again (old value read from the row before the update).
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
