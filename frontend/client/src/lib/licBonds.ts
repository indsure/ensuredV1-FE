// LIC policy details typed by the agent or imported from Excel (migrations 047 + 052).
// Server: backend/server/licBondRoutes.ts. Plan: docs/plans/2026-12-17-lic-hand-entry-excel.md
// (sections 12 and 13 win). Reading bond photos is not part of this release.

import { apiFetch, apiJson } from "@/lib/api";
import { isPlaygroundMode } from "@/lib/playground/mode";
import type { LicMode } from "@/lib/lic";
import type { BenefitField, LicFacts } from "@shared/licBenefits";

export type BondStatus = "reading" | "draft" | "failed" | "saved";
export type BondSource = "photo" | "typed" | "excel";

export const BOND_FIELDS = [
  "policyNo", "holderName", "planNo", "sumAssured", "premium", "mode", "commencement",
  "term", "payingTerm", "maturity", "dob", "nomineeName", "nomineeRelation",
] as const;
export type BondField = (typeof BOND_FIELDS)[number];

/** Codes from shared/licChecks.ts checkBond, plus the import-only one. */
export type BondCheck =
  | "not_9_digits" | "unknown_plan" | "odd_sum" | "bad_mode" | "dob_after_start"
  | "maturity_before_start" | "maturity_term_mismatch" | "paying_term_too_long" | "round_number";

export interface BondMark {
  /** agent = typed or changed by the agent; excel = from the agent's file; sheet = from their LIC sheet. */
  from?: "photo" | "photo-crop-only" | "suggested" | "agent" | "excel" | "sheet";
}

export interface LicBond extends LicFacts {
  id: string;
  status: BondStatus;
  source: BondSource;
  policyNo: string | null;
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
  marks: Partial<Record<BondField | BenefitField, BondMark>>;
  createdAt: string;
  confirmedAt: string | null;
  /** What the agent's own LIC sheets say about this policy number (null when not on any). */
  sheet?: { holderName: string; planNo: number; mode?: LicMode; premium: number; commencement?: string } | null;
  alreadySaved?: { confirmedAt: string } | null;
  /** The server can save what the policy pays (migration 054). Until then those questions are hidden. */
  benefitsReady?: boolean;
}

export interface BondDraftRef {
  id: string;
  status: BondStatus;
  source: BondSource;
  policyNo: string | null;
  holderName: string | null;
  createdAt: string;
}

/**
 * A failed call, with the server's code when it sent one. Pages turn known codes into words with
 * `lic_add.err_<code>` (English and Hindi) and fall back to the server's own message.
 */
export class LicAddError extends Error {
  constructor(
    public code: string, message: string, public status: number,
    public fields?: string[], public body?: Record<string, unknown>,
  ) { super(message); }
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await apiFetch(path, init);
  if (res.ok) return (await res.json()) as T;
  const j = await res.json().catch(() => ({} as any));
  throw new LicAddError(String(j?.error ?? (res.status === 413 ? "TOO_BIG" : "FAILED")), String(j?.message ?? ""), res.status, j?.fields, j);
}
const json = (method: string, body: unknown): RequestInit => ({
  method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
});

/** The demo shows the screens but saves nothing. */
export class LicDemoError extends LicAddError {
  constructor() { super("DEMO", "", 0); }
}
function noDemo() {
  if (isPlaygroundMode()) throw new LicDemoError();
}

export async function startTypedBond(policyNo?: string | null): Promise<LicBond> {
  noDemo();
  return (await call<{ bond: LicBond }>("/api/lic/bonds", json("POST", { policyNo: policyNo ?? null }))).bond;
}

export async function fetchBondDrafts(): Promise<BondDraftRef[]> {
  if (isPlaygroundMode()) return [];
  return (await apiJson<{ drafts: BondDraftRef[] }>(apiFetch("/api/lic/bonds/drafts"))).drafts ?? [];
}

export async function fetchBond(id: string): Promise<LicBond> {
  return (await call<{ bond: LicBond }>(`/api/lic/bonds/${encodeURIComponent(id)}`)).bond;
}

export async function patchBond(id: string, values: Partial<Record<BondField | BenefitField, string | number | null>>): Promise<LicBond> {
  return (await call<{ bond: LicBond }>(`/api/lic/bonds/${encodeURIComponent(id)}`, json("PATCH", { values }))).bond;
}

export class AlreadySavedError extends Error {
  constructor(public confirmedAt: string) { super("already-saved"); }
}

export async function saveBond(id: string, replace = false): Promise<LicBond> {
  try {
    return (await call<{ bond: LicBond }>(`/api/lic/bonds/${encodeURIComponent(id)}/save`, json("POST", { replace }))).bond;
  } catch (e) {
    if (e instanceof LicAddError && e.status === 409) throw new AlreadySavedError(String(e.body?.confirmedAt ?? ""));
    throw e;
  }
}

export async function removeBond(id: string): Promise<{ linksRemoved: number }> {
  return call<{ ok: true; linksRemoved: number }>(`/api/lic/bonds/${encodeURIComponent(id)}`, { method: "DELETE" });
}

/* ── Import from Excel ────────────────────────────────────────────────── */

export type ImportRowStatus = "ready" | "saved_already" | "repeated" | "problem";

export interface ImportRowResult {
  row: number;
  policyNo: string | null;
  holderName: string | null;
  status: ImportRowStatus;
  problem?: "bad_value" | "no_policy_no" | "no_name";
  field?: string;
  firstRow?: number;
  checks: BondCheck[];
  onSheet: boolean;
}

export interface ImportCounts {
  ready: number;
  toCheck: number;
  savedAlready: number;
  repeated: number;
  problem: number;
  onSheet: number;
}

export interface ImportAnswer {
  added?: number;
  repeat?: boolean;
  rows?: ImportRowResult[];
  counts?: ImportCounts;
}

export async function sendImport(args: {
  importId: string; filename: string; dryRun: boolean;
  rows: { row: number; values: Record<string, string | number> }[];
}): Promise<ImportAnswer> {
  noDemo();
  const body = JSON.stringify(args);
  // The server takes up to 2 MB; say so in plain words rather than let it refuse.
  if (body.length > 1_900_000) throw new LicAddError("TOO_BIG", "", 413);
  return call<ImportAnswer>("/api/lic/bonds/import", { method: "POST", headers: { "Content-Type": "application/json" }, body });
}

export interface LicImport {
  id: string;
  filename: string;
  rowCount: number;
  createdAt: string;
  /** What "Remove" would delete now: policies still exactly as the file added them. */
  removable: number;
  /** Policies from this file the agent changed since: kept on Remove. */
  edited: number;
  /** Customer links on removable policies that are on no LIC sheet: removed with them. */
  linked: number;
}

export async function fetchImports(): Promise<LicImport[]> {
  if (isPlaygroundMode()) return [];
  return (await apiJson<{ imports: LicImport[] }>(apiFetch("/api/lic/bonds/imports"))).imports ?? [];
}

export async function removeImport(id: string): Promise<{ removed: number; kept: number; linksRemoved: number }> {
  noDemo();
  return call(`/api/lic/bonds/imports/${encodeURIComponent(id)}`, { method: "DELETE" });
}

/** A fresh id for one import, so a retry after a lost answer is recognised. */
export function newImportId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  const h = Array.from({ length: 32 }, () => Math.floor(Math.random() * 16).toString(16)).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/**
 * Words for a failed call, in the agent's language (the server's own messages are English only):
 * a known code becomes `lic_add.err_<code>`, anything else the page's own fallback.
 */
export function licErrorText(t: (key: string, vars?: Record<string, string | number>) => string, e: unknown, fallbackKey: string): string {
  if (e instanceof LicAddError) {
    const key = `lic_add.err_${e.code}`;
    const words = t(key);
    if (words !== key) return words;
  }
  return t(fallbackKey);
}
