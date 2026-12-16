/**
 * Commission and Earnings: every rule and every sum, in one place.
 * Plan: docs/plans/2026-12-16-broker-commission-earnings.md, sections 0a, 5, 18 (18.11 wins).
 *
 * Entirely manual. Every input was typed or picked by the advisor: rates, partners, shares,
 * payments, write-offs. Nothing is read off a document or a statement, nothing is suggested.
 *
 * Worked out when read, never stored by a batch: the server sends the advisor's rates, settings,
 * partners and policies with their commission records, shares and payments, and this module turns
 * them into lines and totals. The server uses the same module to check every write, so a number
 * shown and a number checked cannot differ.
 *
 * Money in whole paise (integers). Percentages in basis points (15% = 1500). A % part is floored
 * to the paisa, so a 50/50 split of an odd total leaves the extra paisa with the advisor.
 * Dates "YYYY-MM-DD", today = India's date.
 *
 * Zero imports beyond commissionBase.ts.
 */
import { addDays, daysBetween, financialYearStart } from "./commissionBase";

/* ── Inputs ─────────────────────────────────────────────────────────────── */

export type TypeGroup = "health" | "motor" | "life" | "term" | "travel" | "others";
export const TYPE_GROUPS: TypeGroup[] = ["health", "motor", "life", "term", "travel", "others"];

export function typeGroup(insuranceType: string | null | undefined): TypeGroup {
  const t = (insuranceType || "health").toLowerCase();
  return t === "health" || t === "motor" || t === "life" || t === "term" || t === "travel" ? t : "others";
}

export type RowKind = "broker" | "direct" | "any_other";

export interface RateRow {
  row_kind: RowKind;
  broker_id: string | null;
  type_group: TypeGroup;
  /** Basis points: 15% = 1500. 0 is allowed ("I earn nothing on this"). */
  bp: number;
}

export interface Settings {
  posp_bp: number | null;
  partner_bp: number | null;
  default_payer: "me" | "partner";
  expected_days: number;
  /** Lines expected before this day, with no money recorded, read "Before tracking" (D18). */
  track_from: string | null;
}

export const DEFAULT_SETTINGS: Settings = {
  posp_bp: null, partner_bp: null, default_payer: "me", expected_days: 45, track_from: null,
};

export interface Partner {
  id: string;
  name: string;
  kind: "posp" | "agent";
  archived: boolean;
}

/** One finished policy, as the server reads it (premium and start date from commissionBase.ts). */
export interface PolicyIn {
  id: string;
  /** The policyholder's name, as shown on the policy lists. */
  label: string;
  policy_number?: string | null;
  insurer: string | null;
  insurance_type: string | null;
  sold_via: "broker" | "direct" | "other" | null;
  broker_id: string | null;
  broker_other_name: string | null;
  premium_paise: number | null;
  start: string | null;
}

/** The advisor's own entry for one policy. Exists only once they acted on its commission. */
export interface CommissionRecord {
  client_id: string;
  basis: "rate" | "percent" | "amount";
  bp: number | null;
  amount_paise: number | null;
  /** The partner the broker pays, when "the partner gets paid"; null = the broker pays me. */
  holder_partner_id: string | null;
  /** Changes which month the commission is counted in. */
  earned_on: string | null;
  /** When the money should come, for every line of this policy. */
  expected_on: string | null;
  /** Written off: the source line's unpaid part will not come. */
  written_off_at: string | null;
  /** Set on the first payment or write-off: the total stops following rates and premium edits. */
  frozen_total_paise: number | null;
  note: string | null;
  version: number;
}

export interface Share {
  id: string;
  client_id: string;
  partner_id: string;
  part_kind: "percent" | "amount";
  bp: number | null;
  amount_paise: number | null;
  /** Not payable: the partner let the unpaid part go. */
  written_off_at: string | null;
}

export interface Payment {
  id: string;
  client_id: string;
  /** Null = the policy's source line (from the broker, the insurer, or the partner who holds it). */
  share_id: string | null;
  amount_paise: number;
  paid_on: string;
  mode: string;
  reference: string | null;
  note: string | null;
  bulk_id: string | null;
}

export interface Book {
  today: string;
  settings: Settings;
  rates: RateRow[];
  partners: Partner[];
  policies: PolicyIn[];
  records: CommissionRecord[];
  shares: Share[];
  payments: Payment[];
}

/* ── Rates ──────────────────────────────────────────────────────────────── */

export type Issue = "needs_broker" | "needs_rate" | "needs_premium" | "needs_date" | "needs_look";

export type RateSource =
  | { kind: "frozen" }
  | { kind: "hand_amount" }
  | { kind: "hand_percent"; bp: number }
  | { kind: "rate"; row: RowKind; broker_id: string | null; group: TypeGroup; bp: number };

/** Which rate row applies (18.3): the broker's own row, Direct, else "Any other broker". */
export function findRate(p: Pick<PolicyIn, "sold_via" | "broker_id" | "insurance_type">, rates: RateRow[]):
  { row: RowKind; broker_id: string | null; group: TypeGroup; bp: number } | null {
  const group = typeGroup(p.insurance_type);
  const pick = (kind: RowKind, broker: string | null) =>
    rates.find((r) => r.row_kind === kind && r.type_group === group && (kind !== "broker" || r.broker_id === broker));
  let hit: RateRow | undefined;
  if (p.sold_via === "direct") hit = pick("direct", null);
  else if (p.sold_via === "broker") hit = pick("broker", p.broker_id) ?? pick("any_other", null);
  else if (p.sold_via === "other") hit = pick("any_other", null);
  return hit ? { row: hit.row_kind, broker_id: hit.broker_id, group, bp: hit.bp } : null;
}

/** floor(total x bp / 10000) in paise, exact for any total below 9e11 paise. */
export const partOf = (total: number, bp: number) => Math.floor((total * bp) / 10_000);

/** The policy's total commission, or why there is none. */
export function policyTotal(p: PolicyIn, rec: CommissionRecord | undefined, rates: RateRow[]):
  { total: number; source: RateSource } | { issue: Issue } {
  if (rec?.frozen_total_paise != null) return { total: rec.frozen_total_paise, source: { kind: "frozen" } };
  if (rec?.basis === "amount" && rec.amount_paise != null) return { total: rec.amount_paise, source: { kind: "hand_amount" } };
  if (rec?.basis === "percent" && rec.bp != null) {
    if (p.premium_paise == null) return { issue: "needs_premium" };
    return { total: partOf(p.premium_paise, rec.bp), source: { kind: "hand_percent", bp: rec.bp } };
  }
  if (!p.sold_via) return { issue: "needs_broker" };
  const rate = findRate(p, rates);
  if (!rate) return { issue: "needs_rate" };
  if (p.premium_paise == null) return { issue: "needs_premium" };
  return { total: partOf(p.premium_paise, rate.bp), source: { kind: "rate", ...rate } };
}

/* ── Lines ──────────────────────────────────────────────────────────────── */

export type LineStatus =
  | "written_off" | "not_payable" | "received" | "paid"
  | "before_tracking" | "late" | "part" | "not_due";

export interface Line {
  /** "source" or the share id: what a payment is recorded against. */
  key: string;
  client_id: string;
  direction: "in" | "out";
  /** Who the money moves with. */
  from: { kind: "broker" | "insurer" | "other_broker" | "partner"; partner_id: string | null };
  amount: number;
  expected: string | null;
  paid: number;
  balance: number;
  /** The unpaid part given up (written off / not payable), 0 otherwise. */
  dropped: number;
  status: LineStatus;
  daysLate: number;
}

export interface PolicyCommission {
  policy: PolicyIn;
  record: CommissionRecord | null;
  issue: Issue | null;
  total: number;
  source: RateSource | null;
  earnedOn: string | null;
  parts: { share: Share; partner: Partner | null; amount: number }[];
  /** Agreed share: total minus every partner's part. */
  myShare: number;
  lines: Line[];
  /** Has any payment or write-off: the total is (or becomes) frozen. */
  moneyRecorded: boolean;
  /** "own" | "posp" | "agent" | "both": where this policy's earnings come from. */
  via: "own" | "posp" | "agent" | "both";
}

function lineStatus(direction: "in" | "out", amount: number, paid: number, writtenOff: boolean,
  expected: string | null, s: Settings, today: string): { status: LineStatus; daysLate: number } {
  const balance = amount - paid;
  if (balance > 0 && writtenOff) return { status: direction === "in" ? "written_off" : "not_payable", daysLate: 0 };
  if (balance <= 0) return { status: direction === "in" ? "received" : "paid", daysLate: 0 };
  if (paid === 0 && expected && s.track_from && expected < s.track_from) return { status: "before_tracking", daysLate: 0 };
  if (expected && expected < today) return { status: "late", daysLate: daysBetween(expected, today) };
  if (paid > 0) return { status: "part", daysLate: 0 };
  return { status: "not_due", daysLate: 0 };
}

/** Index the book once: many policies, many lookups. */
export function indexBook(b: Book) {
  const rec = new Map(b.records.map((r) => [r.client_id, r]));
  const shares = new Map<string, Share[]>();
  for (const s of b.shares) shares.set(s.client_id, [...(shares.get(s.client_id) ?? []), s]);
  const pays = new Map<string, Payment[]>();
  for (const p of b.payments) pays.set(p.client_id, [...(pays.get(p.client_id) ?? []), p]);
  const partners = new Map(b.partners.map((p) => [p.id, p]));
  return { rec, shares, pays, partners };
}

/** One policy's commission: total, parts, my share, lines with status. */
export function policyCommission(
  p: PolicyIn, b: Pick<Book, "today" | "settings" | "rates">,
  rec: CommissionRecord | undefined, shares: Share[], payments: Payment[], partners: Map<string, Partner>,
): PolicyCommission {
  const earnedOn = rec?.earned_on ?? p.start;
  const moneyRecorded = payments.length > 0 || !!rec?.written_off_at || shares.some((s) => !!s.written_off_at);
  const base: PolicyCommission = {
    policy: p, record: rec ?? null, issue: null, total: 0, source: null, earnedOn,
    parts: [], myShare: 0, lines: [], moneyRecorded, via: "own",
  };
  const t = policyTotal(p, rec, b.rates);
  if ("issue" in t) return { ...base, issue: t.issue };
  if (!earnedOn) return { ...base, issue: "needs_date", total: t.total, source: t.source };

  const total = t.total;
  const parts = shares.map((s) => ({
    share: s,
    partner: partners.get(s.partner_id) ?? null,
    amount: s.part_kind === "percent" ? partOf(total, s.bp ?? 0) : s.amount_paise ?? 0,
  }));
  const partSum = parts.reduce((a, x) => a + x.amount, 0);
  const kinds = new Set(parts.map((x) => x.partner?.kind));
  const via = parts.length === 0 ? "own" : kinds.has("posp") && kinds.has("agent") ? "both" : kinds.has("posp") ? "posp" : "agent";
  if (partSum > total || parts.some((x) => x.amount <= 0)) {
    return { ...base, issue: "needs_look", total, source: t.source, parts, via };
  }

  const expected = rec?.expected_on ?? (p.start ? addDays(p.start, b.settings.expected_days) : null);
  const paidOn = (key: string | null) => payments.filter((x) => x.share_id === key).reduce((a, x) => a + x.amount_paise, 0);
  const lines: Line[] = [];
  const make = (key: string, direction: "in" | "out", from: Line["from"], amount: number, writtenOff: boolean) => {
    const paid = paidOn(key === "source" ? null : key);
    const st = lineStatus(direction, amount, paid, writtenOff, expected, b.settings, b.today);
    const balance = amount - paid;
    lines.push({
      key, client_id: p.id, direction, from, amount, expected, paid, balance,
      dropped: writtenOff && balance > 0 ? balance : 0, status: st.status, daysLate: st.daysLate,
    });
  };

  const holder = rec?.holder_partner_id ? parts.find((x) => x.share.partner_id === rec.holder_partner_id) : undefined;
  const sourceKind: Line["from"]["kind"] =
    p.sold_via === "direct" ? "insurer" : p.sold_via === "other" ? "other_broker" : "broker";
  if (holder) {
    // The broker pays the partner, who passes on everything but their own part.
    const amount = total - holder.amount;
    if (amount > 0) make("source", "in", { kind: "partner", partner_id: holder.share.partner_id }, amount, !!rec?.written_off_at);
  } else if (total > 0) {
    make("source", "in", { kind: sourceKind, partner_id: null }, total, !!rec?.written_off_at);
  }
  for (const x of parts) {
    if (x === holder) continue;
    make(x.share.id, "out", { kind: "partner", partner_id: x.share.partner_id }, x.amount, !!x.share.written_off_at);
  }
  return { ...base, total, source: t.source, parts, myShare: total - partSum, lines, via };
}

export function allCommissions(b: Book): PolicyCommission[] {
  const ix = indexBook(b);
  return b.policies.map((p) =>
    policyCommission(p, b, ix.rec.get(p.id), ix.shares.get(p.id) ?? [], ix.pays.get(p.id) ?? [], ix.partners));
}

/* ── Filters and periods ────────────────────────────────────────────────── */

export type PeriodKey = "this_month" | "last_month" | "this_fy" | "last_fy" | "all" | "custom";

export function periodRange(key: PeriodKey, today: string, from?: string | null, to?: string | null):
  { from: string | null; to: string | null } {
  const [y, m] = today.split("-").map(Number);
  const first = (yy: number, mm: number) => new Date(Date.UTC(yy, mm - 1, 1)).toISOString().slice(0, 10);
  const lastDay = (yy: number, mm: number) => new Date(Date.UTC(yy, mm, 0)).toISOString().slice(0, 10);
  if (key === "this_month") return { from: first(y, m), to: lastDay(y, m) };
  if (key === "last_month") { const d = new Date(Date.UTC(y, m - 2, 1)); return { from: first(d.getUTCFullYear(), d.getUTCMonth() + 1), to: lastDay(d.getUTCFullYear(), d.getUTCMonth() + 1) }; }
  const fy = financialYearStart(today);
  const fyY = Number(fy.slice(0, 4));
  if (key === "this_fy") return { from: fy, to: `${fyY + 1}-03-31` };
  if (key === "last_fy") return { from: `${fyY - 1}-04-01`, to: `${fyY}-03-31` };
  if (key === "custom") return { from: from ?? null, to: to ?? null };
  return { from: null, to: null };
}

export interface Filters {
  /** A broker id, "direct", "other" or null for all. */
  broker: string | null;
  /** A partner id, "posp", "agent", "none" (sold by me alone) or null for all. */
  partner: string | null;
  type: TypeGroup | null;
}

/** Filters pick WHOLE policies, so "My earnings" is always a real share, never one line of it. */
export function matches(pc: PolicyCommission, f: Filters): boolean {
  const p = pc.policy;
  if (f.type && typeGroup(p.insurance_type) !== f.type) return false;
  if (f.broker) {
    if (f.broker === "direct" ? p.sold_via !== "direct"
      : f.broker === "other" ? p.sold_via !== "other"
      : p.sold_via !== "broker" || p.broker_id !== f.broker) return false;
  }
  if (f.partner) {
    const ids = pc.parts.map((x) => x.share.partner_id);
    if (f.partner === "none") { if (ids.length) return false; }
    else if (f.partner === "posp" || f.partner === "agent") { if (!pc.parts.some((x) => x.partner?.kind === f.partner)) return false; }
    else if (!ids.includes(f.partner)) return false;
  }
  return true;
}

const inRange = (d: string | null, r: { from: string | null; to: string | null }) =>
  !!d && (!r.from || d >= r.from) && (!r.to || d <= r.to);

/* ── The cards ──────────────────────────────────────────────────────────── */

export interface Summary {
  /** Earned in the period (18.11 finding 3): agreed share minus what was written off or let go. */
  earned: { total: number; own: number; posp: number; agent: number; both: number; policies: number };
  /** Money to come to me, as of today across all periods: every in line, split so it adds up. */
  toCome: { all: number; received: number; notDue: number; late: number; part: number; beforeTracking: number; writtenOff: number };
  /** Money I give partners, as of today across all periods. */
  toGive: { all: number; paid: number; owe: number; late: number; beforeTracking: number; notPayable: number; partners: number };
  /** Late money to come by how late. */
  howLate: { d30: number; d60: number; d90: number; over: number };
  byMonth: { month: string; amount: number }[];
  byBroker: { key: string; amount: number }[];
  issues: Record<Issue, number>;
}

/** Net earned on one policy: in lines minus out lines, less what was written off / let go. */
export function netEarned(pc: PolicyCommission): number {
  let n = 0;
  for (const l of pc.lines) n += l.direction === "in" ? l.amount - l.dropped : -(l.amount - l.dropped);
  return n;
}

export function brokerKey(p: PolicyIn): string {
  return p.sold_via === "broker" && p.broker_id ? p.broker_id : p.sold_via ?? "not_set";
}

export function summarise(all: PolicyCommission[], f: Filters, period: { from: string | null; to: string | null }): Summary {
  const s: Summary = {
    earned: { total: 0, own: 0, posp: 0, agent: 0, both: 0, policies: 0 },
    toCome: { all: 0, received: 0, notDue: 0, late: 0, part: 0, beforeTracking: 0, writtenOff: 0 },
    toGive: { all: 0, paid: 0, owe: 0, late: 0, beforeTracking: 0, notPayable: 0, partners: 0 },
    howLate: { d30: 0, d60: 0, d90: 0, over: 0 },
    byMonth: [], byBroker: [],
    issues: { needs_broker: 0, needs_rate: 0, needs_premium: 0, needs_date: 0, needs_look: 0 },
  };
  const months = new Map<string, number>();
  const brokers = new Map<string, number>();
  const owed = new Set<string>();
  for (const pc of all) {
    if (!matches(pc, f)) continue;
    if (pc.issue) { s.issues[pc.issue]++; continue; }
    if (inRange(pc.earnedOn, period)) {
      const n = netEarned(pc);
      s.earned.total += n;
      s.earned[pc.via] += n;
      s.earned.policies++;
      const m = (pc.earnedOn as string).slice(0, 7);
      months.set(m, (months.get(m) ?? 0) + n);
      const k = brokerKey(pc.policy);
      brokers.set(k, (brokers.get(k) ?? 0) + n);
    }
    for (const l of pc.lines) {
      const open = l.balance > 0 ? l.balance : 0;
      if (l.direction === "in") {
        s.toCome.all += l.amount;
        s.toCome.received += l.paid;
        if (l.status === "written_off") s.toCome.writtenOff += open;
        else if (l.status === "before_tracking") s.toCome.beforeTracking += open;
        else if (l.status === "late") {
          s.toCome.late += open;
          const d = l.daysLate;
          if (d <= 30) s.howLate.d30 += open; else if (d <= 60) s.howLate.d60 += open;
          else if (d <= 90) s.howLate.d90 += open; else s.howLate.over += open;
        } else if (l.status === "part") s.toCome.part += open;
        else if (l.status === "not_due") s.toCome.notDue += open;
        // Paid above the agreed amount cannot happen (refused), so received + open buckets = all.
      } else {
        s.toGive.all += l.amount;
        s.toGive.paid += l.paid;
        if (l.status === "not_payable") s.toGive.notPayable += open;
        else if (l.status === "before_tracking") s.toGive.beforeTracking += open;
        else if (open > 0) {
          s.toGive.owe += open;
          if (l.status === "late") s.toGive.late += open;
          if (l.from.partner_id) owed.add(l.from.partner_id);
        }
      }
    }
  }
  s.toGive.partners = owed.size;
  s.byMonth = Array.from(months.entries()).sort((a, b) => a[0].localeCompare(b[0])).map(([month, amount]) => ({ month, amount }));
  s.byBroker = Array.from(brokers.entries()).sort((a, b) => b[1] - a[1]).map(([key, amount]) => ({ key, amount }));
  return s;
}

/** "Still to come" on the big card: not due + part + late (before tracking and written off are not). */
export const stillToCome = (s: Summary) => s.toCome.notDue + s.toCome.part + s.toCome.late;

/* ── Partners tab ───────────────────────────────────────────────────────── */

export interface PartnerRow {
  partner: Partner;
  policies: number;
  /** I give them (out lines). */
  give: { agreed: number; paid: number; owe: number; late: number };
  /** They give me (they hold the broker's payout). */
  get: { agreed: number; came: number; toCome: number; late: number };
}

export function partnerRows(all: PolicyCommission[], partners: Partner[]): PartnerRow[] {
  const rows = new Map(partners.map((p) => [p.id, {
    partner: p, policies: 0,
    give: { agreed: 0, paid: 0, owe: 0, late: 0 },
    get: { agreed: 0, came: 0, toCome: 0, late: 0 },
  } as PartnerRow]));
  for (const pc of all) {
    if (pc.issue) continue;
    for (const x of pc.parts) rows.get(x.share.partner_id) && (rows.get(x.share.partner_id)!.policies++);
    for (const l of pc.lines) {
      if (l.from.kind !== "partner" || !l.from.partner_id) continue;
      const r = rows.get(l.from.partner_id);
      if (!r) continue;
      const open = l.balance > 0 && l.status !== "written_off" && l.status !== "not_payable" && l.status !== "before_tracking" ? l.balance : 0;
      if (l.direction === "out") {
        r.give.agreed += l.amount; r.give.paid += l.paid; r.give.owe += open;
        if (l.status === "late") r.give.late += open;
      } else {
        r.get.agreed += l.amount; r.get.came += l.paid; r.get.toCome += open;
        if (l.status === "late") r.get.late += open;
      }
    }
  }
  return Array.from(rows.values());
}

/* ── Saving rates: what will happen (shown before saving) ───────────────── */

export interface RatesPreview {
  total: number;
  followRate: number;
  byHand: number;
  moneyRecorded: number;
  noRate: number;
  noBroker: number;
}

/** Every finished policy lands in exactly one group, so the groups add up to the total. */
export function previewRates(b: Book, next: RateRow[]): RatesPreview {
  const ix = indexBook(b);
  const out: RatesPreview = { total: 0, followRate: 0, byHand: 0, moneyRecorded: 0, noRate: 0, noBroker: 0 };
  for (const p of b.policies) {
    out.total++;
    const rec = ix.rec.get(p.id);
    if (rec?.frozen_total_paise != null) { out.moneyRecorded++; continue; }
    if (rec && rec.basis !== "rate") { out.byHand++; continue; }
    if (!p.sold_via) { out.noBroker++; continue; }
    if (!findRate(p, next)) { out.noRate++; continue; }
    out.followRate++;
  }
  return out;
}

/* ── Checks for writes (the server runs these on the locked rows) ───────── */

export type Refusal = { error: string; message: string };

/** A new commission entry may not drop, flip or cut a line that already has money on it. */
export function checkEdit(before: PolicyCommission, after: PolicyCommission): Refusal | null {
  if (after.issue === "needs_look") {
    return { error: "PARTS_TOO_BIG", message: "The partners' parts add up to more than the commission." };
  }
  const paidBefore = before.lines.filter((l) => l.paid > 0);
  if (paidBefore.length && (before.record?.holder_partner_id ?? null) !== (after.record?.holder_partner_id ?? null)) {
    return { error: "HOLDER_HAS_MONEY", message: "Money is already recorded, so who gets paid by the broker cannot change." };
  }
  for (const l of paidBefore) {
    const now = after.lines.find((x) => x.key === l.key);
    if (!now || now.direction !== l.direction || now.from.partner_id !== l.from.partner_id) {
      return { error: "LINE_HAS_MONEY", message: "A part with money recorded on it cannot be removed. Remove its payments first." };
    }
    if (now.amount < l.paid) {
      return { error: "BELOW_PAID", message: "That is less than the money already recorded on it." };
    }
  }
  return null;
}

/** A payment must fit what is still open on its line. */
export function checkPayment(pc: PolicyCommission, key: string, amount: number): Refusal | null {
  if (pc.issue) return { error: "NO_COMMISSION", message: "This policy has no commission worked out yet." };
  const l = pc.lines.find((x) => x.key === key);
  if (!l) return { error: "NO_LINE", message: "That part is not on this policy." };
  if (l.status === "written_off" || l.status === "not_payable") {
    return { error: "WRITTEN_OFF", message: "This part is written off. Undo that first." };
  }
  if (!Number.isInteger(amount) || amount <= 0) return { error: "BAD_AMOUNT", message: "Type an amount above zero." };
  if (amount > l.balance) return { error: "ABOVE_BALANCE", message: "That is more than what is left on this part." };
  return null;
}
