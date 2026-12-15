/**
 * What a stored report may carry to someone who holds only a link.
 *
 * report_data keeps server-side notes under keys that start with "__":
 *   __internal      the source document text and the advisor's correction history
 *   __companions    the extra covers sent with the policy (super top-up, company
 *                   policy, Ayushman): each one's ORIGINAL FILE NAME, whether it was
 *                   read, and a signed link to the file in the private policy-pdfs
 *                   bucket, whose path names the advisor and the policy
 *   __corrected_on  the date an advisor corrected a fact; the report prints it
 *
 * The advisor's own pages need __companions (PolicyDetail lists and opens the
 * files). A share link does not: the shared report shows other covers from the
 * audit's own fields, never from __companions. Until 2026-12-15 the public share
 * route removed only __internal, so every share link also handed out the file
 * names and storage paths of the covers sent with that policy.
 *
 * So the rule here is the strict one: every "__" key is dropped, at any depth,
 * unless SHARE_KEEP names it. A private note added later stays private by
 * default; a note the shared page needs has to be added to SHARE_KEEP on purpose.
 *
 * Owner routes keep using stripInternal in routes.ts, which removes only
 * __internal, because the advisor's own pages read the other notes.
 */

/** "__" keys a person holding a share link may see. Read by the shared report
 *  page and its PDF (PolicyAuditReport, PolicyPDFDocument). */
export const SHARE_KEEP: ReadonlySet<string> = new Set(["__corrected_on"]);

/** A copy of `value` with every "__" key not in SHARE_KEEP removed, at any depth.
 *  The input is never changed. Non-objects pass through as they are. */
export function shareSafeReport<T>(value: T): T {
  return clean(value) as T;
}

function clean(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(clean);
  if (!value || typeof value !== "object") return value;
  const out: Record<string, unknown> = {};
  for (const [key, inner] of Object.entries(value as Record<string, unknown>)) {
    if (key.startsWith("__") && !SHARE_KEEP.has(key)) continue;
    out[key] = clean(inner);
  }
  return out;
}

/** The clients row columns the public share route reads for the audit lane. */
export interface AuditShareRow {
  report_data: unknown;
  score: unknown;
  insurer: unknown;
  policy_name: unknown;
  policyholder_name: unknown;
  filename: unknown;
  created_at: unknown;
}

/** The advisor letterhead printed on a shared report (name and photo only). */
export type ShareAdvisor = { name: string; photo_url: string | null } | null;

/** The full JSON body GET /api/shared/report/:shareToken sends for a health
 *  audit. Built here so the test checks exactly what a link holder receives. */
export function auditShareBody(client: AuditShareRow, advisor: ShareAdvisor) {
  return {
    kind: "audit" as const,
    advisor,
    report_data: shareSafeReport(client.report_data),
    score: client.score,
    insurer: client.insurer,
    policy_name: client.policy_name,
    policyholder_name: client.policyholder_name,
    filename: client.filename,
    created_at: client.created_at,
  };
}

/** The full JSON body GET /api/public-report/:uuid sends. recommendation_data is
 *  whatever the advisor's browser posted when the link was made, so it gets the
 *  same strip at every depth. */
export function publicReportBody<R extends { recommendation_data?: unknown }>(row: R): R {
  return { ...row, recommendation_data: shareSafeReport(row.recommendation_data) };
}
