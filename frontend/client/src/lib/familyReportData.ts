/**
 * Loads everything the family report needs, with the same rules the customer page uses, and
 * builds the model in shared/familyReport.ts. Plan: docs/plans/2026-12-02-family-report.md.
 *
 * Reads, all scoped to the signed-in advisor (RLS plus an explicit agent_id filter):
 *  - the customer, and every customer in the same family (customers.family_id, migration 044);
 *  - their analysed policies, with PORTFOLIO_POLICY_COLUMNS so cover and premium follow the exact
 *    rules of the customer tiles, plus a narrow slice of the report and holder_details.members;
 *  - the customer's latest calculator report;
 *  - linked LIC policies from the server index (lic_policy_customers is not readable from here).
 */
import { supabase } from "@/lib/supabase";
import { fetchAllRows } from "@/lib/fetchAllRows";
import {
  buildPortfolioStats, fetchCustomer, policyCover, PORTFOLIO_POLICY_COLUMNS,
  type Customer, type PortfolioPolicy, type PortfolioStats,
} from "@/lib/customers";
import { fetchLicPolicyIndex, mergeLicStats, todayLocalIso, type LicPolicyRef } from "@/lib/lic";
import { getNextPremiumDate } from "@/lib/insuranceTypes";
import { ADD_ON_FINDINGS_KEY } from "@shared/motorAddOns";
import { scoreMotorPolicy, motorScoreVerdict } from "@shared/motorScore";
import { buildFamilyReport, safeMembers, type FamilyReportInput, type FamilyReportModel } from "@shared/familyReport";
import { sameName } from "@shared/personNames";

/** The report slice, aliased so a select never returns the whole report_data. */
const REPORT_COLUMNS =
  `${PORTFOLIO_POLICY_COLUMNS}, fv:report_data->final_verdict, recs:report_data->recommendations, ` +
  `cra:report_data->claim_risk_analysis, supp:report_data->supplementary_coverage, members:holder_details->members`;

export type CalcPlan = {
  createdAt: string;
  /** The family floater the calculator sized (coverageBreakdown.finalOptimal). */
  floater: number | null;
  /** Children past the floater's age cap, each with their own target. */
  separate: { age: number; total: number }[];
};

export type FamilyReportData = {
  customer: Customer;
  /** This customer and the others in their family, this one first. */
  familyCustomers: Customer[];
  /** Everyone named on a policy (holders and floater members), duplicates merged by name. */
  people: string[];
  model: FamilyReportModel;
  stats: PortfolioStats & { nextPremium: { date: string; policyId: string; lic?: boolean } | null };
  calc: CalcPlan | null;
  lic: LicPolicyRef[];
  /** The server's today (IST), for LIC due dates. */
  licToday: string;
};

/** "RAJESH KUMAR MEHTA" -> "Rajesh Kumar Mehta". Mixed or other-script names are left alone. */
export function niceName(raw: string | null | undefined): string {
  const s = String(raw ?? "").replace(/\s+/g, " ").trim();
  if (!s || s !== s.toUpperCase() || !/[A-Z]/.test(s)) return s;
  return s.toLowerCase().replace(/(^|[\s.'-])([a-z])/g, (_, p, c) => p + c.toUpperCase());
}

function dedupeNames(names: string[]): string[] {
  const out: string[] = [];
  for (const n of names) {
    if (!n) continue;
    if (out.some((o) => o.toLowerCase() === n.toLowerCase() || sameName(o, n))) continue;
    out.push(n);
  }
  return out;
}

function calcPlan(row: { created_at: string; result_data: any } | null): CalcPlan | null {
  if (!row) return null;
  const r = typeof row.result_data === "string" ? (() => { try { return JSON.parse(row.result_data); } catch { return null; } })() : row.result_data;
  const floater = typeof r?.coverageBreakdown?.finalOptimal === "number" ? r.coverageBreakdown.finalOptimal : null;
  const separate = (Array.isArray(r?.separatePolicies) ? r.separatePolicies : [])
    .filter((s: any) => typeof s?.age === "number" && typeof s?.totalSI === "number")
    .map((s: any) => ({ age: s.age, total: s.totalSI }));
  if (floater == null && separate.length === 0) return null;
  return { createdAt: row.created_at, floater, separate };
}

type Row = PortfolioPolicy & { fv?: any; recs?: any; cra?: any; supp?: any; members?: unknown; report_data?: any; holder_details?: any };

export async function loadFamilyReport(agentId: string, customerId: string): Promise<FamilyReportData | null> {
  const customer = await fetchCustomer(agentId, customerId);
  if (!customer) return null;

  let familyCustomers: Customer[] = [customer];
  if (customer.family_id) {
    const { data, error } = await supabase
      .from("customers")
      .select("*")
      .eq("agent_id", agentId)
      .eq("family_id", customer.family_id);
    if (error) throw new Error(error.message);
    const others = ((data ?? []) as Customer[]).filter((c) => c.id !== customer.id).sort((a, b) => a.name.localeCompare(b.name));
    familyCustomers = [customer, ...others];
  }
  const ids = familyCustomers.map((c) => c.id);

  const [rows, calcRes, lic] = await Promise.all([
    fetchAllRows((from, to) =>
      supabase
        .from("clients")
        .select(REPORT_COLUMNS)
        .eq("agent_id", agentId)
        .eq("status", "done")
        .in("customer_id", ids)
        .order("created_at", { ascending: false })
        .order("id")
        .range(from, to)),
    supabase
      .from("calculator_reports")
      .select("id, created_at, result_data")
      .eq("agent_id", agentId)
      .eq("customer_id", customerId)
      .order("created_at", { ascending: false })
      .limit(1),
    // Best-effort, as on the customer page: an LIC hiccup never blocks the report.
    fetchLicPolicyIndex().catch(() => ({ policies: [] as LicPolicyRef[], today: todayLocalIso() })),
  ]);

  const policies = (rows as unknown as Row[]).filter((p) => p.customer_id && ids.includes(p.customer_id));
  const linkedLic = lic.policies.filter((p) => p.customerId && ids.includes(p.customerId));
  const stats = mergeLicStats(buildPortfolioStats(policies), linkedLic, lic.today);

  const today = lic.today;
  const inputs: FamilyReportInput[] = policies.map((p) => {
    const type = p.insurance_type || "health";
    // The playground mock ignores select aliases and hands back the whole row.
    const rd = p.report_data ?? null;
    const report = type === "health"
      ? {
          final_verdict: p.fv ?? rd?.final_verdict,
          recommendations: p.recs ?? rd?.recommendations,
          claim_risk_analysis: p.cra ?? rd?.claim_risk_analysis,
          supplementary_coverage: p.supp ?? rd?.supplementary_coverage,
        }
      : null;
    const hasReport = !!report && Object.values(report).some((v) => v != null);
    const np = getNextPremiumDate(p.expiry_date, p.extracted_data, p.insurance_type);
    const renews = np && np.slice(0, 10) >= today ? np.slice(0, 10) : null;
    let motorVerdict: string | null = null;
    if (type === "motor" && p.extracted_data && typeof p.extracted_data === "object") {
      const s = scoreMotorPolicy(
        p.extracted_data[ADD_ON_FINDINGS_KEY] ?? null,
        typeof p.extracted_data.coverage_type === "string" ? p.extracted_data.coverage_type : null,
      );
      if (s && s.score !== null) motorVerdict = motorScoreVerdict(s);
    }
    return {
      id: p.id,
      type,
      holder: niceName(p.policyholder_name || p.name) || "—",
      insurer: p.insurer,
      plan: p.policy_name,
      cover: policyCover(p),
      renews,
      score: p.score,
      motorVerdict,
      report: hasReport ? report : null,
      members: safeMembers(p.members ?? p.holder_details?.members).map((m) => ({ ...m, name: niceName(m.name) })),
    };
  });

  const licNext = linkedLic
    .map((p) => p.current)
    .filter((r): r is NonNullable<typeof r> => !!r && r.status !== "paid" && r.dueDate >= today)
    .map((r) => r.dueDate)
    .sort()[0] ?? null;

  const model = buildFamilyReport(inputs, { licCount: linkedLic.length, licNextDue: licNext });
  const people = dedupeNames(
    model.cards.flatMap((c) => (c.members.length ? c.members.map((m) => m.name) : [c.holder])).filter((n) => n && n !== "—"),
  );

  return {
    customer,
    familyCustomers,
    people,
    model,
    stats,
    calc: calcRes.error ? null : calcPlan((calcRes.data ?? [])[0] ?? null),
    lic: linkedLic,
    licToday: lic.today,
  };
}
