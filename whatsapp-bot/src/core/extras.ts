/**
 * The 2026-11-30 gap list (docs/plans/2026-11-30-wa-bot-gaps.md): LIC sheets and lists, the LIC
 * plan directory, rider search, birthdays, a customer's family, a lead's policies, changing a
 * policy's type and retrying a failed check. Parsers and reply text live here; bot.ts wires them.
 *
 * Every figure in a reply comes from the portal's own routes or the synced portal data files.
 * Nothing is computed here that the portal computes differently.
 */

import { getLicPlan, licPlanFamily, type LicPlan } from "../shared/licPlans.js";
import { RIDERS_DATABASE, type RiderEntry, type RiderType } from "../shared/data/rider-data.js";
import { resolveInsurer } from "../shared/data/insurer-aliases.js";
import { b } from "./format.js";
import { inr } from "./templates.js";
import { POLICY_TYPES, TYPE_LABEL, type PolicyType } from "./pdfInspect.js";

const norm = (s: string) => s.toLowerCase().replace(/[’']/g, "'").replace(/\s+/g, " ").trim();

export type Extra =
  | { kind: "lic_due" }
  | { kind: "lic_policy"; policyNo: string }
  | { kind: "lic_plan"; no: number }
  | { kind: "riders"; type: RiderType | null; company: string | null; word: string | null }
  | { kind: "birthdays" }
  | { kind: "family"; name: string }
  | { kind: "retype"; to: PolicyType }
  | { kind: "retry" };

/* ── Words for each policy type, as advisors say them ── */
const TYPE_WORDS: [RegExp, PolicyType][] = [
  [/^(health|mediclaim|medical)$/, "health"],
  [/^(motor|car|bike|vehicle|two wheeler|2 wheeler|scooter)$/, "motor"],
  [/^(term|term life|term plan)$/, "term"],
  [/^(life|endowment|money back|lic|ulip)$/, "life"],
  [/^travel$/, "travel"],
  [/^(property|home|house|shop)$/, "property"],
  [/^fire$/, "fire"],
  [/^marine$/, "marine"],
  [/^(contractor all risk|car policy|contractor)$/, "contractor_all_risk"],
  [/^(other|others|something else)$/, "other"],
];
export function typeWord(w: string): PolicyType | null {
  const t = norm(w).replace(/\s+(policy|insurance|plan)$/, "");
  for (const [re, type] of TYPE_WORDS) if (re.test(t)) return type;
  return null;
}

/* ── Riders: the 16 rider types, with the words advisors use ── */
const RIDER_WORDS: [RegExp, RiderType][] = [
  [/critical illness|\bci\b/, "Critical Illness"],
  [/room rent/, "Room Rent Waiver"],
  [/restor|recharge|refill/, "Restoration"],
  [/ncb|no claim bonus|bonus booster|cumulative bonus/, "NCB Booster"],
  [/\bopd\b|out ?patient/, "OPD"],
  [/maternity|pregnan|baby|newborn/, "Maternity"],
  [/consumable|non[- ]medical/, "Consumables"],
  [/hospital cash|daily cash/, "Hospital Cash"],
  [/\bped\b|pre[- ]existing|waiting period/, "PED Waiver"],
  [/international|abroad|global|overseas/, "International Cover"],
  [/air ambulance/, "Air Ambulance"],
  [/mental/, "Mental Health"],
  [/disab/, "Disability"],
  [/wellness/, "Wellness"],
  [/premium (benefit|waiver)|waiver of premium/, "Premium Benefit"],
  [/second opinion/, "Second Opinion"],
];

/** The rider-table company the advisor named, if any ("from Care", "Star's riders"). */
function riderCompany(t: string): string | null {
  const words = t.replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter(Boolean);
  for (let n = 3; n >= 1; n--) {
    for (let i = 0; i + n <= words.length; i++) {
      const c = resolveInsurer(words.slice(i, i + n).join(" "));
      if (c && RIDERS_DATABASE.some((r) => r.company === c)) return c;
    }
  }
  return null;
}

/** "my Star policies" -> "star": the word(s) before "policies" when they name an insurer. */
export function insurerWord(textRaw: string): string | null {
  const m = norm(textRaw).replace(/[?.!]+$/, "").match(/^(?:show(?: me)?|list|all|my|see)\s+(?:my\s+|all\s+)?([a-z][a-z &]{1,30}?)\s+(?:health\s+|motor\s+)?polic(?:y|ies)$/);
  if (!m || /^(all|my|the|health|motor|life|term|travel|weak|bad|new|old|good)$/.test(m[1])) return null;
  return resolveInsurer(m[1]) ? m[1] : null;
}

/* ── Parsing ── */

export function parseExtra(textRaw: string): Extra | null {
  const t = norm(textRaw).replace(/[?.!।]+$/, "");
  if (!t || t.length > 120) return null;

  // LIC plan directory: "lic plan 945", "plan no 936", "945 plan kya hai", "what is plan 149/77".
  const plan = t.match(/^(?:what(?:'s| is)\s+)?(?:lic\s+)?plan\s+(?:no\.?\s*|number\s*)?(\d{1,3})(?:\s*[\/-]\s*\d{1,3})?(?:\s+(?:kya hai|details?|name))?$/)
    ?? t.match(/^(?:lic\s+)?(\d{1,3})(?:\s*[\/-]\s*\d{1,3})?\s+(?:lic\s+)?plan(?:\s+(?:kya hai|details?|name|kaunsa hai))?$/);
  if (plan && (/\blic\b|\bplan\s+(?:no|number)\b|kya hai|kaunsa/.test(t) || /^(?:what(?:'s| is)\s+)?(?:lic\s+)?plan\s+\d/.test(t))) {
    return { kind: "lic_plan", no: Number(plan[1]) };
  }
  // One LIC policy: "lic policy 912345678", "lic 912345678".
  const licNo = t.match(/^(?:show\s+)?lic\s+(?:policy\s+)?(?:no\.?\s*|number\s*)?(\d{8,10})(?:\s+(?:details?|status))?$/);
  if (licNo) return { kind: "lic_policy", policyNo: licNo[1] };
  // The LIC list: "lic", "lic due", "lic pending", "lic premium due list", "lic ka baaki".
  if (/^(?:my\s+|show\s+(?:me\s+)?(?:my\s+)?)?lic(?:\s+(?:due|dues|pending|premium due|premiums? due|due list|list|baaki|bakaya|ka baaki|unpaid|status|summary))?(?:\s+(?:list|this month|dikhao|batao))?$/.test(t)) {
    return { kind: "lic_due" };
  }

  // Riders: "critical illness riders", "riders from care", "room rent waiver rider of star".
  // Not a question about one policy ("any riders in Santosh's policy?", "does it have riders?"):
  // those go to the report.
  if (/\briders?\b/.test(t) && !/\b(add|attach|recommend(ed)? for)\b/.test(t)
    && !/'s (policy|plan|report)\b|\b(in|on|does|do|did|has|have|this|that|his|her|their|it|the) (policy|plan|report|it|he|she|they|have|has)\b|\b(does|do) (it|this|he|she)\b|\bthis policy\b/.test(t)) {
    let type: RiderType | null = null;
    for (const [re, rt] of RIDER_WORDS) if (re.test(t)) { type = rt; break; }
    const company = riderCompany(t);
    const word = !type && !company ? t.replace(/\briders?\b|\b(show|list|find|search|all|my|me|the|for|from|of|by|which|what|are|is|there)\b/g, " ").replace(/\s+/g, " ").trim() || null : null;
    return { kind: "riders", type, company, word };
  }

  // Birthdays: "birthdays", "whose birthday is this week", "upcoming birthdays", "janmdin".
  if (/^(?:upcoming\s+|this week'?s?\s+|this month'?s?\s+)?(?:birthdays?|b'?days?)(?:\s+(?:this week|this month|coming up|list|kab hai|kiska hai))?$/.test(t)
    || /^(?:whose|who has a|who'?s|kiska|kis ka)\s+(?:birthday|bday|janmdin)\b/.test(t)
    || /^(?:janmdin|जन्मदिन)(?:\s+(?:list|kiska hai|किसका है))?$/.test(t)) {
    return { kind: "birthdays" };
  }

  // Family: "Sunita's family", "family of Sunita", "Sunita ki family", "Sunita ka parivar".
  const fam = t.match(/^(?:show\s+)?([a-z][a-z .]{1,40}?)(?:'s| ki| ka| ke)\s+(?:family|parivar)(?:\s+members?)?$/)
    ?? t.match(/^(?:show\s+)?(?:family|parivar)\s+(?:of|for)\s+([a-z][a-z .]{1,40})$/);
  // A name only (up to 3 words): "calculator for Ramesh's family" is the calculator, not this.
  const famName = fam?.[1].trim() ?? "";
  if (fam && famName.split(/\s+/).length <= 3 && !/\b(calculator|calculate|calc|cover|message|msg|policy|policies|plan|for|insurance|floater|health|show|my|the)\b/.test(famName)) {
    return { kind: "family", name: famName };
  }

  // Change the type of the policy we are on: "change type to motor", "this is a term policy",
  // "it's a travel policy", "make it life".
  const ct = t.match(/^(?:please\s+)?(?:change|set|switch|make)\s+(?:the\s+|its\s+|this\s+|it\s+)?(?:policy\s+)?(?:type\s+)?(?:to|as|into)\s+(?:an?\s+)?([a-z0-9 ]{2,25}?)(?:\s+(?:policy|insurance|type))?$/)
    ?? t.match(/^(?:this|it|that)(?:'s| is)\s+(?:an?\s+)?([a-z0-9 ]{2,25}?)\s+(?:policy|insurance)(?:,?\s+not\s+[a-z ]+)?$/)
    ?? t.match(/^(?:type|policy type)\s*(?:is|:)?\s+([a-z0-9 ]{2,25})$/);
  if (ct) {
    const to = typeWord(ct[1]);
    if (to) return { kind: "retype", to };
  }

  // Retry a failed check.
  if (/^(?:please\s+)?(?:retry|re-?try|try again|try it again|try that again|retry (?:it|this|that|the check|reading it))(?: please)?$/.test(t)) {
    return { kind: "retry" };
  }
  return null;
}

/* ── LIC plan directory (bot-only, synced shared/licPlans.ts) ── */

const STATUS: Record<LicPlan["status"], string> = {
  current: "still sold",
  withdrawn: "no longer sold",
  unsure: "may no longer be sold, please check with LIC",
};

export function licPlanReply(no: number): string {
  const p = getLicPlan(no);
  if (!p) return `I don't have LIC plan ${no} in my list. Please check the number on the policy bond.`;
  const lines = [`📘 LIC plan ${p.no}: ${b(p.name)}`, `${p.category}, ${STATUS[p.status]}.`];
  if (p.details) {
    const d = p.details;
    lines.push(`Type: ${d.type}`, `Sold: ${d.sold}`, `Policy term: ${d.term}`, `Premium paying term: ${d.premiumTerm}`, `Bonus: ${d.bonus}`, `Maturity: ${d.maturity}`);
  }
  const fam = licPlanFamily(p.no);
  if (fam.length) lines.push(`Same plan under other numbers: ${fam.map((f) => f.no).join(", ")}.`);
  return lines.join("\n");
}

/* ── Riders (bot-only, synced rider-data.ts) ── */

const MAX_RIDERS = 8;

export function ridersReply(x: { type: RiderType | null; company: string | null; word: string | null }, partners: string[] = []): string {
  let rows: RiderEntry[] = RIDERS_DATABASE;
  if (x.type) rows = rows.filter((r) => r.riderType === x.type);
  if (x.company) rows = rows.filter((r) => r.company === x.company);
  if (x.word) {
    const w = x.word.toLowerCase();
    rows = rows.filter((r) => r.riderName.toLowerCase().includes(w) || r.description.toLowerCase().includes(w) || r.company.toLowerCase().includes(w));
  }
  if (!x.type && !x.company && !x.word) {
    const types = Array.from(new Set(RIDERS_DATABASE.map((r) => r.riderType)));
    return `Which rider? For example: critical illness riders, room rent riders from Care, maternity riders.\nTypes I know: ${types.join(", ")}.`;
  }
  const what = [x.type ? x.type.toLowerCase() : null, x.company ? `from ${x.company}` : null, x.word ? `"${x.word}"` : null].filter(Boolean).join(" ");
  if (!rows.length) {
    if (x.company) {
      const has = Array.from(new Set(RIDERS_DATABASE.filter((r) => r.company === x.company).map((r) => r.riderType)));
      return `I don't have a ${x.type ? x.type.toLowerCase() : `"${x.word}"`} rider from ${x.company} in my list. ${x.company} riders I know: ${has.join(", ")}.`;
    }
    return `I couldn't find riders for ${what}. Try a rider type, for example: critical illness riders.`;
  }
  // The advisor's own insurers first, then must-haves, then the rest.
  const p = new Set(partners);
  rows = [...rows].sort((a, c) => Number(p.has(c.company)) - Number(p.has(a.company)) || Number(!!c.mustHave) - Number(!!a.mustHave));
  const shown = rows.slice(0, MAX_RIDERS);
  const lines = [`🧩 Riders ${what} (${rows.length}):`];
  for (const r of shown) {
    lines.push(`• ${b(r.riderName)}, ${r.company}${r.mustHave ? " (insurer's must-have)" : ""}: ${r.description.replace(/\s+/g, " ").slice(0, 140)}${r.description.length > 140 ? "..." : ""}`);
  }
  if (rows.length > shown.length) lines.push(`And ${rows.length - shown.length} more in the Rider Directory on the portal.`);
  lines.push("Riders change with each plan. Please confirm with the insurer before you advise.");
  return lines.join("\n");
}

/* ── LIC sheets (portal routes /api/lic/*) ── */

export type LicTotals = Record<"due" | "paid" | "notPaid" | "pastGrace" | "inGrace" | "notYetDue", { count: number; amount: number }>;

/** "2026-11" or "11/2026" -> "November 2026". */
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
export function monthName(period: string | null | undefined): string {
  const s = String(period || "");
  const iso = s.match(/^(\d{4})-(\d{2})/);
  const slash = s.match(/^(\d{1,2})\/(\d{4})$/);
  const [y, mo] = iso ? [iso[1], iso[2]] : slash ? [slash[2], slash[1]] : [null, null];
  const i = Number(mo) - 1;
  return y && i >= 0 && i < 12 ? `${MONTHS[i]} ${y}` : s;
}

const amt = (n: number) => inr(Math.round(n)) ?? `₹${Math.round(n)}`;

export function licTotalsLines(t: LicTotals): string[] {
  const out = [`Due: ${t.due.count} ${t.due.count === 1 ? "policy" : "policies"}, ${amt(t.due.amount)}`, `Paid: ${t.paid.count}, ${amt(t.paid.amount)}`, `Still to pay: ${t.notPaid.count}, ${amt(t.notPaid.amount)}`];
  if (t.pastGrace.count) out.push(`⚠️ Past grace period: ${t.pastGrace.count}, ${amt(t.pastGrace.amount)}`);
  if (t.inGrace.count) out.push(`In grace period: ${t.inGrace.count}, ${amt(t.inGrace.amount)}`);
  if (t.notYetDue.count) out.push(`Not due yet: ${t.notYetDue.count}, ${amt(t.notYetDue.amount)}`);
  return out;
}
