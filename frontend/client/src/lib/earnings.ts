/**
 * Earnings (migration 051, services/commissionRoutes.ts): my rates, partners, commission on each
 * policy, money in and out. Entirely manual: every value was typed or picked by the advisor.
 *
 * The server hands the page the advisor's book once per visit. Every line, total and card is
 * worked out here, in the browser, with the same module the server checks each write with
 * (shared/commission.ts), so the page and the server can never disagree on a number.
 */
import { useEffect, useState } from "react";
import { apiFetch, apiJson } from "@/lib/api";
import { fetchFeatures, type BrokerList } from "@/lib/brokers";
import type {
  Book, Line, LineStatus, PolicyCommission, PolicyIn, RowKind, TypeGroup,
} from "@shared/commission";

export interface PartnerDetail {
  id: string;
  name: string;
  kind: "posp" | "agent";
  phone: string | null;
  email: string | null;
  code: string | null;
  note: string | null;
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
export type PolicyCommissionData = EarningsBook & { history: CommissionHistoryRow[] };

/** What every Earnings tab is given: the book, worked out once per load. */
export interface EarnCtx {
  book: EarningsBook;
  all: PolicyCommission[];
  brokerNames: Map<string, string>;
  partnerNames: Map<string, string>;
  brokerList: BrokerList | null;
  reloadBrokers: () => void;
  reload: () => Promise<void>;
}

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

export interface RatesBody {
  rates: { row_kind: RowKind; broker_id?: string | null; type_group: TypeGroup; pct: string }[];
  settings: {
    posp_pct: string | null;
    partner_pct: string | null;
    default_payer: "me" | "partner";
    expected_days: number;
    track_from: string | null;
  };
}
export const saveRates = (b: RatesBody) => send<{ ok: true; saved: number; track_from: string | null }>("/api/agent/earnings/rates", "PUT", b);

export interface PartnerBody { name: string; kind: "posp" | "agent"; phone?: string; email?: string; code?: string; note?: string }
export const addPartner = (b: PartnerBody) => send<{ ok: true; id: string }>("/api/agent/partners", "POST", b);
export const editPartner = (id: string, b: PartnerBody) => send(`/api/agent/partners/${enc(id)}`, "PATCH", b);
export const archivePartner = (id: string, archive: boolean) =>
  send(`/api/agent/partners/${enc(id)}/${archive ? "archive" : "restore"}`, "POST", {});
/** Only for a partner on no policy; the server refuses the rest (409 PARTNER_IN_USE). */
export const deletePartner = (id: string) => send(`/api/agent/partners/${enc(id)}`, "DELETE");

export interface ShareBody { partner_id: string; part_kind: "percent" | "amount"; pct?: string; amount_paise?: number }
export interface CommissionBody {
  basis: "rate" | "percent" | "amount";
  pct?: string;
  amount_paise?: number;
  holder_partner_id: string | null;
  earned_on: string | null;
  expected_on: string | null;
  note: string | null;
  shares: ShareBody[];
  version?: number;
}
export const saveCommission = (id: string, b: CommissionBody) => send<{ ok: true; version: number }>(`/api/agent/policies/${enc(id)}/commission`, "PUT", b);
export const removeCommission = (id: string) => send(`/api/agent/policies/${enc(id)}/commission`, "DELETE");

export const PAY_MODES = ["upi", "bank", "cheque", "cash", "other"] as const;
export type PayMode = (typeof PAY_MODES)[number];
export interface PaymentBody { line: string; amount_paise: number; paid_on: string; mode: PayMode; reference?: string; note?: string; idem: string }
export const addPayment = (id: string, b: PaymentBody) => send<{ ok: true; id: string }>(`/api/agent/policies/${enc(id)}/payments`, "POST", b);
export const removePayment = (paymentId: string) => send(`/api/agent/commission-payments/${enc(paymentId)}`, "DELETE");
export const writeOff = (id: string, line: string, undo: boolean) => send(`/api/agent/policies/${enc(id)}/write-off`, "POST", { line, undo });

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
const PAISE = new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** 48260000 -> "₹4,82,600"; paise shown only when there are some. */
export function rupees(paise: number): string {
  const neg = paise < 0;
  const a = Math.abs(paise);
  const text = a % 100 === 0 ? WHOLE.format(a / 100) : PAISE.format(a / 100);
  return `${neg ? "-" : ""}₹${text}`;
}

/** 1500 -> "15%", 1250 -> "12.5%". */
export const pctText = (bp: number) => `${Number((bp / 100).toFixed(2))}%`;
/** For a % box: 1250 -> "12.5". */
export const pctInput = (bp: number | null | undefined) => (bp == null ? "" : String(Number((bp / 100).toFixed(2))));

/** "1,234.50" or "₹ 1234" -> paise. Null when empty or not a sum of money. */
export function paiseFromInput(text: string): number | null {
  const t = text.replace(/[₹,\s]/g, "");
  if (!t) return null;
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return null;
  const [r, p = ""] = t.split(".");
  const n = Number(r) * 100 + Number((p + "00").slice(0, 2));
  return Number.isSafeInteger(n) ? n : null;
}
export const inputFromPaise = (paise: number) => (paise % 100 === 0 ? String(paise / 100) : (paise / 100).toFixed(2));

export function day(iso: string | null | undefined, locale: string): string {
  if (!iso) return "";
  const d = new Date(`${iso.slice(0, 10)}T00:00:00`);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString(locale, { day: "numeric", month: "short", year: "numeric" });
}

/* ── Names ── */

type T = (key: string, vars?: Record<string, string | number>) => string;

export function brokerLabel(p: PolicyIn, brokerNames: Map<string, string>, t: T): string {
  if (p.sold_via === "direct") return t("broker.direct");
  if (p.sold_via === "other") return p.broker_other_name || t("broker.other");
  if (p.sold_via === "broker") return (p.broker_id && brokerNames.get(p.broker_id)) || t("broker.a_broker");
  return t("broker.not_set");
}

/** Who the money on a line moves with. */
export function lineWho(l: Line, p: PolicyIn, partnerNames: Map<string, string>, brokerNames: Map<string, string>, t: T): string {
  if (l.from.kind === "partner") return (l.from.partner_id && partnerNames.get(l.from.partner_id)) || t("earn.a_partner");
  if (l.from.kind === "insurer") return t("earn.the_insurer");
  if (l.from.kind === "other_broker") return p.broker_other_name || t("broker.other");
  return (p.broker_id && brokerNames.get(p.broker_id)) || t("earn.the_broker");
}

export function statusText(l: Pick<Line, "status" | "daysLate">, t: T): string {
  if (l.status === "late") return t("earn.st_late", { n: l.daysLate });
  return t(`earn.st_${l.status}`);
}

export const STATUS_TONE: Record<LineStatus, string> = {
  received: "bg-emerald-50 text-emerald-800 border-emerald-200",
  paid: "bg-emerald-50 text-emerald-800 border-emerald-200",
  late: "bg-rose-50 text-rose-800 border-rose-200",
  part: "bg-amber-50 text-amber-900 border-amber-200",
  not_due: "bg-slate-50 text-slate-700 border-slate-200",
  before_tracking: "bg-slate-50 text-slate-600 border-slate-200",
  written_off: "bg-slate-100 text-slate-600 border-slate-300",
  not_payable: "bg-slate-100 text-slate-600 border-slate-300",
};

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
  typeName: (insuranceType: string | null) => string;
  t: T;
}

/** Download my earnings: every money line, every policy's commission, each partner's totals.
 *  Partners' phone numbers and emails are left out of the file. */
export async function exportEarnings({ all, partners, brokerNames, typeName, t }: ExportInput): Promise<void> {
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
      [t("earn.x_type")]: typeName(p.insurance_type),
      [t("earn.x_insurer")]: p.insurer ?? "",
      [t("earn.x_sold_through")]: brokerLabel(p, brokerNames, t),
    };
    policies.push({
      ...base,
      [t("earn.x_premium")]: p.premium_paise == null ? "" : r(p.premium_paise),
      [t("earn.x_commission")]: pc.issue ? "" : r(pc.total),
      [t("earn.x_my_share")]: pc.issue ? "" : r(pc.myShare),
      [t("earn.x_partners")]: pc.parts.map((x) => `${x.partner?.name ?? ""} ${rupees(x.amount)}`).join(", "),
      [t("earn.x_earned_on")]: pc.earnedOn ?? "",
      [t("earn.x_issue")]: pc.issue ? t(`earn.issue_${pc.issue}`) : "",
    });
    for (const l of pc.lines) {
      money.push({
        ...base,
        [t("earn.x_direction")]: t(l.direction === "in" ? "earn.x_in" : "earn.x_out"),
        [t("earn.x_with")]: lineWho(l, p, partnerNames, brokerNames, t),
        [t("earn.x_agreed")]: r(l.amount),
        [t("earn.x_settled")]: r(l.paid),
        [t("earn.x_left")]: r(Math.max(0, l.balance)),
        [t("earn.x_expected")]: l.expected ?? "",
        [t("earn.x_status")]: statusText(l, t),
      });
    }
  }
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(money), t("earn.x_sheet_money").slice(0, 31));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(policies), t("earn.x_sheet_policies").slice(0, 31));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(partners.map((p) => ({
    [t("earn.x_partner")]: p.name,
    [t("earn.x_kind")]: t(p.kind === "posp" ? "earn.posp" : "earn.partner_agent"),
    [t("earn.x_code")]: p.code ?? "",
    [t("earn.x_archived")]: p.archived ? t("earn.yes") : "",
  }))), t("earn.x_sheet_partners").slice(0, 31));
  const stamp = new Date().toISOString().slice(0, 10);
  XLSX.writeFile(wb, `indsure-earnings-${stamp}.xlsx`);
}
