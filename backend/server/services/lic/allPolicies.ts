// Every policy on any of the agent's LIC sheets, once, from its newest sheet (founder, 2026-12-22).
// Plan: docs/plans/2026-12-22-lic-show-all-policies.md
//
// Pure functions, no database. "Newest" is the sheet's own month, then the upload time: an agent who
// uploads October after December must not have October win.
//
// A policy that is not on the newest Premium Due list gets no paid / unpaid status here. LIC leaves a
// policy off a list when it is paid, not due that month, or closed, and the sheets do not say which.

import type { LicMode, MatchDueRow, MatchPaidRow } from "./match";

export interface SheetRef {
  uploadId: number | string;
  period: string; // YYYY-MM
  batch: number | null;
  createdAt: string | Date;
}

export type DueWithSheet = MatchDueRow & SheetRef;
export type PaidWithSheet = MatchPaidRow & SheetRef & { holderName: string };

export interface LastSheet { kind: "due" | "commission"; period: string; batch: number | null }

/** A policy on the agent's sheets that is not on the newest Premium Due list. */
export interface OlderPolicy {
  policyNo: string;
  holderName: string;
  planNo: number;
  /** Null when only a commission sheet carries it: that sheet prints no frequency. */
  mode: LicMode | null;
  instPrem: number;
  /** The term the client chose (commission sheet only). */
  term: number | null;
  commenced: string;
  flag: string | null;
  /** The newest sheet that carries it. */
  lastSheet: LastSheet;
  /** What the newest due list that carries it said. */
  lastDue: { period: string; fup: string; dueCount: number; totalPrem: number } | null;
  /** The latest instalment found paid in a commission sheet. */
  lastPaid: { dueDate: string; adjDate: string; premium: number } | null;
  /** How many sheets carry this policy. */
  sheetCount: number;
}

const time = (d: string | Date) => new Date(d).getTime();
/** Positive when a is newer than b. */
const newer = (a: SheetRef, b: SheetRef) =>
  a.period.localeCompare(b.period) || time(a.createdAt) - time(b.createdAt) || Number(a.uploadId) - Number(b.uploadId);

function group<T extends { policyNo: string }>(rows: T[]): Map<string, T[]> {
  const m = new Map<string, T[]>();
  for (const r of rows) {
    const list = m.get(r.policyNo);
    if (list) list.push(r);
    else m.set(r.policyNo, [r]);
  }
  return m;
}
const newest = <T extends SheetRef>(rows: T[]): T => rows.reduce((a, b) => (newer(b, a) > 0 ? b : a));

export function olderPolicies(due: DueWithSheet[], paid: PaidWithSheet[], latestDueId: number | string | null): OlderPolicy[] {
  const dueBy = group(due);
  const paidBy = group(paid);
  const out: OlderPolicy[] = [];
  for (const policyNo of Array.from(new Set([...dueBy.keys(), ...paidBy.keys()]))) {
    const ds = dueBy.get(policyNo) ?? [];
    const ps = paidBy.get(policyNo) ?? [];
    if (latestDueId != null && ds.some((d) => String(d.uploadId) === String(latestDueId))) continue;
    const d = ds.length ? newest(ds) : null;
    const p = ps.length ? newest(ps) : null;
    const lastPay = ps.length ? ps.reduce((a, b) => (b.dueDate > a.dueDate ? b : a)) : null;
    // Same month on both kinds: the due list is the one that lists policies, so it names the sheet.
    const fromDue = !!d && (!p || d.period >= p.period);
    const sheet = fromDue ? d! : p!;
    out.push({
      policyNo,
      holderName: (sheet.holderName || d?.holderName || p?.holderName || "").trim() || `LIC ${policyNo}`,
      planNo: (d ?? p)!.planNo,
      mode: d?.mode ?? null,
      instPrem: d?.instPrem ?? lastPay!.premium,
      term: p?.term ?? null,
      commenced: d?.doc ?? p!.riskDate,
      flag: d?.flag ?? null,
      lastSheet: { kind: fromDue ? "due" : "commission", period: sheet.period, batch: fromDue ? null : sheet.batch },
      lastDue: d ? { period: d.period, fup: d.fup, dueCount: d.dueCount, totalPrem: d.totalPrem } : null,
      lastPaid: lastPay ? { dueDate: lastPay.dueDate, adjDate: lastPay.adjDate, premium: lastPay.premium } : null,
      sheetCount: new Set([...ds, ...ps].map((x) => String(x.uploadId))).size,
    });
  }
  return out.sort(
    (a, b) => b.lastSheet.period.localeCompare(a.lastSheet.period) || a.holderName.localeCompare(b.holderName) || a.policyNo.localeCompare(b.policyNo),
  );
}

/** For each policy on the newest due list: the month of the due list it was on before that. */
export function previousDuePeriods(due: DueWithSheet[], latestDueId: number | string): Map<string, string> {
  const latest = due.find((d) => String(d.uploadId) === String(latestDueId));
  const out = new Map<string, string>();
  if (!latest) return out;
  for (const d of due) {
    if (d.period >= latest.period) continue; // the same month downloaded twice is not an update
    const seen = out.get(d.policyNo);
    if (!seen || d.period > seen) out.set(d.policyNo, d.period);
  }
  return out;
}

export interface UploadChange {
  policyNo: string;
  holderName: string;
  /** new = first time seen; updated = already here, this sheet is used now; kept = a newer list is already here. */
  change: "new" | "updated" | "kept";
  /** The month this policy's details came from before (updated), or still come from (kept). */
  from: string | null;
}

/** What one just-saved sheet did to the policies already in the account. `before*` leave that sheet out. */
export function uploadChanges(
  sheet: { kind: "due" | "commission"; period: string; rows: { policyNo: string; holderName: string }[] },
  beforeDue: { policyNo: string; period: string }[],
  beforePaid: { policyNo: string; period: string }[],
  saved: Set<string>,
): UploadChange[] {
  const max = (rows: { policyNo: string; period: string }[]) => {
    const m = new Map<string, string>();
    for (const r of rows) if ((m.get(r.policyNo) ?? "") < r.period) m.set(r.policyNo, r.period);
    return m;
  };
  const due = max(beforeDue);
  const paid = max(beforePaid);
  const seen = new Set<string>();
  const out: UploadChange[] = [];
  for (const r of sheet.rows) {
    if (seen.has(r.policyNo)) continue;
    seen.add(r.policyNo);
    const d = due.get(r.policyNo) ?? null;
    const known = d ?? paid.get(r.policyNo) ?? null;
    const change = !known && !saved.has(r.policyNo) ? "new"
      : sheet.kind === "due" && d && d > sheet.period ? "kept"
      : "updated";
    out.push({ policyNo: r.policyNo, holderName: r.holderName || `LIC ${r.policyNo}`, change, from: change === "new" ? null : known });
  }
  return out;
}
