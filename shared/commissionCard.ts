/**
 * The commission card on the policy page: what its boxes hold when it opens, what the typed values
 * come to, and what one Save sends. Kept apart from the screen so every rule can be tested.
 * Plan: docs/plans/2026-12-16-broker-commission-earnings.md, section 21.3 (2).
 *
 * Used by the portal only. The server checks everything again (commissionStore.saveCard).
 *
 * The boxes are filled in for the advisor in two cases, and neither counts until they press Save:
 * the last % typed for the same broker and type (R1), and last year's policy on a renewal (P11).
 */
import {
  brokerKey, policyCommission,
  type Book, type CommissionRecord, type PolicyCommission, type Share,
} from "./commission";

/* ── What people type ───────────────────────────────────────────────────── */

/** "15", "12.5", "15 %" -> basis points. Null when it is not a % from 0 to 100. */
export function bpFromInput(text: string): number | null {
  const s = text.replace(/[%\s]/g, "");
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(s)) return null;
  const bp = Math.round(Number(s) * 100);
  return bp <= 10_000 ? bp : null;
}
/** 1250 -> "12.5". */
export const inputFromBp = (bp: number) => String(bp / 100);

/** "1,234.50" or "₹ 1234" -> paise. Null when empty or not a sum of money. */
export function paiseFromInput(text: string): number | null {
  const s = text.replace(/[₹,\s]/g, "");
  if (!/^\d{1,11}(\.\d{1,2})?$/.test(s)) return null;
  const [r, p = ""] = s.split(".");
  return Number(r) * 100 + Number((p + "00").slice(0, 2));
}
export const inputFromPaise = (paise: number) => (paise % 100 === 0 ? String(paise / 100) : (paise / 100).toFixed(2));

/* ── The card's data and its boxes ──────────────────────────────────────── */

export type BrokerPick = { sold_via: "broker" | "direct" | "other"; broker_id: string | null; broker_other_name: string | null };
export type PayWay = "bank" | "upi" | "cheque" | "cash" | "other";

/** The parts of GET /policies/:id/commission the card works with. */
export interface CardData extends Book {
  partnerDetails: { id: string; usual_bp: number | null; archived: boolean }[];
  broker: { sold_via: BrokerPick["sold_via"] | null; broker_id: string | null; broker_other_name: string | null; broker_ref: string | null };
  last_typed: Record<string, number>;
  last_year: {
    broker: { sold_via: BrokerPick["sold_via"] | null; broker_id: string | null; broker_other_name: string | null };
    bp: number | null;
    share: { partner_id: string; bp: number; way: "i_give" | "they_sold" } | null;
  } | null;
}

/** `amount` null = not typed, so it follows what is still open on the line. */
export interface PayBox { date: string; amount: string | null; mode: PayWay }

export interface Draft {
  sold: BrokerPick | null;
  ref: string;
  mode: "pct" | "amt";
  pct: string;
  amt: string;
  /** Where a % the advisor did not type came from; null once they type. */
  pctFrom: "last_typed" | "last_year" | null;
  /** "When did it start?", only when the policy has no start date. */
  start: string;
  way: "only_me" | "i_give" | "they_sold";
  partner: string;
  /** Their share %, or MY share % when they sold it: as the box is labelled. */
  share: string;
  inPay: PayBox | null;
  outPay: PayBox | null;
}

const pickOf = (b: CardData["broker"] | NonNullable<CardData["last_year"]>["broker"]): BrokerPick | null =>
  b.sold_via ? { sold_via: b.sold_via, broker_id: b.broker_id, broker_other_name: b.broker_other_name } : null;
const sameBroker = (a: BrokerPick | null, b: BrokerPick | null) =>
  (a?.sold_via ?? "") === (b?.sold_via ?? "") && (a?.broker_id ?? "") === (b?.broker_id ?? "")
  && (a?.broker_other_name ?? "").toLowerCase() === (b?.broker_other_name ?? "").toLowerCase();
const typed = (rec: CommissionRecord | undefined) => rec?.basis === "percent" || rec?.basis === "amount";
/** The share box is labelled from the reader's side, the database keeps the partner's part. */
const flip = (way: Draft["way"], bp: number) => (way === "they_sold" ? 10_000 - bp : bp);

/** What is saved now. */
export function savedDraft(d: CardData): Draft {
  const p = d.policies[0], rec = d.records[0], s = d.shares[0];
  const way = !s ? "only_me" : rec?.holder_partner_id === s.partner_id ? "they_sold" : "i_give";
  return {
    sold: pickOf(d.broker), ref: d.broker.broker_ref ?? "",
    mode: rec?.basis === "amount" || (!typed(rec) && p.premium_paise == null) ? "amt" : "pct",
    pct: rec?.basis === "percent" && rec.bp != null ? inputFromBp(rec.bp) : "",
    amt: rec?.basis === "amount" && rec.amount_paise != null ? inputFromPaise(rec.amount_paise) : "",
    pctFrom: null, start: rec?.earned_on ?? "",
    way, partner: s?.partner_id ?? "", share: s?.bp != null ? inputFromBp(flip(way, s.bp)) : "",
    inPay: null, outPay: null,
  };
}

/** The last % typed for this broker (this kind of insurance), if there is one. */
export const lastPct = (d: CardData, sold: BrokerPick | null): number | undefined =>
  sold && sold.sold_via !== "other" ? d.last_typed[brokerKey(sold)] : undefined;

/**
 * The boxes when the card opens. On a policy with no commission yet: last year's broker (only when
 * none is set), %, partner and share on a renewal; else the last % typed for the broker. Nothing
 * that is saved is ever replaced. `usable` = this broker can still be picked (not archived).
 */
export function openDraft(d: CardData, usable: (brokerId: string) => boolean): Draft {
  const v = savedDraft(d);
  if (typed(d.records[0])) return v;
  const canPct = d.policies[0].premium_paise != null;
  const last = d.last_year;
  if (last) {
    const was = pickOf(last.broker);
    if (!v.sold && was && (was.sold_via !== "broker" || usable(was.broker_id ?? ""))) v.sold = was;
    if (canPct && last.bp != null && sameBroker(v.sold, was)) { v.pct = inputFromBp(last.bp); v.pctFrom = "last_year"; }
    const p = last.share && d.partnerDetails.find((x) => x.id === last.share!.partner_id);
    if (last.share && p && !p.archived && v.way === "only_me") {
      v.way = last.share.way; v.partner = p.id; v.share = inputFromBp(flip(v.way, last.share.bp));
    }
  }
  const bp = lastPct(d, v.sold);
  if (!v.pct && canPct && bp !== undefined) { v.pct = inputFromBp(bp); v.pctFrom = "last_typed"; }
  return v;
}

/** Another broker picked: a % the advisor did not type follows that broker, or goes. */
export function withBroker(d: CardData, v: Draft, sold: BrokerPick): Draft {
  const next = { ...v, sold };
  if (typed(d.records[0]) || d.policies[0].premium_paise == null || (v.pct && !v.pctFrom)) return next;
  const last = d.last_year;
  if (last?.bp != null && sameBroker(sold, pickOf(last.broker))) return { ...next, pct: inputFromBp(last.bp), pctFrom: "last_year" };
  const bp = lastPct(d, sold);
  return bp === undefined ? { ...next, pct: "", pctFrom: null } : { ...next, pct: inputFromBp(bp), pctFrom: "last_typed" };
}

/** Another choice in step 3: the share box keeps meaning the same split. */
export function withWay(v: Draft, way: Draft["way"]): Draft {
  const bp = bpFromInput(v.share);
  const turned = way !== "only_me" && v.way !== "only_me" && way !== v.way && bp !== null;
  return { ...v, way, share: turned ? inputFromBp(10_000 - bp) : v.share, inPay: way === v.way ? v.inPay : null, outPay: way === "i_give" ? v.outPay : null };
}

/** Another partner: their usual share fills the box. */
export function withPartner(d: Pick<CardData, "partnerDetails">, v: Draft, id: string): Draft {
  const usual = d.partnerDetails.find((p) => p.id === id)?.usual_bp;
  return { ...v, partner: id, share: usual == null ? "" : inputFromBp(flip(v.way, usual)) };
}

/** The policy as it would be with what is in the boxes: the same sums as everywhere else. */
export function preview(d: CardData, v: Draft): PolicyCommission {
  const p = d.policies[0], rec = d.records[0], had = d.shares[0];
  const bp = v.mode === "pct" ? bpFromInput(v.pct) : null;
  const amount = v.mode === "amt" ? paiseFromInput(v.amt) : null;
  const basis: CommissionRecord["basis"] = bp !== null ? "percent" : amount !== null ? "amount" : "rate";
  const same = basis === rec?.basis && bp === (rec?.bp ?? null) && amount === (rec?.amount_paise ?? null);
  const theirs = v.way === "only_me" ? null : bpFromInput(v.share);
  const record: CommissionRecord = {
    client_id: p.id, basis, bp, amount_paise: amount, holder_partner_id: v.way === "they_sold" && v.partner ? v.partner : null,
    earned_on: v.start || null, expected_on: null, written_off_at: null, note: null, version: rec?.version ?? 0,
    frozen_total_paise: same ? rec?.frozen_total_paise ?? null : null,
  };
  const shares: Share[] = v.way === "only_me" || !v.partner ? [] : [{
    id: had?.partner_id === v.partner ? had.id : "new", client_id: p.id, partner_id: v.partner, part_kind: "percent",
    bp: theirs === null ? 0 : flip(v.way, theirs), amount_paise: null, written_off_at: null,
  }];
  const policy = { ...p, sold_via: v.sold?.sold_via ?? null, broker_id: v.sold?.broker_id ?? null, broker_other_name: v.sold?.broker_other_name ?? null };
  return policyCommission(policy, d, record, shares, d.payments, new Map(d.partners.map((x) => [x.id, x])));
}

/** What the amount box shows: typed, or what is still open, in whole rupees like the rest of the card. */
export const payAmount = (b: PayBox, left: number) => b.amount ?? String(Math.round(left / 100));

/* ── One Save ───────────────────────────────────────────────────────────── */

export interface CardSave {
  version: number;
  seen_broker: BrokerPick | { sold_via: null; broker_id: null; broker_other_name: null };
  broker?: BrokerPick & { broker_ref: string | null };
  commission?: { pct: string } | { amount_paise: number };
  start_date?: string;
  share?: { partner_id: string; way: "i_give" | "they_sold"; pct: string } | null;
  payments?: { line: "source" | "partner"; amount_paise: number; paid_on: string; mode: PayWay }[];
}
/** What is missing, as the end of a text key (earn.need_...). */
export type Need = "broker" | "commission" | "commission_first" | "pct" | "amount" | "partner" | "their_share" | "my_share" | "start" | "pay_amount" | "pay_date";

/** The body for the server, or what is missing. `null` = nothing has changed. Only what changed is sent. */
export function cardSave(d: CardData, v: Draft): { save: CardSave | null } | { need: Need } {
  const rec = d.records[0], had = savedDraft(d);
  const out: CardSave = { version: rec?.version ?? 0, seen_broker: pickOf(d.broker) ?? { sold_via: null, broker_id: null, broker_other_name: null } };
  const moved = !sameBroker(v.sold, had.sold);
  if (moved || v.ref.trim() !== had.ref) {
    if (!v.sold) return { need: "broker" };
    out.broker = { ...v.sold, broker_ref: v.ref.trim() || null };
  }

  const text = (v.mode === "pct" ? v.pct : v.amt).trim();
  if (!text) {
    if (typed(rec)) return { need: "commission" };
    if (v.way !== "only_me" || v.inPay || v.outPay || v.start !== had.start) return { need: "commission_first" };
  } else if (v.mode === "pct") {
    const bp = bpFromInput(text);
    if (bp === null) return { need: "pct" };
    // Sent again when the broker moved, so "typed last time" is remembered for the new one.
    if (rec?.basis !== "percent" || rec.bp !== bp || moved) out.commission = { pct: inputFromBp(bp) };
  } else {
    const paise = paiseFromInput(text);
    if (paise === null) return { need: "amount" };
    if (rec?.basis !== "amount" || rec.amount_paise !== paise) out.commission = { amount_paise: paise };
  }

  if (!d.policies[0].start && v.start !== had.start) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v.start) || v.start < "1950-01-01") return { need: "start" };
    out.start_date = v.start;
  }

  if (v.way === "only_me") { if (had.way !== "only_me") out.share = null; }
  else {
    if (!v.partner) return { need: "partner" };
    const bp = bpFromInput(v.share);
    if (bp === null || bp <= 0 || (v.way === "they_sold" && bp >= 10_000)) return { need: v.way === "they_sold" ? "my_share" : "their_share" };
    if (v.way !== had.way || v.partner !== had.partner || bp !== bpFromInput(had.share)) {
      out.share = { partner_id: v.partner, way: v.way, pct: inputFromBp(flip(v.way, bp)) };
    }
  }

  const after = preview(d, v), payments: NonNullable<CardSave["payments"]> = [];
  for (const [line, b] of [["source", v.inPay], ["partner", v.way === "i_give" ? v.outPay : null]] as const) {
    if (!b) continue;
    const l = after.lines.find((x) => (line === "source" ? x.key === "source" : x.direction === "out"));
    const paise = paiseFromInput(payAmount(b, l?.left ?? 0));
    if (!paise) return { need: "pay_amount" };
    if (!b.date || b.date > d.today) return { need: "pay_date" };
    payments.push({ line, amount_paise: paise, paid_on: b.date, mode: b.mode });
  }
  if (payments.length) out.payments = payments;

  const changed = out.broker || out.commission || out.start_date || out.share !== undefined || out.payments;
  return { save: changed ? out : null };
}
