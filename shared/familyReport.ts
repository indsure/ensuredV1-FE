/**
 * Family report: one page and one PDF for every policy a family holds with the advisor.
 * Plan: docs/plans/2026-12-02-family-report.md (section 10 = critic fixes, section 9 = founder decisions).
 *
 * Pure: no database, no React. The page and the PDF both render the model this builds, so the two
 * can never disagree. Rules worth knowing before you change anything here:
 *
 *  - Keep / Switch is health only, score < 70, the same rule as the Policies list and the customer
 *    page. One verdict per card: `final_verdict.label` is never shown beside it.
 *  - Pain points and actions are the report's own words, capped 3 / 2 like the Policies tooltip.
 *  - "Same problem in more than one policy" is read from STRUCTURED report fields only (room rent via
 *    roomRentCapCutsClaims, the audit report's own rule), never from
 *    the model's free text. There is no structured "capped" flag for modern treatments, so the only
 *    thing this ever says about them is "not covered".
 *  - Members carry name and relation only. Dates of birth, phone numbers and emails never enter the
 *    model, because the PDF is handed to the customer.
 *  - There is no single "short by" number (founder decision D1): individual policies do not pool,
 *    and the calculator's figure is a floater target.
 */

import { roomRentCapCutsClaims } from "./policy";

export const SWITCH_BELOW = 70;
export const MAX_PAINS = 3;
export const MAX_ACTIONS = 2;

export type ReportMember = { name: string; relation: string | null };

/** One policy, as the frontend hands it over (already resolved cover, renewal and motor verdict). */
export type FamilyReportInput = {
  id: string;
  type: string;
  holder: string;
  insurer: string | null;
  plan: string | null;
  cover: number | null;
  /** Next premium / renewal date, YYYY-MM-DD, or null. */
  renews: string | null;
  score: number | null;
  /** Motor only: the plain-words verdict from shared/motorScore. */
  motorVerdict?: string | null;
  /** The narrow slice of report_data the report reads. Null for data-entry policies. */
  report?: {
    final_verdict?: any;
    recommendations?: any;
    claim_risk_analysis?: any;
    supplementary_coverage?: any;
  } | null;
  /** holder_details.members, untrusted: only name and relation are kept. */
  members?: unknown;
};

export type PolicyCard = {
  id: string;
  type: string;
  holder: string;
  members: ReportMember[];
  insurer: string | null;
  plan: string | null;
  cover: number | null;
  renews: string | null;
  score: number | null;
  /** Health with a score only. */
  advice: "switch" | "keep" | null;
  motorVerdict: string | null;
  summary: string | null;
  pains: string[];
  actions: string[];
  port: { rec: "yes" | "consider" | "no"; reason: string | null } | null;
  /** True when the policy is health but its report is missing or too old to have findings. */
  noFindings: boolean;
};

export type SharedProblemKey = "room_rent" | "co_payment" | "co_payment_seniors" | "sub_limits" | "modern_not_covered";

export type SharedProblem = { key: SharedProblemKey; holders: string[]; count: number; of: number };

/** One "do this first" line: health policies to switch that renew on the same date. */
export type SwitchGroup = { renews: string | null; holders: string[] };

/** Types an advisor can ask about, each its own line ("life is its own line"). */
export const ASK_ABOUT_TYPES = ["health", "term", "life", "motor"] as const;

export type FamilyReportModel = {
  cards: PolicyCard[];
  /** Health policies with a score, and how many of them should switch. */
  healthScored: number;
  switchCount: number;
  switchGroups: SwitchGroup[];
  shared: SharedProblem[];
  /** ASK_ABOUT_TYPES with no policy on file. LIC counts as life. */
  notOnFile: string[];
  /** Earliest renewal date across every card, YYYY-MM-DD. */
  firstRenewal: string | null;
};

const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.replace(/\s+/g, " ").trim() : null);

/** Name + relation only, whatever else the stored object carries. */
export function safeMembers(raw: unknown): ReportMember[] {
  if (!Array.isArray(raw)) return [];
  const out: ReportMember[] = [];
  for (const m of raw) {
    if (!m || typeof m !== "object") continue;
    const name = str((m as any).name);
    if (!name) continue;
    out.push({ name, relation: str((m as any).relation) });
  }
  return out.slice(0, 12);
}

function portOf(recs: any): PolicyCard["port"] {
  const p = recs?.should_port_to_better_policy;
  const rec = typeof p?.recommendation === "string" ? p.recommendation.toLowerCase().trim() : "";
  if (rec !== "yes" && rec !== "consider" && rec !== "no") return null;
  return { rec, reason: str(p?.reason) };
}

export function buildCard(p: FamilyReportInput): PolicyCard {
  const type = p.type || "health";
  const isHealth = type === "health";
  const r = p.report ?? null;
  const pains = (Array.isArray(r?.final_verdict?.key_failure_points) ? r!.final_verdict.key_failure_points : [])
    .map(str).filter((s: string | null): s is string => !!s).slice(0, MAX_PAINS);
  const actions = (Array.isArray(r?.recommendations?.critical_actions) ? r!.recommendations.critical_actions : [])
    .map((a: any) => str(typeof a === "string" ? a : a?.action)).filter((s: string | null): s is string => !!s).slice(0, MAX_ACTIONS);
  const advice = isHealth && typeof p.score === "number" ? (p.score < SWITCH_BELOW ? "switch" : "keep") : null;
  const summary = str(r?.final_verdict?.summary);
  return {
    id: p.id,
    type,
    holder: str(p.holder) ?? "",
    members: safeMembers(p.members),
    insurer: str(p.insurer),
    plan: str(p.plan),
    cover: typeof p.cover === "number" && Number.isFinite(p.cover) ? p.cover : null,
    renews: str(p.renews)?.slice(0, 10) ?? null,
    score: typeof p.score === "number" ? p.score : null,
    advice,
    motorVerdict: type === "motor" ? str(p.motorVerdict) : null,
    summary,
    pains,
    actions,
    // Porting is a health idea (IRDAI portability); never offered for other types.
    port: isHealth ? portOf(r?.recommendations) : null,
    noFindings: isHealth && !summary && pains.length === 0 && actions.length === 0,
  };
}

/** Which structured problems this health report shows. */
export function problemsOf(report: FamilyReportInput["report"]): SharedProblemKey[] {
  if (!report) return [];
  const out: SharedProblemKey[] = [];
  const cra = report.claim_risk_analysis ?? {};
  // The report's own rule (shared/policy.ts), which knows every limit_type spelling the readers
  // have used and that a room category paid in full is not a cap.
  if (roomRentCapCutsClaims(cra?.room_rent)) out.push("room_rent");
  if (cra?.co_payment?.exists === true) {
    const to = cra.co_payment.applies_to;
    // A co-pay on a few named treatments is not a family-wide problem.
    if (to === "seniors_only") out.push("co_payment_seniors");
    else if (to !== "specific_treatments") out.push("co_payment");
  }
  if (cra?.sub_limits?.exists === true) out.push("sub_limits");
  if (report.supplementary_coverage?.modern_treatments?.covered === false) out.push("modern_not_covered");
  return out;
}

const ORDER: SharedProblemKey[] = ["room_rent", "co_payment", "co_payment_seniors", "sub_limits", "modern_not_covered"];

function uniq(xs: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const x of xs) {
    const k = x.toLowerCase();
    if (!x || seen.has(k)) continue;
    seen.add(k);
    out.push(x);
  }
  return out;
}

export function buildFamilyReport(rows: FamilyReportInput[], opts: { licCount?: number; licNextDue?: string | null } = {}): FamilyReportModel {
  const cards = rows.map(buildCard).sort((a, b) => {
    // Most urgent first: health to switch, then the other health policies, then everything else;
    // inside each, earliest renewal, then holder name.
    const rank = (c: PolicyCard) => (c.advice === "switch" ? 0 : c.type === "health" ? 1 : 2);
    if (rank(a) !== rank(b)) return rank(a) - rank(b);
    const da = a.renews ?? "9999", db = b.renews ?? "9999";
    if (da !== db) return da < db ? -1 : 1;
    return a.holder.localeCompare(b.holder);
  });

  const health = rows.filter((r) => (r.type || "health") === "health");
  const scored = cards.filter((c) => c.advice !== null);
  const switching = cards.filter((c) => c.advice === "switch");

  const groups = new Map<string, string[]>();
  for (const c of switching) {
    const k = c.renews ?? "";
    groups.set(k, [...(groups.get(k) ?? []), c.holder]);
  }
  const switchGroups: SwitchGroup[] = Array.from(groups.entries())
    .sort(([a], [b]) => (a === "" ? 1 : b === "" ? -1 : a < b ? -1 : a > b ? 1 : 0))
    .map(([renews, holders]) => ({ renews: renews || null, holders: uniq(holders) }));

  const byKey = new Map<SharedProblemKey, string[]>();
  for (const r of health) {
    for (const k of problemsOf(r.report)) byKey.set(k, [...(byKey.get(k) ?? []), str(r.holder) ?? ""]);
  }
  const withReport = health.filter((r) => r.report && r.report.claim_risk_analysis).length;
  const shared: SharedProblem[] = ORDER.filter((k) => (byKey.get(k)?.length ?? 0) >= 2).map((k) => ({
    key: k,
    holders: uniq(byKey.get(k)!),
    count: byKey.get(k)!.length,
    of: withReport,
  }));

  const types = new Set(cards.map((c) => c.type));
  if ((opts.licCount ?? 0) > 0) types.add("life");
  const notOnFile = ASK_ABOUT_TYPES.filter((t) => !types.has(t));

  const dates = cards.map((c) => c.renews).filter((d): d is string => !!d);
  if (opts.licNextDue) dates.push(opts.licNextDue.slice(0, 10));
  const firstRenewal = dates.length ? dates.sort()[0] : null;

  return {
    cards,
    healthScored: scored.length,
    switchCount: switching.length,
    switchGroups,
    shared,
    notOnFile,
    firstRenewal,
  };
}

/** "A", "A and B", "A, B and C": English joining for the PDF and the English page. */
export function joinNames(names: string[], and = "and"): string {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} ${and} ${names[names.length - 1]}`;
}

/* ── Action plan (founder picked design C, 2026-12-03) ─────────────────── */

/** One line of the plan. Page and PDF word it themselves; the logic lives here once. */
export type TodoItem =
  | { kind: "switch"; renews: string | null; holders: string[]; reason: SharedProblemKey | null }
  | { kind: "ask"; types: string[] }
  | { kind: "none" };

/**
 * The to-do list: one "compare better plans" line per renewal date (earliest first), each with the
 * structured problem its policies share, then "ask about" the types not on file. Never empty.
 */
export function buildTodo(model: FamilyReportModel): TodoItem[] {
  const out: TodoItem[] = [];
  for (const g of model.switchGroups) {
    const reason = model.shared.find((s) => g.holders.some((h) => s.holders.some((x) => x.toLowerCase() === h.toLowerCase())))?.key ?? null;
    out.push({ kind: "switch", renews: g.renews, holders: g.holders, reason });
  }
  if (model.notOnFile.length) out.push({ kind: "ask", types: model.notOnFile });
  if (out.length === 0) out.push({ kind: "none" });
  return out;
}

/** Holders whose policy renews on `date` (the plan's date banner). */
export function renewingOn(model: FamilyReportModel, date: string | null): string[] {
  if (!date) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const c of model.cards) {
    if (c.renews !== date.slice(0, 10) || !c.holder) continue;
    const k = c.holder.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(c.holder);
  }
  return out;
}
