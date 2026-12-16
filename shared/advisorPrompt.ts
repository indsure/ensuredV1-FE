/**
 * Consumer "talk to an advisor" prompt: when to ask, and what to suggest asking.
 *
 * Pure, so the server (which decides `show`) and the report (which builds the
 * questions card) use the same rules, and both are unit tested.
 * Plan: docs/plans/2026-12-14-consumer-advisor-connect.md
 */

export const ADVISOR_PROMPT_ANSWERS = ["yes", "has_advisor", "no", "later"] as const;
export type AdvisorPromptAnswer = (typeof ADVISOR_PROMPT_ANSWERS)[number];

export function isAdvisorPromptAnswer(v: unknown): v is AdvisorPromptAnswer {
  return typeof v === "string" && (ADVISOR_PROMPT_ANSWERS as readonly string[]).includes(v);
}

/** After "Not now", the prompt may come back once this many days have passed. */
export const ADVISOR_PROMPT_LATER_DAYS = 14;

/**
 * Whether to show the one-time prompt.
 *
 * Never while a request is open. Never after "yes", "I already have an advisor"
 * or "No thanks". After "later" (the sheet closed with X), once more, 14 days
 * on; a second "later" ends it. That is the whole re-ask rule: no nagging.
 */
export function shouldShowAdvisorPrompt(input: {
  answer: string | null | undefined;
  answeredAt: string | Date | null | undefined;
  /** How many times the person has answered. */
  count?: number | null;
  hasOpenRequest: boolean;
  now?: Date;
}): boolean {
  if (input.hasOpenRequest) return false;
  const answer = input.answer ?? null;
  if (answer === null) return true;
  if (answer !== "later") return false;
  if ((input.count ?? 0) >= 2) return false;
  if (!input.answeredAt) return true;
  const at = new Date(input.answeredAt).getTime();
  if (!Number.isFinite(at)) return true;
  const now = (input.now ?? new Date()).getTime();
  return now - at >= ADVISOR_PROMPT_LATER_DAYS * 86_400_000;
}

/** Sources a consumer request may carry. Anything else is stored as null. */
export const CONNECT_SOURCES = ["report_prompt", "report_questions", "report_header", "portfolio"] as const;
export type ConnectSource = (typeof CONNECT_SOURCES)[number];

export function cleanConnectSource(v: unknown): ConnectSource | null {
  return typeof v === "string" && (CONNECT_SOURCES as readonly string[]).includes(v) ? (v as ConnectSource) : null;
}

/**
 * A question key for each kind of finding. The key names an i18n string
 * (`advq.q_<key>`), so the wording lives with the other translations.
 * Same keyword rules as the report's own ruleKeyOf, so a finding files under
 * the same topic in both places.
 */
const QUESTION_KEYS: Array<[RegExp, string]> = [
  [/room/i, "room"],
  [/co-?pay/i, "copay"],
  [/deductible/i, "deductible"],
  [/pre-?existing|\bped\b/i, "ped"],
  [/specific|surger/i, "specific"],
  [/sub-?limit|cataract|knee|joint|cardiac/i, "sublimit"],
  [/restor/i, "restoration"],
  [/maternity/i, "maternity"],
  [/critical illness/i, "ci"],
  [/\bopd\b/i, "opd"],
  [/zone/i, "copay"],
];

export function questionKeyOf(issue: string | null | undefined): string {
  const s = String(issue ?? "");
  for (const [re, key] of QUESTION_KEYS) if (re.test(s)) return key;
  return "";
}

export interface AdvisorFinding {
  issue: string;
  severity: "high" | "medium" | "low";
  /**
   * Set when the title must not be keyword-matched. A personal exclusion's
   * title carries the insured's own condition name, so "pre-existing diabetes"
   * would file under the PED wait ("can that wait be shortened?") and "knee
   * pain" under sub-limits. Those rows pass "generic" here.
   */
  key?: string;
}

/** Findings that make a policy "bad enough" to show the questions card. */
export function seriousFindings<T extends AdvisorFinding>(items: T[]): T[] {
  return items.filter((i) => i.severity === "high" || i.severity === "medium");
}

/**
 * Up to `max` questions for the card, one per topic, most severe first.
 * A finding with no known topic gets the generic question once, quoting its title.
 */
export function advisorQuestions(
  items: AdvisorFinding[],
  max = 4,
): Array<{ key: string; issue: string }> {
  const out: Array<{ key: string; issue: string }> = [];
  const seen = new Set<string>();
  const weight = { high: 0, medium: 1, low: 2 } as const;
  const sorted = [...seriousFindings(items)].sort((a, b) => weight[a.severity] - weight[b.severity]);
  for (const it of sorted) {
    if (out.length >= max) break;
    const key = it.key || questionKeyOf(it.issue) || "generic";
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ key, issue: it.issue });
  }
  return out;
}

/**
 * The topics (never the finding text) a person may choose to pass on to the
 * advisor. Only the keys: the caller turns them into words in the person's own
 * language. Finding text can carry health details ("pre-existing diseases not
 * covered"); a topic name ("waiting period for existing illness") is about the
 * policy, not the person.
 */
export function gapTopics(items: AdvisorFinding[], max = 4): string[] {
  return advisorQuestions(items, max).map((q) => q.key).filter((k) => k !== "generic");
}

/* ── The lead the admin app pushes into an advisor's list ─────────────────
   Mirrors admin-app/src/app/api/leads/[id]/route.ts (TOPIC_INTEREST, leadNotes,
   advisorWorked). The admin app is a separate Next build and keeps its own copy;
   backend/server/tests/advisorPrompt.test.ts checks the two still match. */

export const CONNECT_TOPIC_INTEREST: Record<string, string> = {
  renew: "Renewal",
  "new-cover": "New cover",
  review: "Policy review",
  claim: "Claim help",
  other: "General",
};

/** The note the admin app writes on a pushed lead. */
export function connectLeadNotes(r: { topic: string | null; message: string | null }): string {
  const want = r.topic ? (CONNECT_TOPIC_INTEREST[r.topic] ?? r.topic) : null;
  const lines = [
    "From IndSure: consumer asked to talk to an advisor (consented).",
    want ? `Wants: ${want}.` : null,
    r.message ? `\n"${r.message}"` : null,
  ].filter(Boolean);
  return lines.join(" ");
}

/**
 * True once the advisor has done anything with the pushed lead: moved its
 * status, set a follow-up, or changed the notes. A worked lead is theirs and is
 * never taken back, not by a cancel and not by account deletion.
 */
export function pushedLeadWorked(
  lead: { status: string | null; notes: string | null; next_follow_up: unknown },
  request: { topic: string | null; message: string | null },
): boolean {
  return lead.status !== "new" || !!lead.next_follow_up || (lead.notes ?? "") !== connectLeadNotes(request);
}
