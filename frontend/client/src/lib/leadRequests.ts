import { apiFetch, apiJson } from "@/lib/api";
import type { LeadReportState } from "@shared/advisorShare";

/** What someone who asked for an advisor on IndSure said, and whether their report came along. */
export interface LeadRequest {
  lead_id: string;
  topic: string | null;
  message: string | null;
  asked_at: string;
  report: LeadReportState;
}

interface SharedBase {
  insurance_type: string;
  insurer: string | null;
  policy_name: string | null;
  policyholder_name: string | null;
  score: number | null;
  sum_insured: string | number | null;
  renewal_date: string | null;
  created_at: string | null;
  from_scan: boolean;
}
export type LeadSharedReport = SharedBase & (
  | { kind: "audit"; report_data: any }
  | { kind: "data_entry"; fields: Record<string, unknown>; by_hand?: boolean; add_ons?: unknown }
);

export async function fetchLeadRequests(): Promise<Map<string, LeadRequest>> {
  const r = await apiJson<{ requests?: LeadRequest[] }>(apiFetch("/api/agent/lead-requests"));
  return new Map((r.requests ?? []).map((x) => [x.lead_id, x]));
}

/** null: no longer available (cancelled, closed, expired, deleted, or never this advisor's). */
export async function fetchLeadReport(leadId: string): Promise<LeadSharedReport | null> {
  const res = await apiFetch(`/api/agent/leads/${encodeURIComponent(leadId)}/shared-report`);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`shared report ${res.status}`);
  return res.json();
}
