// LIC Premium Due + Commission sheets: API calls and the small helpers the LIC page and the Home
// card share. Server: backend/server/licRoutes.ts. Plan: docs/plans/2026-11-28-lic-premium-due.md

import { apiFetch, apiJson, apiOk } from "@/lib/api";
import { isPlaygroundMode } from "@/lib/playground/mode";
import { assertCrmWritable } from "@/lib/entitlement";
import { getLicPlan } from "@shared/licPlans";

export type LicMode = "Y" | "H" | "Q" | "M" | "S";
export type LicStatus = "paid" | "part_paid" | "due" | "in_grace" | "past_grace";
export type LicSheetKind = "due" | "commission";

export interface LicRow {
  policyNo: string;
  holderName: string;
  doc: string;
  planNo: number;
  licTerm: number;
  mode: LicMode;
  fup: string;
  flag: string | null;
  instPrem: number;
  dueCount: number;
  totalPrem: number;
  estComm: number;
  status: LicStatus;
  paidAmount: number;
  stillDue: number;
  dueDate: string;
  graceEnds: string;
  monthsBehind: number;
  chosenTerm: number | null;
  /** The customer this policy is linked to (migration 045), or null. */
  customerId?: string | null;
  /** The month of the due list this policy was on before the newest one, or null. */
  previousPeriod?: string | null;
}

/** A policy on an older sheet only (not on the newest due list): no paid or unpaid status. */
export interface LicOlderPolicy {
  policyNo: string;
  holderName: string;
  planNo: number;
  mode: LicMode | null;
  instPrem: number;
  term: number | null;
  commenced: string;
  flag: string | null;
  lastSheet: { kind: LicSheetKind; period: string; batch: number | null };
  lastDue: { period: string; fup: string; dueCount: number; totalPrem: number } | null;
  lastPaid: { dueDate: string; adjDate: string; premium: number } | null;
  sheetCount: number;
  customerId?: string | null;
}

export interface LicCount { count: number; amount: number }

export interface LicTotals {
  due: LicCount;
  paid: LicCount;
  notPaid: LicCount;
  pastGrace: LicCount;
  inGrace: LicCount;
  notYetDue: LicCount;
}

export interface LicUpload {
  id: number;
  kind: LicSheetKind;
  period: string;
  batch: number | null;
  agentCode: string;
  rowCount: number;
  totals: Record<string, number | string | null>;
  createdAt: string;
}

export interface LicOverview {
  dueList: { id: number; period: string; agentCode: string; rowCount: number; createdAt: string } | null;
  latestCommission: LicUpload | null;
  uploads: LicUpload[];
  rows: LicRow[];
  totals: LicTotals | null;
  /** Policies on older sheets only, each once from its newest sheet. Missing on an older server. */
  older?: LicOlderPolicy[];
  today?: string;
}

/** An LIC policy's details as the agent saved them: typed by hand or imported from Excel (047 + 052). */
export interface LicSavedBond {
  id: string;
  policyNo: string;
  holderName: string | null;
  planNo: number | null;
  term: number | null;
  payingTerm: number | null;
  sumAssured: number | null;
  mode: LicMode | null;
  premium: number | null;
  commencement: string | null;
  maturity: string | null;
  dob: string | null;
  nomineeName: string | null;
  nomineeRelation: string | null;
  source: "photo" | "typed" | "excel";
  confirmedAt: string | null;
  customerId?: string | null;
}

/** A saved policy that is not on this month's due list (GET /api/lic/saved-policies). */
export interface LicSavedPolicy {
  policyNo: string;
  holderName: string;
  planNo: number | null;
  term: number | null;
  sumAssured: number | null;
  mode: LicMode | null;
  premium: number | null;
  maturity: string | null;
  /** "sheet": nothing saved, known from an older LIC sheet only. */
  source: LicSavedBond["source"] | "sheet";
  confirmedAt: string | null;
  customerId: string | null;
  /** On an older Premium Due list or a Commission sheet (not this month's due list). */
  onAnySheet: boolean;
}

export async function fetchSavedPolicies(): Promise<{ policies: LicSavedPolicy[]; today: string }> {
  const r = await apiJson<{ policies: LicSavedPolicy[]; today?: string }>(apiFetch("/api/lic/saved-policies"));
  return { policies: r.policies ?? [], today: r.today ?? todayLocalIso() };
}

/** Every saved policy's full details, for the Excel export only. */
export type LicSavedDetails = Omit<LicSavedBond, "id" | "customerId">;

export async function fetchSavedDetails(): Promise<LicSavedDetails[]> {
  return (await apiJson<{ details: LicSavedDetails[] }>(apiFetch("/api/lic/saved-details"))).details ?? [];
}

/**
 * A saved policy as Home and My Policies count it (critic finding 9): no due date and no status,
 * yearly premium from the saved premium and frequency, nothing once matured. One helper, so the
 * two pages always agree.
 */
export interface LicSavedItem extends LicSavedPolicy {
  /** The newest LIC sheet that carries it, when one does. */
  lastSheet?: LicOlderPolicy["lastSheet"] | null;
  yearly: number | null;
  matured: boolean;
  /** Sum assured while in force (null when not saved or matured). */
  cover: number | null;
}

export function licSavedItems(policies: LicSavedPolicy[], today: string, older: LicOlderPolicy[] = []): LicSavedItem[] {
  // One row per policy number (founder, 2026-12-22): a policy that is saved AND on an older sheet
  // is one policy. What the agent saved wins; the sheet fills what they left empty.
  const sheet = new Map(older.map((o) => [o.policyNo, o]));
  const rows: LicSavedPolicy[] = policies.map((p) => {
    const o = sheet.get(p.policyNo);
    return o ? { ...p, planNo: p.planNo ?? o.planNo, mode: p.mode ?? o.mode, premium: p.premium ?? o.instPrem } : p;
  });
  const have = new Set(policies.map((p) => p.policyNo));
  for (const o of older) {
    if (have.has(o.policyNo)) continue;
    rows.push({
      policyNo: o.policyNo, holderName: o.holderName, planNo: o.planNo, term: o.term, sumAssured: null, mode: o.mode,
      premium: o.instPrem, maturity: null, source: "sheet", confirmedAt: null, customerId: o.customerId ?? null, onAnySheet: true,
    });
  }
  return rows.map((p) => {
    const o = sheet.get(p.policyNo);
    const matured = licSavedMatured(p, today);
    // LIC's own marks: "last premium" and "matures after this premium" leave nothing more to pay.
    const paidUp = o?.flag === "LP" || o?.flag === "MT";
    return {
      ...p, matured, lastSheet: o?.lastSheet ?? null,
      yearly: paidUp && !matured ? 0 : licSavedYearlyPremium(p, today),
      cover: !matured && p.sumAssured ? p.sumAssured : null,
    };
  });
}

/** What a new sheet did to one policy: first time here, updated, or a newer list is already here. */
export interface LicUploadChange {
  policyNo: string;
  holderName: string;
  change: "new" | "updated" | "kept";
  from: string | null;
}

export interface LicUploadResult {
  changes?: LicUploadChange[];
  upload: LicUpload & { branchCode: string | null };
  totals?: LicTotals;
  dueList?: LicOverview["dueList"];
  thisSheet?: { paidOnList: LicCount; newPolicies: number; newPremium: number; paidBeforeList: number };
}

export async function fetchLicOverview(): Promise<LicOverview> {
  return apiJson<LicOverview>(apiFetch("/api/lic/overview"));
}

export interface LicPayment {
  policyNo: string;
  planNo: number;
  term: number;
  dueDate: string;
  riskDate: string;
  adjDate: string;
  premium: number;
  commission: number;
  holderName: string;
  cbo: string;
  period: string;
  batch: number | null;
}

export interface LicPolicyDetail {
  policy: LicRow | null;
  dueList: LicOverview["dueList"];
  payments: LicPayment[];
  customerId?: string | null;
  today: string;
  bond?: LicSavedBond | null;
  /** What its newest older sheet says, when it is not on the newest due list. */
  older?: LicOlderPolicy | null;
}

export async function fetchLicPolicy(policyNo: string): Promise<LicPolicyDetail> {
  return apiJson<LicPolicyDetail>(apiFetch(`/api/lic/policies/${encodeURIComponent(policyNo)}`));
}

/** The saved details the policy index sends with each policy (typed or imported). */
export interface LicSavedFacts {
  sumAssured: number | null;
  maturity: string | null;
  premium: number | null;
  mode: LicMode | null;
  source: LicSavedBond["source"];
}

/** One row per LIC policy number in the advisor's sheets or saved details, with its customer. */
export interface LicPolicyRef {
  policyNo: string;
  holderName: string;
  /** Null only for saved details with no plan number. */
  planNo: number | null;
  customerId: string | null;
  /** Its row on the newest Premium Due list (null when it is not on that list). */
  current?: LicRow | null;
  /** Details the agent typed or imported (null when none are saved). */
  saved?: LicSavedFacts | null;
  /** On none of the agent's LIC sheets: known only from the saved details. */
  savedOnly?: boolean;
}

export async function fetchLicPolicyIndex(): Promise<{ policies: LicPolicyRef[]; today: string }> {
  const r = await apiJson<{ policies: LicPolicyRef[]; today?: string }>(apiFetch("/api/lic/policy-index?saved=1"));
  return { policies: r.policies ?? [], today: r.today ?? todayLocalIso() };
}

/** Link an LIC policy to one of the advisor's customers, or clear it with null. */
export async function setLicPolicyCustomer(policyNo: string, customerId: string | null): Promise<void> {
  assertCrmWritable();
  await apiOk(apiFetch(`/api/lic/policies/${encodeURIComponent(policyNo)}/customer`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ customerId }),
  }));
}

export async function uploadLicSheet(kind: LicSheetKind, file: File): Promise<LicUploadResult> {
  if (isPlaygroundMode()) throw new Error("Uploading LIC sheets is not part of the demo.");
  const body = new FormData();
  body.append("kind", kind);
  body.append("file", file);
  return apiJson<LicUploadResult>(apiFetch("/api/lic/uploads", { method: "POST", body }));
}

export async function removeLicUpload(id: number): Promise<void> {
  await apiOk(apiFetch(`/api/lic/uploads/${id}`, { method: "DELETE" }));
}

/* ── list helpers (My Policies sorts and tabs) ───────────────────────── */

/** Today in India, YYYY-MM-DD, for when the server's own date is not at hand. */
export function todayLocalIso(): string {
  return new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
}

/** Days from today to the first unpaid instalment (negative when overdue); paid = far away. */
export function licDays(r: LicRow, today: string): number {
  if (r.status === "paid") return 99999;
  const ms = Date.parse(`${r.dueDate}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`);
  return Math.round(ms / 86_400_000);
}

/** Not paid and due within 30 days, overdue included: the "Expiring Soon" tab. */
export function licIsDueSoon(r: LicRow, today: string): boolean {
  return r.status !== "paid" && licDays(r, today) <= 30;
}

const PER_YEAR: Record<LicMode, number> = { Y: 1, H: 2, Q: 4, M: 12, S: 0 };
export function licYearlyPremium(r: LicRow): number | null {
  const n = PER_YEAR[r.mode];
  return n ? r.instPrem * n : null;
}

/** Matured by its saved maturity date: no longer in force, so no premium and no cover. */
export function licSavedMatured(s: { maturity: string | null }, today: string): boolean {
  return !!s.maturity && s.maturity.slice(0, 10) < today;
}

/**
 * Yearly premium from saved details, for a policy that is not on this month's due list: the
 * instalment times how often it is paid. Null for single premium, a matured policy, or when the
 * premium or frequency was not saved. Same rule on Home, My Policies and the customer page.
 */
export function licSavedYearlyPremium(
  s: { premium: number | null; mode: LicMode | null; maturity: string | null },
  today: string,
): number | null {
  if (s.premium == null || !s.mode || licSavedMatured(s, today)) return null;
  const n = PER_YEAR[s.mode];
  return n ? s.premium * n : null;
}

/* ── display helpers ─────────────────────────────────────────────────── */

const intl = (locale: string) => (locale === "hi" ? "hi-IN" : "en-IN");

export function inr(n: number, locale = "en"): string {
  return `₹${Math.round(n).toLocaleString(intl(locale))}`;
}

export function dayText(iso: string, locale = "en"): string {
  const d = new Date(`${iso.slice(0, 10)}T00:00:00Z`);
  return d.toLocaleDateString(intl(locale), { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

export function monthText(yyyyMm: string, locale = "en", long = false): string {
  const d = new Date(`${yyyyMm}-01T00:00:00Z`);
  return d.toLocaleDateString(intl(locale), { month: long ? "long" : "short", year: "numeric", timeZone: "UTC" });
}

/** LIC prints names in capitals; show them the way people write them. */
export function niceName(raw: string | null | undefined): string {
  return (raw ?? "")
    .toLowerCase()
    .replace(/\(la\)/g, " (LA)")
    .replace(/\(pr?\)/g, " (PR)")
    .replace(/\b([a-z])/g, (c) => c.toUpperCase())
    .replace(/\s+/g, " ")
    .trim();
}

/** Who to address in a reminder: the proposer (PR) pays for a child's (LA) policy. */
export function payerName(raw: string | null | undefined): string {
  if (!raw) return "";
  const m = raw.match(/\(LA\)\s*(.+?)\s*\(PR?\)?\s*$/i);
  return niceName(m ? m[1] : raw.replace(/\((LA|PR?)\)/gi, " "));
}

export function planLabel(planNo: number | null | undefined): string {
  if (planNo == null) return "LIC";
  const p = getLicPlan(planNo);
  return p ? `${p.name} (${planNo})` : `LIC plan ${planNo}`;
}

export function reminderText(row: LicRow, locale: string, advisor?: string | null): string {
  const name = payerName(row.holderName);
  const amt = inr(row.stillDue || row.totalPrem, locale);
  const plan = getLicPlan(row.planNo)?.name ?? `plan ${row.planNo}`;
  const date = dayText(row.dueDate, locale);
  const sign = advisor ? `\n${advisor}` : "";
  if (locale === "hi") {
    return `नमस्ते ${name} जी। आपकी LIC पॉलिसी ${row.policyNo} (${plan}) का ${amt} प्रीमियम ${date} को देय था। पॉलिसी चालू रखने के लिए कृपया जल्द भुगतान करें।${sign}`;
  }
  return `Namaste ${name} ji. Your LIC premium of ${amt} for policy ${row.policyNo} (${plan}) was due on ${date}. Please pay it soon so your policy stays active.${sign}`;
}

/** wa.me with no number: LIC sheets carry no phone numbers, so WhatsApp asks who to send it to. */
export function reminderHref(row: LicRow, locale: string, advisor?: string | null): string {
  return `https://wa.me/?text=${encodeURIComponent(reminderText(row, locale, advisor))}`;
}

/**
 * A customer's portfolio numbers with their linked LIC policies added in (founder, 2026-11-30).
 * Premium: from this month's due list row, else from saved details (premium x frequency).
 * Cover (D5, 2026-12-17): LIC's sheets carry no sum assured, so only a saved sum assured counts.
 * A policy past its saved maturity date counts as a policy but not as in force, premium or cover.
 * Shared by the customer page and the family report so the two can never disagree.
 */
export function mergeLicStats(
  s: import("@/lib/customers").PortfolioStats,
  linkedLic: LicPolicyRef[],
  licToday: string,
): import("@/lib/customers").PortfolioStats & { nextPremium: { date: string; policyId: string; lic?: boolean } | null } {
  if (linkedLic.length === 0) return s;
  const byType = { ...s.byType, lic: linkedLic.length };
  let totalPremium = s.totalPremium;
  let pricedCount = s.pricedCount;
  let inForceCount = s.inForceCount;
  let totalSumInsured = s.totalSumInsured;
  let totalBaseCover = s.totalBaseCover;
  let nextPremium: { date: string; policyId: string; lic?: boolean } | null = s.nextPremium;
  for (const p of linkedLic) {
    const row = p.current;
    const saved = p.saved ?? null;
    const matured = !row && !!saved && licSavedMatured(saved, licToday);
    if (!matured) inForceCount++;
    const yearly = row ? licYearlyPremium(row) : saved ? licSavedYearlyPremium(saved, licToday) : null;
    if (yearly != null) {
      totalPremium = (totalPremium ?? 0) + yearly;
      pricedCount++;
    }
    if (saved?.sumAssured != null && saved.sumAssured > 0 && !licSavedMatured(saved, licToday)) {
      totalSumInsured = (totalSumInsured ?? 0) + saved.sumAssured;
      totalBaseCover = (totalBaseCover ?? 0) + saved.sumAssured;
    }
    if (row && row.status !== "paid" && row.dueDate >= licToday && (!nextPremium || row.dueDate < nextPremium.date.slice(0, 10))) {
      nextPremium = { date: row.dueDate, policyId: p.policyNo, lic: true };
    }
  }
  return {
    ...s,
    policyCount: s.policyCount + linkedLic.length,
    byType,
    totalPremium,
    pricedCount,
    inForceCount,
    totalSumInsured,
    totalBaseCover,
    nextPremium,
  };
}

/** Linked LIC policies whose sum assured is not known (no saved details): cover leaves them out. */
export function licWithoutCover(linkedLic: LicPolicyRef[], licToday: string): number {
  return linkedLic.filter((p) => !(p.saved?.sumAssured != null && p.saved.sumAssured > 0) && !(p.saved && !p.current && licSavedMatured(p.saved, licToday))).length;
}
