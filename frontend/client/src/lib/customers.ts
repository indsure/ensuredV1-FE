/**
 * Customer (person/portfolio) data layer for the agent portal.
 *
 * A customer is a person an agent manages; policies (`clients` rows) are
 * tagged to a customer via `clients.customer_id`. All reads/writes go
 * straight through supabase-js — the `customers` table carries the same
 * RLS policy as `clients` (auth.uid() = agent_id), so the database enforces
 * per-agent isolation.
 */

import { supabase } from "@/lib/supabase";
import { assertCrmWritable } from "@/lib/entitlement";
import { fetchAllRows } from "@/lib/fetchAllRows";
import { getNextPremiumDate } from "@/lib/insuranceTypes";
import { inForce, toMoney, type BusinessRow } from "@/lib/business";
import { deriveCoverView } from "@shared/policy";
import type { ForensicAuditReport } from "@shared/policy";
import { nameTokens, phoneKey, sameName } from "@shared/personNames";

export type Customer = {
  id: string;
  agent_id: string;
  name: string;
  phone: string | null;
  email: string | null;
  dob: string | null;
  city: string | null;
  notes: string | null;
  created_at: string;
  /** Migration 044. Absent on a database without it. */
  family_id?: string | null;
  relation?: string | null;
};

export type CustomerDraft = {
  name: string;
  phone?: string | null;
  email?: string | null;
  dob?: string | null;
  city?: string | null;
  notes?: string | null;
};

/** The slice of a `clients` row the portfolio views need. */
export type PortfolioPolicy = {
  id: string;
  customer_id: string | null;
  insurance_type: string | null;
  policyholder_name: string | null;
  name: string | null;
  insurer: string | null;
  policy_name: string | null;
  policy_identifier: string | null;
  sum_insured: string | number | null;
  expiry_date: string | null;
  score: number | null;
  extracted_data: any | null;
  /** report_data.coverage_structure only: the slice that holds the bonus and
   *  top-ups. Selecting the whole report for every policy an agent owns would
   *  make the customer list pull megabytes to show one number per row. */
  coverage: any | null;
  /** report_data.premium only: { amount, frequency } on a health check. */
  h_premium: any | null;
  created_at: string;
};

export const PORTFOLIO_POLICY_COLUMNS =
  "id, customer_id, insurance_type, policyholder_name, name, insurer, policy_name, policy_identifier, sum_insured, expiry_date, score, extracted_data, coverage:report_data->coverage_structure, h_premium:report_data->premium, created_at";

/* ── CRUD ──────────────────────────────────────────────────────────────── */

export async function fetchCustomers(agentId: string): Promise<Customer[]> {
  return fetchAllRows<Customer>((from, to) =>
    supabase
      .from("customers")
      .select("*")
      .eq("agent_id", agentId)
      .order("created_at", { ascending: false })
      .order("id")
      .range(from, to)
  );
}

export async function fetchCustomer(agentId: string, id: string): Promise<Customer | null> {
  const { data, error } = await supabase
    .from("customers")
    .select("*")
    .eq("agent_id", agentId)
    .eq("id", id)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data;
}

export async function createCustomer(agentId: string, draft: CustomerDraft): Promise<Customer> {
  assertCrmWritable();
  const { data, error } = await supabase
    .from("customers")
    .insert({ agent_id: agentId, ...cleanDraft(draft) })
    .select()
    .single();
  if (error) throw new Error(error.message);
  return data;
}

export async function updateCustomer(id: string, draft: CustomerDraft): Promise<void> {
  assertCrmWritable();
  const { error } = await supabase.from("customers").update(cleanDraft(draft)).eq("id", id);
  if (error) throw new Error(error.message);
}

/** Adds many at once, 200 a request. Returns how many went in; throws if one batch fails. */
export async function createCustomers(agentId: string, drafts: CustomerDraft[]): Promise<number> {
  assertCrmWritable();
  let done = 0;
  for (let i = 0; i < drafts.length; i += 200) {
    const batch = drafts.slice(i, i + 200).map((d) => ({ agent_id: agentId, ...cleanDraft(d) }));
    const { error } = await supabase.from("customers").insert(batch);
    if (error) throw new Error(error.message);
    done += batch.length;
  }
  return done;
}

/** Deleting a customer never deletes policies — the FK sets customer_id NULL. */
export async function deleteCustomer(id: string): Promise<void> {
  assertCrmWritable();
  const { error } = await supabase.from("customers").delete().eq("id", id);
  if (error) throw new Error(error.message);
}

/**
 * The advisor's own choice, tagging or untagging. `customer_locked` tells the server never to
 * re-file this policy on its own, not even when the document is read again.
 */
export async function tagPolicyToCustomer(clientId: string, customerId: string | null): Promise<void> {
  assertCrmWritable();
  let { error } = await supabase
    .from("clients")
    .update({ customer_id: customerId, customer_locked: true })
    .eq("id", clientId);
  // Before migration 044 the column does not exist; the tag itself must still work.
  if (error && /customer_locked/.test(error.message)) {
    ({ error } = await supabase.from("clients").update({ customer_id: customerId }).eq("id", clientId));
  }
  if (error) throw new Error(error.message);
}

/** Fill only the given fields (updateCustomer rewrites every field). */
export async function patchCustomer(id: string, patch: Partial<Pick<Customer, "phone" | "email" | "dob" | "family_id" | "relation">>): Promise<void> {
  assertCrmWritable();
  const { error } = await supabase.from("customers").update(patch).eq("id", id);
  if (error) throw new Error(error.message);
}

function cleanDraft(draft: CustomerDraft) {
  const trim = (v: string | null | undefined) => {
    const t = (v ?? "").trim();
    return t === "" ? null : t;
  };
  return {
    name: (draft.name ?? "").trim(),
    phone: trim(draft.phone),
    email: trim(draft.email),
    dob: trim(draft.dob),
    city: trim(draft.city),
    notes: trim(draft.notes),
  };
}

/* ── Fuzzy auto-suggest ────────────────────────────────────────────────── */

// nameTokens / phoneKey / sameName live in shared/personNames.ts, so the server's
// auto-filing and these suggestions read names the same way.

export type CustomerSuggestion = { customer: Customer; score: number; reason: string };

/**
 * Rank existing customers against a policy's holder name / phone / email.
 * Phone and email are strong identity signals; names match on token overlap
 * so "Mohit Sharma" still matches "Sharma, Mohit K".
 */
export function suggestCustomers(
  customers: Customer[],
  hint: { name?: string | null; phone?: string | null; email?: string | null; dob?: string | null },
  limit = 5
): CustomerSuggestion[] {
  const hintDob = (hint.dob ?? "").slice(0, 10);
  const hintTokens = nameTokens(hint.name);
  const hintPhone = phoneKey(hint.phone);
  const hintEmail = (hint.email ?? "").trim().toLowerCase();

  const ranked: CustomerSuggestion[] = [];
  for (const c of customers) {
    let score = 0;
    let reason = "";

    if (hintDob && (c.dob ?? "").slice(0, 10) === hintDob && sameName(c.name, hint.name)) {
      score = 110;
      reason = "Same name and birthday";
    } else if (hintPhone.length === 10 && phoneKey(c.phone) === hintPhone) {
      score = 100;
      reason = "Same phone number";
    } else if (hintEmail && (c.email ?? "").trim().toLowerCase() === hintEmail) {
      score = 90;
      reason = "Same email";
    } else if (hintTokens.length > 0) {
      const cTokens = nameTokens(c.name);
      if (cTokens.length > 0) {
        const overlap = hintTokens.filter((t) => cTokens.includes(t)).length;
        const smaller = Math.min(hintTokens.length, cTokens.length);
        if (overlap > 0 && overlap === smaller) {
          score = 80;
          reason = "Name matches";
        } else if (overlap > 0) {
          score = 40 + Math.round((overlap / smaller) * 20);
          reason = "Similar name";
        }
      }
    }

    if (score > 0) ranked.push({ customer: c, score, reason });
  }

  return ranked.sort((a, b) => b.score - a.score).slice(0, limit);
}

/**
 * An existing customer who is probably the same person: the same phone, or the
 * same email. A family often shares both, so this only ever asks; it never blocks.
 */
export function findDuplicate(
  customers: Customer[],
  who: { name?: string | null; phone?: string | null; email?: string | null },
): CustomerSuggestion | null {
  const best = suggestCustomers(customers, { phone: who.phone, email: who.email }, 5);
  if (!best.length) return null;
  // With several on one number, the one whose name also matches comes first.
  const named = suggestCustomers(best.map((b) => b.customer), { name: who.name }, 1)[0];
  return best.find((b) => b.customer === named?.customer) ?? best[0];
}

/* ── Portfolio aggregates ──────────────────────────────────────────────── */

/**
 * Parse an Indian rupee amount that may arrive as a number, "5,00,000",
 * "₹ 12.5 Lakh", "1.2 Cr" etc. Returns null when unparseable.
 */
export function parseAmount(value: string | number | null | undefined): number | null {
  if (value == null) return null;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  const s = value.toLowerCase().replace(/,/g, "");
  const m = s.match(/(\d+(?:\.\d+)?)/);
  if (!m) return null;
  let n = parseFloat(m[1]);
  if (/crore|cr\b/.test(s)) n *= 1e7;
  else if (/lakh|lac\b/.test(s)) n *= 1e5;
  else if (/\bk\b/.test(s)) n *= 1e3;
  return Number.isFinite(n) ? n : null;
}

/**
 * What a policy can pay for one hospitalisation: base + accrued bonus + any
 * top-up or super top-up whose deductible the base reaches. The same number
 * the audit report shows as "Effective Cover", from the same function, so the
 * customer page and the report can never disagree.
 *
 * Health only. A motor IDV or a life sum assured is already the whole cover.
 * Falls back to the plain sum insured when the policy has no audit report
 * (data-entry policies) or the report has no base to build on.
 */
export function policyCover(p: Pick<PortfolioPolicy, "insurance_type" | "sum_insured" | "coverage"> & { report_data?: any }): number | null {
  const si = parseAmount(p.sum_insured);
  if ((p.insurance_type || "health") !== "health") return si;
  // The playground mock ignores select aliases and hands back the whole row.
  const cs = p.coverage ?? p.report_data?.coverage_structure;
  if (!cs || typeof cs !== "object") return si;
  const effective = deriveCoverView({ coverage_structure: cs } as ForensicAuditReport).effectiveCover;
  return effective > 0 ? effective : si;
}

/** Compact Indian formatting: 1.2 Cr / 5 L / 50,000. */
export function formatAmount(n: number | null): string {
  if (n == null) return "—";
  if (n >= 1e7) return `₹${trimZero((n / 1e7).toFixed(2))} Cr`;
  if (n >= 1e5) return `₹${trimZero((n / 1e5).toFixed(2))} L`;
  return `₹${n.toLocaleString("en-IN")}`;
}

function trimZero(s: string): string {
  return s.replace(/\.?0+$/, "");
}

export type PortfolioStats = {
  policyCount: number;
  byType: Record<string, number>;
  /** Effective cover summed across policies: bonus and top-ups included. */
  totalSumInsured: number | null;
  /** The printed sums insured alone, so the page can say where the rest came from. */
  totalBaseCover: number | null;
  /** Yearly premium of the policies in force, by the same rules as Home. */
  totalPremium: number | null;
  /** How many policies that figure is from, and how many are in force. */
  pricedCount: number;
  inForceCount: number;
  nextPremium: { date: string; policyId: string } | null;
  worstHealthScore: number | null;
};

/** The row in the shape Home's money rules read, so the two pages agree. */
function moneyRow(p: PortfolioPolicy & { report_data?: any }): BusinessRow {
  const x = p.extracted_data ?? {};
  return {
    id: p.id,
    insurance_type: p.insurance_type,
    insurer: p.insurer,
    sum_insured: p.sum_insured,
    expiry_date: p.expiry_date,
    customer_id: p.customer_id,
    x_premium: x.premium,
    x_annual: x.annualised_premium,
    x_freq: x.premium_frequency ?? null,
    x_next: x.next_premium_date ?? null,
    x_start: x.start_date ?? null,
    x_ppt: x.premium_paying_term_years,
    // The playground mock ignores select aliases and hands back the whole row.
    h_premium: p.h_premium ?? p.report_data?.premium ?? null,
  };
}

export function buildPortfolioStats(policies: PortfolioPolicy[]): PortfolioStats {
  const byType: Record<string, number> = {};
  let totalSumInsured: number | null = null;
  let totalBaseCover: number | null = null;
  let totalPremium: number | null = null;
  let pricedCount = 0;
  let inForceCount = 0;
  let nextPremium: { date: string; policyId: string } | null = null;
  let worstHealthScore: number | null = null;

  const today = new Date();
  today.setHours(0, 0, 0, 0);

  for (const p of policies) {
    const type = p.insurance_type || "health";
    byType[type] = (byType[type] ?? 0) + 1;

    const cover = policyCover(p);
    if (cover != null) totalSumInsured = (totalSumInsured ?? 0) + cover;
    // Base is counted only beside a known cover, so base <= total holds.
    const si = parseAmount(p.sum_insured);
    if (cover != null) totalBaseCover = (totalBaseCover ?? 0) + (si ?? cover);

    const money = moneyRow(p);
    if (inForce(money, today)) {
      inForceCount++;
      // Same rule as Home: every premium on file (PolicyMoney.book).
      const book = toMoney(money, today).book;
      if (book != null) {
        pricedCount++;
        totalPremium = (totalPremium ?? 0) + book;
      }
    }

    const np = getNextPremiumDate(p.expiry_date, p.extracted_data, p.insurance_type);
    if (np) {
      const d = new Date(np);
      if (!isNaN(d.getTime()) && d >= today) {
        if (!nextPremium || d < new Date(nextPremium.date)) {
          nextPremium = { date: np, policyId: p.id };
        }
      }
    }

    if (type === "health" && p.score != null) {
      worstHealthScore = worstHealthScore == null ? p.score : Math.min(worstHealthScore, p.score);
    }
  }

  return { policyCount: policies.length, byType, totalSumInsured, totalBaseCover, totalPremium, pricedCount, inForceCount, nextPremium, worstHealthScore };
}
