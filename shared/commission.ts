/**
 * Commission and Earnings: every rule and every sum, in one place.
 * Plan: docs/plans/2026-12-16-broker-commission-earnings.md, section 21 (it replaces 5 and 18).
 *
 * Entirely manual. Every input was typed or picked by the advisor. A policy has a commission only
 * once the advisor saved one: nothing is counted from a usual %, last year's policy or a rate.
 *
 * Worked out when read, never stored by a batch: the server sends the advisor's policies with their
 * commission records, shares and payments, and this module turns them into lines and totals. The
 * server uses the same module to check every write, so a number shown and a number checked cannot
 * differ.
 *
 * Money in whole paise (integers). Percentages in basis points (15% = 1500). A % part is floored
 * to the paisa, so a 50/50 split of an odd total leaves the extra paisa with the advisor.
 * Dates "YYYY-MM-DD", today = India's date.
 *
 * Not used any more, still sent for pages opened before the redesign: rates, track_from,
 * posp_bp, partner_bp, default_payer, expected_on.
 */
import { addDays, daysBetween, financialYearStart } from "./commissionBase";

/* ── Inputs ─────────────────────────────────────────────────────────────── */

export type TypeGroup = "health" | "motor" | "life" | "term" | "travel" | "others";

export function typeGroup(insuranceType: string | null | undefined): TypeGroup {
  const t = (insuranceType || "health").toLowerCase();
  return t === "health" || t === "motor" || t === "life" || t === "term" || t === "travel" ? t : "others";
}

export interface Settings {
  posp_bp: number | null;
  partner_bp: number | null;
  default_payer: "me" | "partner";
  /** Money is late this many days after the policy starts. */
  expected_days: number;
  track_from: string | null;
}

export const DEFAULT_SETTINGS: Settings = {
  posp_bp: null, partner_bp: null, default_payer: "me", expected_days: 60, track_from: null,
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

/** The advisor's own entry for one policy. */
export interface CommissionRecord {
  client_id: string;
  /** "rate" = nothing typed yet (the record exists for another reason, such as a payment). */
  basis: "rate" | "percent" | "amount";
  bp: number | null;
  amount_paise: number | null;
  /** The partner who sold it and gets the broker's money; null = the broker pays me. */
  holder_partner_id: string | null;
  /** "When did it start?", asked only when the policy itself has no start date. */
  earned_on: string | null;
  expected_on: string | null;
  /** Written off before the redesign: the unpaid part will not come. */
  written_off_at: string | null;
  /** Set on the first payment: the total stops following premium edits. */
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
  written_off_at: string | null;
}

export interface Payment {
  id: string;
  client_id: string;
  /** Null = the policy's source line (from the broker, the insurer, or the partner who sold it). */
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
  partners: Partner[];
  policies: PolicyIn[];
  records: CommissionRecord[];
  shares: Share[];
  payments: Payment[];
}

/* ── One policy ─────────────────────────────────────────────────────────── */

/** Why there is no commission to show: none typed yet; a % but no premium; parts above the total. */
export type Issue = "not_added" | "needs_premium" | "needs_look";

/** Money in: late / part / waiting / received. Money to a partner: waiting (for the broker) / pay_now / paid. */
export type LineStatus = "waiting" | "part" | "late" | "received" | "pay_now" | "paid" | "written_off";

export interface Line {
  /** "source" or the share id: what a payment is recorded against. */
  key: string;
  client_id: string;
  direction: "in" | "out";
  /** Who the money moves with. */
  from: { kind: "broker" | "insurer" | "other_broker" | "partner"; partner_id: string | null };
  amount: number;
  paid: number;
  /** What is still to move. Never below 0; 0 once written off. */
  left: number;
  status: LineStatus;
  daysLate: number;
  /** The newest payment's date. */
  lastPaidOn: string | null;
}

export interface PolicyCommission {
  policy: PolicyIn;
  record: CommissionRecord | null;
  issue: Issue | null;
  total: number;
  /** The policy's start, or the date the advisor typed when it has none. */
  start: string | null;
  /** From this day on, money not received is late. */
  expected: string | null;
  parts: { share: Share; partner: Partner | null; amount: number }[];
  partsTotal: number;
  myShare: number;
  /** Step 3 on the card: only me, I give a partner a share, or a partner sold it. */
  way: "only_me" | "i_give" | "they_sold";
  lines: Line[];
  /** Still to get, and how much of the total I still owe partners. */
  toGet: number;
  owe: number;
  /** Has any payment or write-off: the total is fixed. */
  moneyRecorded: boolean;
}

/** floor(total x bp / 10000) in paise, exact for any total below 9e11 paise. */
export const partOf = (total: number, bp: number) => Math.floor((total * bp) / 10_000);

/** Advisors see and type whole rupees, so a gap under one rupee is not money still to move. */
const UNDER_A_RUPEE = 99;

export function leftOf(amount: number, paid: number): number {
  const left = amount - paid;
  return left <= 0 || (paid > 0 && left <= UNDER_A_RUPEE) ? 0 : left;
}

export function policyTotal(p: PolicyIn, rec: CommissionRecord | undefined): { total: number } | { issue: Issue } {
  if (rec?.frozen_total_paise != null) return { total: rec.frozen_total_paise };
  if (rec?.basis === "amount" && rec.amount_paise != null) return { total: rec.amount_paise };
  if (rec?.basis === "percent" && rec.bp != null) {
    return p.premium_paise == null ? { issue: "needs_premium" } : { total: partOf(p.premium_paise, rec.bp) };
  }
  return { issue: "not_added" };
}

/** One policy's commission: total, parts, my share, money lines. */
export function policyCommission(
  p: PolicyIn, b: Pick<Book, "today" | "settings">,
  rec: CommissionRecord | undefined, shares: Share[], payments: Payment[], partners: Map<string, Partner>,
): PolicyCommission {
  const start = p.start ?? rec?.earned_on ?? null;
  const expected = start ? addDays(start, b.settings.expected_days) : null;
  const holderId = rec?.holder_partner_id ?? null;
  const base: PolicyCommission = {
    policy: p, record: rec ?? null, issue: null, total: 0, start, expected, parts: [], partsTotal: 0, myShare: 0,
    way: shares.length === 0 ? "only_me" : holderId ? "they_sold" : "i_give",
    lines: [], toGet: 0, owe: 0,
    moneyRecorded: payments.length > 0 || !!rec?.written_off_at || shares.some((s) => !!s.written_off_at),
  };
  const t = policyTotal(p, rec);
  if ("issue" in t) return { ...base, issue: t.issue };

  const total = t.total;
  const parts = shares.map((s) => ({
    share: s,
    partner: partners.get(s.partner_id) ?? null,
    amount: s.part_kind === "percent" ? partOf(total, s.bp ?? 0) : s.amount_paise ?? 0,
  }));
  const partsTotal = parts.reduce((a, x) => a + x.amount, 0);
  if (partsTotal > total) return { ...base, issue: "needs_look", total, parts, partsTotal };

  const lines: Line[] = [];
  const add = (key: string, direction: "in" | "out", from: Line["from"], amount: number, writtenOff: boolean, brokerPaid: boolean) => {
    const mine = payments.filter((x) => (x.share_id ?? "source") === key);
    const paid = mine.reduce((a, x) => a + x.amount_paise, 0);
    if (amount <= 0 && paid <= 0) return;
    const open = leftOf(amount, paid);
    const status: LineStatus = open === 0 ? (direction === "in" ? "received" : "paid")
      : writtenOff ? "written_off"
      : direction === "out" ? (brokerPaid ? "pay_now" : "waiting")
      : expected && expected < b.today ? "late" : paid > 0 ? "part" : "waiting";
    lines.push({
      key, client_id: p.id, direction, from, amount, paid, left: writtenOff ? 0 : open, status,
      daysLate: status === "late" ? daysBetween(expected as string, b.today) : 0,
      lastPaidOn: mine.reduce<string | null>((a, x) => (!a || x.paid_on > a ? x.paid_on : a), null),
    });
  };

  // When a partner sold it, the broker pays them and they pass on everything but their own part.
  const holder = holderId ? parts.find((x) => x.share.partner_id === holderId) : undefined;
  if (holder) {
    add("source", "in", { kind: "partner", partner_id: holder.share.partner_id }, total - holder.amount, !!rec?.written_off_at, false);
  } else {
    const kind = p.sold_via === "direct" ? "insurer" : p.sold_via === "other" ? "other_broker" : "broker";
    add("source", "in", { kind, partner_id: null }, total, !!rec?.written_off_at, false);
  }
  const brokerPaid = lines.every((l) => l.left === 0);
  for (const x of parts) {
    if (x === holder) continue;
    add(x.share.id, "out", { kind: "partner", partner_id: x.share.partner_id }, x.amount, !!x.share.written_off_at, brokerPaid);
  }
  const sum = (d: "in" | "out") => lines.reduce((a, l) => (l.direction === d ? a + l.left : a), 0);
  return { ...base, total, parts, partsTotal, myShare: total - partsTotal, lines, toGet: sum("in"), owe: sum("out") };
}

/** Saved before the redesign in a way the card cannot show: it must not be saved over. */
export function cardCannotShow(rec: CommissionRecord | null | undefined, shares: Share[]): boolean {
  return shares.length > 1 || shares.some((s) => s.part_kind !== "percent" || !!s.written_off_at) || !!rec?.written_off_at
    || (!!rec?.holder_partner_id && !shares.some((s) => s.partner_id === rec.holder_partner_id));
}

export function allCommissions(b: Book): PolicyCommission[] {
  const group = <T extends { client_id: string }>(list: T[]) => {
    const m = new Map<string, T[]>();
    for (const x of list) { const had = m.get(x.client_id); if (had) had.push(x); else m.set(x.client_id, [x]); }
    return m;
  };
  const rec = new Map(b.records.map((r) => [r.client_id, r]));
  const shares = group(b.shares), pays = group(b.payments);
  const partners = new Map(b.partners.map((p) => [p.id, p]));
  return b.policies.map((p) => policyCommission(p, b, rec.get(p.id), shares.get(p.id) ?? [], pays.get(p.id) ?? [], partners));
}

/**
 * Whole rupees for one policy, so the two parts shown always add up to the commission shown. The part
 * that is really paid over is the rounded one, so it reads the same as its payment: the partner's when
 * I pay them, mine when the partner sold it and pays me.
 */
export function wholeRupees(total: number, partnerPart: number, theySold = false): { total: number; partner: number; mine: number } {
  const t = Math.round(total / 100);
  const mine = theySold ? Math.round((total - partnerPart) / 100) : t - Math.round(partnerPart / 100);
  return { total: t, partner: t - mine, mine };
}

/* ── The list: filters, order, totals ───────────────────────────────────── */

export type PeriodKey = "this_fy" | "this_month" | "last_month" | "last_fy" | "all" | "custom";
/** "custom" is any From and To the advisor picks, so its dates come from the page, not from periodRange. */
export const PERIODS: PeriodKey[] = ["this_fy", "this_month", "last_month", "last_fy", "all", "custom"];
export interface DateRange { from: string | null; to: string | null }

export function periodRange(key: PeriodKey, today: string): DateRange {
  const [y, m] = today.split("-").map(Number);
  const month = (yy: number, mm: number): DateRange => ({
    from: new Date(Date.UTC(yy, mm - 1, 1)).toISOString().slice(0, 10),
    to: new Date(Date.UTC(yy, mm, 0)).toISOString().slice(0, 10),
  });
  const year = Number(financialYearStart(today).slice(0, 4));
  if (key === "this_month") return month(y, m);
  if (key === "last_month") return month(y, m - 1);
  if (key === "this_fy") return { from: `${year}-04-01`, to: `${year + 1}-03-31` };
  if (key === "last_fy") return { from: `${year - 1}-04-01`, to: `${year}-03-31` };
  return { from: null, to: null };
}

/** Who the policy came through: a broker id, "direct", "other" or "not_set". */
export function brokerKey(p: Pick<PolicyIn, "sold_via" | "broker_id">): string {
  return p.sold_via === "broker" && p.broker_id ? p.broker_id : p.sold_via === "direct" || p.sold_via === "other" ? p.sold_via : "not_set";
}

export type MoneyFilter = "to_get" | "received" | "owe" | "none";
export const MONEY_FILTERS: MoneyFilter[] = ["to_get", "received", "owe", "none"];

export interface Filters {
  /** A brokerKey, or null for all. */
  broker: string | null;
  /** A partner id, "only_me", or null for all. */
  partner: string | null;
  /** Not received, received, I owe a partner, no commission yet, or null for all. */
  money: MoneyFilter | null;
}
export const NO_FILTERS: Filters = { broker: null, partner: null, money: null };

/** Filters pick WHOLE policies, so the totals above the list always match the list. */
export function matches(pc: PolicyCommission, f: Filters): boolean {
  if (f.broker && brokerKey(pc.policy) !== f.broker) return false;
  if (f.partner === "only_me") { if (pc.issue || pc.parts.length) return false; }
  else if (f.partner && !pc.parts.some((x) => x.share.partner_id === f.partner)) return false;
  if (f.money === "to_get") return pc.toGet > 0;
  if (f.money === "received") return pc.lines.some((l) => l.direction === "in" && l.status === "received");
  if (f.money === "owe") return pc.owe > 0;
  if (f.money === "none") return pc.issue !== null;
  return true;
}

const inRange = (d: string | null, r: DateRange) =>
  !r.from && !r.to ? true : !!d && (!r.from || d >= r.from) && (!r.to || d <= r.to);

/** The policies shown, newest start first; a policy with no start date only when no dates are asked for. */
export function pickPolicies(all: PolicyCommission[], f: Filters, range: DateRange): PolicyCommission[] {
  return all.filter((pc) => matches(pc, f) && inRange(pc.start, range)).sort((a, b) =>
    (b.start ?? "").localeCompare(a.start ?? "") || a.policy.label.localeCompare(b.policy.label) || a.policy.id.localeCompare(b.policy.id));
}

export interface Totals {
  policies: number;
  withCommission: number;
  noCommission: number;
  noBroker: number;
  myShare: number;
  toGet: number;
  toGetPolicies: number;
  /** The part of toGet that a partner holds, so nobody chases the broker for it. */
  toGetFromPartners: number;
  owe: number;
  owePolicies: number;
}

/** Exact sums in paise over the policies given. */
export function totals(list: PolicyCommission[]): Totals {
  const t: Totals = {
    policies: list.length, withCommission: 0, noCommission: 0, noBroker: 0, myShare: 0,
    toGet: 0, toGetPolicies: 0, toGetFromPartners: 0, owe: 0, owePolicies: 0,
  };
  for (const pc of list) {
    if (brokerKey(pc.policy) === "not_set") t.noBroker++;
    if (pc.issue) { t.noCommission++; continue; }
    t.withCommission++;
    t.myShare += pc.myShare;
    if (pc.toGet > 0) {
      t.toGet += pc.toGet; t.toGetPolicies++;
      if (pc.way === "they_sold") t.toGetFromPartners += pc.toGet;
    }
    if (pc.owe > 0) { t.owe += pc.owe; t.owePolicies++; }
  }
  return t;
}

/**
 * Money the period hides: still open on policies that started before it, and policies with no start date.
 * `later` (a custom period) counts policies that started after it too.
 */
export function outsidePeriod(all: PolicyCommission[], f: Filters, range: DateRange, later = false): { toGet: number; owe: number; noStart: number } {
  const out = { toGet: 0, owe: 0, noStart: 0 };
  if (!range.from && !(later && range.to)) return out;
  for (const pc of all) {
    if (!matches(pc, f)) continue;
    if (!pc.start) out.noStart++;
    else if ((range.from && pc.start < range.from) || (later && range.to && pc.start > range.to)) { out.toGet += pc.toGet; out.owe += pc.owe; }
  }
  return out;
}

/* ── Brokers and partners, all years ────────────────────────────────────── */

export interface BrokerRow { key: string; policies: number; toGet: number }

/** Per brokerKey. "Still to get" leaves out money a partner holds: the broker already paid it. */
export function brokerRows(all: PolicyCommission[]): Map<string, BrokerRow> {
  const rows = new Map<string, BrokerRow>();
  for (const pc of all) {
    const key = brokerKey(pc.policy);
    const r = rows.get(key) ?? { key, policies: 0, toGet: 0 };
    r.policies++;
    if (pc.way !== "they_sold") r.toGet += pc.toGet;
    rows.set(key, r);
  }
  return rows;
}

export interface PartnerRow {
  partner: Partner;
  policies: number;
  /** I give them. `ready` = the part of `owe` whose broker money has come in. */
  give: { policies: number; agreed: number; paid: number; owe: number; ready: number };
  /** They sold it and give me my share. */
  get: { policies: number; agreed: number; came: number; toGet: number };
}

export function partnerRows(all: PolicyCommission[], partners: Partner[]): PartnerRow[] {
  const rows = new Map<string, PartnerRow>(partners.map((p) => [p.id, {
    partner: p, policies: 0,
    give: { policies: 0, agreed: 0, paid: 0, owe: 0, ready: 0 },
    get: { policies: 0, agreed: 0, came: 0, toGet: 0 },
  }]));
  for (const pc of all) {
    if (pc.issue) continue;
    for (const x of pc.parts) {
      const r = rows.get(x.share.partner_id);
      if (!r) continue;
      r.policies++;
      if (pc.record?.holder_partner_id === x.share.partner_id) {
        const l = pc.lines.find((y) => y.key === "source");
        r.get.policies++; r.get.agreed += pc.total - x.amount; r.get.came += l?.paid ?? 0; r.get.toGet += l?.left ?? 0;
      } else {
        const l = pc.lines.find((y) => y.key === x.share.id);
        r.give.policies++; r.give.agreed += x.amount; r.give.paid += l?.paid ?? 0; r.give.owe += l?.left ?? 0;
        if (l?.status === "pay_now") r.give.ready += l.left;
      }
    }
  }
  return Array.from(rows.values());
}

/* ── Checks for writes (the server runs these on the locked rows) ───────── */

/** `confirm` = the advisor may go ahead after saying yes (allow_over). */
export type Refusal = { error: string; message: string; confirm?: boolean };

/** A new entry may not drop or flip a line that has money on it, nor cut it below the money without a yes. */
export function checkEdit(before: PolicyCommission, after: PolicyCommission, allowOver = false): Refusal | null {
  if (after.issue === "needs_look") {
    return { error: "PARTS_TOO_BIG", message: "The partner's share is more than the commission." };
  }
  const paidBefore = before.lines.filter((l) => l.paid > 0);
  if (paidBefore.length && (before.record?.holder_partner_id ?? null) !== (after.record?.holder_partner_id ?? null)) {
    return { error: "HOLDER_HAS_MONEY", message: "Money is already recorded on this policy. Remove it first, then change who sold it." };
  }
  for (const l of paidBefore) {
    const now = after.lines.find((x) => x.key === l.key);
    if (!now || now.direction !== l.direction || now.from.partner_id !== l.from.partner_id) {
      return { error: "LINE_HAS_MONEY", message: "You have already paid this partner. Remove that payment first, then change the partner." };
    }
    if (!allowOver && l.paid - now.amount > UNDER_A_RUPEE && now.amount < l.amount) {
      return {
        error: "BELOW_PAID", confirm: true,
        message: l.direction === "in" ? "This is less than the money you already received." : "This is less than what you already paid the partner.",
      };
    }
  }
  return null;
}

/** A payment must fit what is still open on its line, unless the advisor said yes to more. */
export function checkPayment(pc: PolicyCommission, key: string, amount: unknown, allowOver = false): Refusal | null {
  if (typeof amount !== "number" || !Number.isInteger(amount) || amount <= 0 || amount >= 1e13) {
    return { error: "BAD_AMOUNT", message: "Type an amount above zero." };
  }
  if (pc.issue) return { error: "NO_COMMISSION", message: "Add the commission on this policy first." };
  const l = pc.lines.find((x) => x.key === key);
  if (!l) return { error: "NO_LINE", message: "There is no money to record on this part." };
  if (l.status === "written_off") return { error: "WRITTEN_OFF", message: "This part was written off. Undo that first." };
  if (!allowOver && l.paid + amount - l.amount > UNDER_A_RUPEE) {
    return { error: "ABOVE_BALANCE", confirm: true, message: "This is more than the agreed amount." };
  }
  return null;
}
