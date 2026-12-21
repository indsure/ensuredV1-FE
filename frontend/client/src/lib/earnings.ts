/**
 * Earnings (migrations 051 and 053, services/commissionRoutes.ts): the commission on each policy, the
 * partners it is shared with, and the money in and out. Entirely manual: every value was typed or
 * picked by the advisor.
 *
 * The server hands the page the advisor's book once per visit. Every line and total is worked out
 * here, in the browser, with the same module the server checks each write with
 * (shared/commission.ts), so the page and the server can never disagree on a number.
 */
import { useEffect, useState } from "react";
import { apiFetch, apiJson } from "@/lib/api";
import { fetchFeatures, type BrokerList, type BrokerTag, type HistoryRow } from "@/lib/brokers";
import { tOr } from "@/i18n";
import { typeLabel } from "@/lib/insuranceTypes";
import type { CardSave } from "@shared/commissionCard";
import { wholeRupees, type Book, type Line, type PolicyCommission, type PolicyIn } from "@shared/commission";

export interface PartnerDetail {
  id: string;
  name: string;
  kind: "posp" | "agent";
  phone: string | null;
  email: string | null;
  code: string | null;
  note: string | null;
  /** Their usual part of the commission, filled in when they are picked on a policy. */
  usual_bp: number | null;
  archived: boolean;
}
export type EarningsBook = Book & { partnerDetails: PartnerDetail[] };

export interface CommissionHistoryRow {
  id: string;
  area: "commission" | "line" | "payment" | string;
  action: string;
  old: any;
  new: any;
  by: string;
  at: string;
}
export type PolicyCommissionData = EarningsBook & {
  broker: BrokerTag;
  /** The % typed last for this kind of insurance, by broker id or "direct". */
  last_typed: Record<string, number>;
  /** Only on a renewal: what last year's policy had. */
  last_year: {
    broker: Pick<BrokerTag, "sold_via" | "broker_id" | "broker_other_name">;
    bp: number | null;
    share: { partner_id: string; bp: number; way: "i_give" | "they_sold" } | null;
  } | null;
  history: CommissionHistoryRow[];
  broker_history: HistoryRow[];
};

/** What every Earnings screen is given: the book, worked out once per load. */
export interface EarnCtx {
  book: EarningsBook;
  all: PolicyCommission[];
  brokerNames: Map<string, string>;
  partnerNames: Map<string, string>;
  brokerList: BrokerList | null;
  reloadBrokers: () => void;
  reload: () => Promise<void>;
}

/** What a refused save carries: the server's code, and whether a yes would let it through. */
export type Refused = Error & { code?: string; confirm?: boolean };

const send = <T = any>(path: string, method: string, body?: unknown) =>
  apiJson<T>(apiFetch(path, {
    method,
    headers: { "Content-Type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  }));
const enc = encodeURIComponent;

/* ── Is it on for me? ── */

/** null while asking, so a page can tell "loading" from "not switched on". */
export function useEarningsFeature(): boolean | null {
  const [on, setOn] = useState<boolean | null>(null);
  useEffect(() => {
    let live = true;
    void fetchFeatures().then((f) => { if (live) setOn(f.earnings); });
    return () => { live = false; };
  }, []);
  return on;
}

/* ── Reading and saving ── */

export const fetchEarnings = () => send<EarningsBook>("/api/agent/earnings/data", "GET");
export const fetchPolicyCommission = (id: string) => send<PolicyCommissionData>(`/api/agent/policies/${enc(id)}/commission`, "GET");

export const saveDays = (days: number) => send<{ ok: true; days: number }>("/api/agent/earnings/days", "PUT", { days });

export interface PartnerBody { name: string; kind: "posp" | "agent"; phone?: string; email?: string; code?: string; note?: string; usual_pct?: string }
export const addPartner = (b: PartnerBody) => send<{ ok: true; id: string }>("/api/agent/partners", "POST", b);
export const editPartner = (id: string, b: PartnerBody) => send(`/api/agent/partners/${enc(id)}`, "PATCH", b);
export const archivePartner = (id: string, archive: boolean) =>
  send(`/api/agent/partners/${enc(id)}/${archive ? "archive" : "restore"}`, "POST", {});
/** Only for a partner on no policy; the server refuses the rest (409 PARTNER_IN_USE). */
export const deletePartner = (id: string) => send(`/api/agent/partners/${enc(id)}`, "DELETE");

export const PAY_MODES = ["bank", "upi", "cheque", "cash", "other"] as const;
export type PayMode = (typeof PAY_MODES)[number];

/** One Save on the policy's card (shared/commissionCard.ts). A part left out stays as it is on the
 *  server. The same save_key again, a retry after a lost reply, is answered as saved, never saved twice. */
export type CardBody = CardSave & { save_key: string; allow_over?: boolean };
export const saveCard = (id: string, b: CardBody) =>
  send<{ ok: true; version: number; repeated?: boolean }>(`/api/agent/policies/${enc(id)}/commission-card`, "POST", b);
export const removeCommission = (id: string) => send(`/api/agent/policies/${enc(id)}/commission`, "DELETE");

export interface PaymentBody { line: string; amount_paise: number; paid_on: string; mode: PayMode; idem: string; allow_over?: boolean }
export const addPayment = (id: string, b: PaymentBody) => send<{ ok: true; id: string }>(`/api/agent/policies/${enc(id)}/payments`, "POST", b);
export const editPayment = (paymentId: string, b: { amount_paise: number; paid_on: string; mode: PayMode; allow_over?: boolean }) =>
  send(`/api/agent/commission-payments/${enc(paymentId)}`, "PATCH", b);
export const removePayment = (paymentId: string) => send(`/api/agent/commission-payments/${enc(paymentId)}`, "DELETE");
export const undoWriteOff = (id: string, line: string) => send(`/api/agent/policies/${enc(id)}/write-off`, "POST", { line, undo: true });

export interface BulkBody { items: { client_id: string; line: string }[]; paid_on: string; mode: PayMode; reference?: string; bulk_id: string }
export const receiveBulk = (b: BulkBody) =>
  send<{ ok: true; bulk_id: string; recorded: number; skipped: number; total_paise: number }>("/api/agent/earnings/receive-bulk", "POST", b);
export const undoReceiveBulk = (bulkId: string) => send<{ ok: true; removed: number }>(`/api/agent/earnings/receive-bulk/${enc(bulkId)}/undo`, "POST", {});

/** A fresh id for a tap, so a double tap or a retry saves once. */
export function newKey(): string {
  try { return crypto.randomUUID(); } catch { /* older browser */ }
  const h = () => Math.floor(Math.random() * 0x10000).toString(16).padStart(4, "0");
  return `${h()}${h()}-${h()}-4${h().slice(1)}-8${h().slice(1)}-${h()}${h()}${h()}`;
}

/* ── Showing money, %s and dates ── */

const WHOLE = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 });

/** Whole rupees, as every screen shows money: 48260050 paise -> "₹4,82,601". */
export const rupees = (paise: number) => rs(Math.round(paise / 100));
/** The same for a number already in rupees (wholeRupees). */
export const rs = (n: number) => `${n < 0 ? "-" : ""}₹${WHOLE.format(Math.abs(n))}`;

/** "2 Dec 2026". */
export function day(iso: string | null | undefined, locale: string): string {
  if (!iso) return "";
  const d = new Date(`${iso.slice(0, 10)}T00:00:00`);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString(locale, { day: "numeric", month: "short", year: "numeric" });
}
/** A space that never breaks, so "10 Dec" stays on one line. */
const NBSP = "\u00A0";
/** "10 Dec", with the year only when it is not this year. */
export function shortDay(iso: string | null | undefined, locale: string, today: string): string {
  if (!iso || iso.slice(0, 4) !== today.slice(0, 4)) return day(iso, locale);
  const d = new Date(`${iso.slice(0, 10)}T00:00:00`);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString(locale, { day: "numeric", month: "short" }).replaceAll(" ", NBSP);
}

/** The policy page, at its Commission card (it sits below the whole report). */
export const cardHref = (policyId: string) => `/agent/policies/${enc(policyId)}#commission`;

/* ── Names ── */

type T = (key: string, vars?: Record<string, string | number>) => string;

/** "1 policy" / "3 policies". */
export const nPolicies = (n: number, t: T) => t(n === 1 ? "earn.one_policy" : "earn.n_policies", { n });
export const kindName = (kind: "posp" | "agent", t: T) => t(kind === "posp" ? "earn.posp" : "earn.partner_agent");
export const typeName = (type: string | null | undefined, t: T) => tOr(t, `common.type_${type || "health"}`, typeLabel(type));

/** "Pooja" from "Pooja Nair"; the whole name when the first word is a title or an initial. */
export function firstName(name: string): string {
  const w = name.trim().split(/\s+/)[0] ?? "";
  return w.length > 2 && !w.endsWith(".") ? w : name.trim();
}

export function brokerLabel(p: PolicyIn, brokerNames: Map<string, string>, t: T): string {
  if (p.sold_via === "direct") return t("broker.direct");
  if (p.sold_via === "other") return p.broker_other_name || t("broker.other");
  if (p.sold_via === "broker") return (p.broker_id && brokerNames.get(p.broker_id)) || t("broker.a_broker");
  return t("earn.no_broker");
}

/** Who the money on a line moves with. */
export function lineWho(l: Line, p: PolicyIn, partnerNames: Map<string, string>, brokerNames: Map<string, string>, t: T): string {
  if (l.from.kind === "partner") return (l.from.partner_id && partnerNames.get(l.from.partner_id)) || t("earn.a_partner");
  if (l.from.kind === "insurer") return t("earn.the_insurer");
  if (l.from.kind === "other_broker") return p.broker_other_name || t("broker.other");
  return (p.broker_id && brokerNames.get(p.broker_id)) || t("earn.the_broker");
}

export type Tone = "ok" | "wait" | "late" | "now";
export const TONE: Record<Tone, string> = {
  ok: "border-[#A7F3D0] bg-[#ECFDF5] text-[#065F46]",
  wait: "border-[#CBD5E1] bg-[#F1F5F9] text-[#334155]",
  late: "border-[#FDBA74] bg-[#FFF1E6] text-[#9A3412]",
  now: "border-[#93C5FD] bg-[#E0EDFF] text-[#1E40AF]",
};

/** "broker", or "insurer" on a policy placed direct: who pays my commission. */
export const payerWord = (p: Pick<PolicyIn, "sold_via">, t: T) => t(p.sold_via === "direct" ? "earn.w_insurer" : "earn.w_broker");

/** One money line in words: "Not received, 40 days late", "Pay Pooja ₹1,535 now". `partner` = their name. */
export function lineText(l: Line, partner: string | null, o: { t: T; loc: string; today: string; from: string }): { text: string; tone: Tone } {
  const { t } = o;
  const who = partner ? firstName(partner) : t("earn.a_partner");
  const when = shortDay(l.lastPaidOn, o.loc, o.today);
  const some = { paid: rupees(l.paid), all: rupees(l.amount), who, n: l.daysLate };
  if (l.status === "written_off") return { text: t("earn.st_written_off"), tone: "wait" };
  if (l.direction === "in") {
    if (l.status === "received") return { text: when ? t(l.from.kind === "partner" ? "earn.st_partner_paid" : "earn.st_received", { when, who }) : t("earn.st_nothing"), tone: "ok" };
    if (l.status === "late") {
      const one = l.daysLate === 1;
      return { text: t(l.paid > 0 ? (one ? "earn.st_part_late_1" : "earn.st_part_late") : one ? "earn.st_late_1" : "earn.st_late", some), tone: "late" };
    }
    return { text: l.paid > 0 ? t("earn.st_part", some) : t("earn.st_waiting"), tone: "wait" };
  }
  if (l.status === "paid") return { text: t("earn.st_paid", { who, when }), tone: "ok" };
  if (l.status === "pay_now") return { text: t("earn.st_pay_now", { who, amt: rupees(l.left) }), tone: "now" };
  return { text: l.paid > 0 ? t("earn.st_out_part", some) : t("earn.st_out_waiting", { from: o.from }), tone: "wait" };
}

/** One policy as the list shows it. Whole rupees, and the two parts always add up to the commission. */
export function rowView(pc: PolicyCommission, ctx: Pick<EarnCtx, "book" | "brokerNames">, t: T, loc: string) {
  const p = pc.policy;
  const part = pc.parts[0];
  const money = wholeRupees(pc.total, pc.partsTotal, pc.way === "they_sold");
  const o = { t, loc, today: ctx.book.today, from: payerWord(p, t) };
  const partner = part?.partner?.name ?? (part ? t("earn.a_partner") : null);
  const inLine = pc.lines.find((l) => l.direction === "in");
  const pct = part ? Number(((pc.partsTotal / Math.max(1, pc.total)) * 100).toFixed(2)) : 0;
  const theirs = part && part.share.part_kind === "percent" && pc.parts.length === 1 ? (part.share.bp ?? 0) / 100 : pct;
  return {
    has: !pc.issue,
    money,
    typeText: typeName(p.insurance_type, t),
    premiumText: p.premium_paise != null ? t("earn.premium", { amt: rupees(p.premium_paise) }) : t("earn.no_premium"),
    startText: pc.start ? day(pc.start, loc) : t("earn.no_start"),
    brokerText: brokerLabel(p, ctx.brokerNames, t),
    ofPremium: p.premium_paise ? t("earn.of_premium", { pct: Number(((pc.total / p.premium_paise) * 100).toFixed(1)) }) : "",
    /** Names of everybody on it: one, except on an entry from before the redesign. */
    partner: pc.parts.length > 1 ? pc.parts.map((x) => x.partner?.name ?? t("earn.a_partner")).join(", ") : partner,
    kind: part?.partner ? kindName(part.partner.kind, t) : "",
    theirPct: theirs,
    myPct: Number((100 - theirs).toFixed(2)),
    theySold: pc.way === "they_sold",
    in: inLine ? lineText(inLine, partner, o) : pc.issue ? null : { text: t("earn.st_nothing"), tone: "wait" as Tone },
    out: pc.lines.filter((l) => l.direction === "out").map((l) => ({
      key: l.key, ...lineText(l, pc.parts.find((x) => x.share.id === l.key)?.partner?.name ?? null, o),
    })),
  };
}

/** Phone numbers as typed by the advisor, made dialable. */
export function telHref(phone: string): string {
  return `tel:${phone.replace(/[^\d+]/g, "")}`;
}
export function waHref(phone: string): string {
  const d = phone.replace(/\D/g, "");
  return `https://wa.me/${d.length === 10 ? `91${d}` : d}`;
}

/* ── Excel ── */

export interface ExportInput {
  all: PolicyCommission[];
  partners: PartnerDetail[];
  brokerNames: Map<string, string>;
  t: T;
}

/** Excel: every policy's commission, every money line, every partner, all years, in paise-exact rupees.
 *  Phone numbers and emails are left out of the file. */
export async function exportEarnings({ all, partners, brokerNames, t }: ExportInput): Promise<void> {
  const XLSX = await import("xlsx");
  const partnerNames = new Map(partners.map((p) => [p.id, p.name]));
  const r = (paise: number) => paise / 100;
  const money: Record<string, unknown>[] = [];
  const policies: Record<string, unknown>[] = [];
  for (const pc of all) {
    const p = pc.policy;
    const base = {
      [t("earn.x_policyholder")]: p.label,
      [t("earn.x_policy_no")]: p.policy_number ?? "",
      [t("earn.x_type")]: typeName(p.insurance_type, t),
      [t("earn.x_insurer")]: p.insurer ?? "",
      [t("earn.x_broker")]: brokerLabel(p, brokerNames, t),
      [t("earn.x_start")]: pc.start ?? "",
    };
    const none = pc.issue !== null;
    policies.push({
      ...base,
      [t("earn.x_premium")]: p.premium_paise == null ? "" : r(p.premium_paise),
      [t("earn.x_commission")]: none ? "" : r(pc.total),
      [t("earn.x_my_share")]: none ? "" : r(pc.myShare),
      [t("earn.x_partner")]: pc.parts.map((x) => x.partner?.name ?? "").join(", "),
      [t("earn.x_partner_share")]: none || !pc.parts.length ? "" : r(pc.partsTotal),
      [t("earn.x_who_sold")]: !pc.parts.length ? "" : t(pc.way === "they_sold" ? "earn.x_partner_sold" : "earn.x_i_sold"),
      [t("earn.x_to_get")]: none ? "" : r(pc.toGet),
      [t("earn.x_owe")]: none ? "" : r(pc.owe),
      [t("earn.x_note")]: pc.issue ? t(`earn.issue_${pc.issue}`) : "",
    });
    for (const l of pc.lines) {
      money.push({
        ...base,
        [t("earn.x_direction")]: t(l.direction === "in" ? "earn.x_in" : "earn.x_out"),
        [t("earn.x_with")]: lineWho(l, p, partnerNames, brokerNames, t),
        [t("earn.x_agreed")]: r(l.amount),
        [t("earn.x_settled")]: r(l.paid),
        [t("earn.x_left")]: r(l.left),
        [t("earn.x_last_paid")]: l.lastPaidOn ?? "",
        [t("earn.x_days_late")]: l.daysLate || "",
        [t("earn.x_status")]: t(`earn.x_st_${l.status}`),
      });
    }
  }
  const wb = XLSX.utils.book_new();
  const sheet = (rows: Record<string, unknown>[], name: string) =>
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), t(name).slice(0, 31));
  sheet(policies, "earn.x_sheet_policies");
  sheet(money, "earn.x_sheet_money");
  sheet(partners.map((p) => ({
    [t("earn.x_partner")]: p.name,
    [t("earn.x_kind")]: kindName(p.kind, t),
    [t("earn.x_usual")]: p.usual_bp == null ? "" : p.usual_bp / 100,
    [t("earn.x_code")]: p.code ?? "",
    [t("earn.x_archived")]: p.archived ? t("earn.yes") : "",
  })), "earn.x_sheet_partners");
  const stamp = new Date().toISOString().slice(0, 10);
  XLSX.writeFile(wb, `indsure-earnings-${stamp}.xlsx`);
}
