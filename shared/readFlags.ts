/**
 * Which boxes on a motor, term or life policy the advisor should check.
 *
 * Worked out from what is stored each time the page opens. Nothing is written,
 * so policies read before this file existed are marked too, without being
 * changed.
 *
 * A flag is a request to look, not a statement that the value is wrong. It says
 * why, in one of these ways:
 *
 *  - unread        the document has something here we could not turn into a value
 *  - missing       a field this kind of policy has, and we did not find it
 *  - unlikely      an amount too small to be real (0, or 0.5 from the old cleaner)
 *  - before_start  an end date that is not after the start date
 *  - not_confirmed the words the reader quoted are not in the document, or do
 *                  not contain the value (term and life), or the second look at
 *                  the document text did not find it (motor and term, textCheck)
 *  - letters       a chassis number with a letter chassis numbers never have
 *  - bonus         a no-claim bonus that is not one of the usual steps
 *
 * A field the policy has but its document does not print is not a flag: there is
 * nothing to check. `notPrinted` lists those, and the page says so plainly. The
 * value is never worked out for the advisor.
 */

import { compareIso, daysBetweenIso, parseIsoDate } from "./policyNumbers";
import { LIC_PLANS, suggestBenefitKind } from "./licPlans";
import { ADD_ON_FINDINGS_KEY } from "./motorAddOns";
import { readOwnDamage } from "./motorScore";
import { amountIsIn, originalWords, type ReadKind } from "./readValues";
import { DOUBTS_KEY } from "./textCheck";

export type CheckReason = "unread" | "missing" | "unlikely" | "before_start" | "not_confirmed" | "letters" | "bonus";

/** A full chassis number has 17 characters and never the letters I, O or Q: a scan's 1 or 0 was misread. */
const oddChassis = (v: unknown): boolean => {
  const s = String(v ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  return s.length === 17 && /[IOQ]/.test(s);
};
/** The no-claim bonus steps in the Indian motor tariff. */
const BONUS_STEPS = [0, 20, 25, 35, 45, 50];

type Data = Record<string, any>;
type Field = { key: string; type: ReadKind };

/** Required fields whose label was nowhere in the document. Written at read time. */
export const NOT_PRINTED_KEY = "_not_printed";

/** No vehicle or sum assured is worth less than this, and no premium is this small. */
const LEAST: Record<string, number> = { idv: 1000, sum_assured: 1000, premium: 10 };

export const tooSmall = (key: string, value: unknown): boolean => key in LEAST && Number(value) < LEAST[key];

const ENDS_AFTER: Record<string, { start: string; ends: string[] }> = {
  motor: { start: "policy_start_date", ends: ["policy_expiry_date", "od_expiry_date", "tp_expiry_date"] },
  term: { start: "start_date", ends: ["cover_end_date"] },
  life: { start: "start_date", ends: ["maturity_date"] },
};

const blank = (v: unknown) => v === null || v === undefined || v === "";
const words = (...parts: unknown[]) => parts.filter((p) => typeof p === "string").join(" | ");

/* ── What kind of policy it is ───────────────────────────────────────────── */

/** Third party only: the policy covers no damage to the vehicle, so it has no IDV. */
export function isThirdPartyOnly(data: Data): boolean {
  const own = readOwnDamage(data[ADD_ON_FINDINGS_KEY], data.coverage_type);
  if (own !== "unknown") return own === "not_covered";
  return /third[\s-]*party|\btp\b|\bact\b|liability/i.test(words(data.coverage_type));
}

/**
 * Own damage and third party ending on different days. The renewal is the
 * own-damage one, so without that date a policy can be chased years late: one
 * scooter policy was saved as ending in the year its third-party cover does.
 */
function endDatesNeeded(data: Data): string[] {
  if (isThirdPartyOnly(data)) return [];
  if (/\bbundl/i.test(words(data.coverage_type, data.plan_name))) return ["od_expiry_date", "tp_expiry_date"];
  const start = parseIsoDate(data.policy_start_date);
  const end = parseIsoDate(data.policy_expiry_date);
  return start.ok && end.ok && daysBetweenIso(start.value, end.value) > 400 ? ["od_expiry_date"] : [];
}

/** One premium, paid once: no paying term and no frequency to ask for. */
export function isSinglePremium(data: Data): boolean {
  return /\bsingle\b|one[\s-]?time|lump[\s-]?sum/i.test(words(data.premium_frequency, data._unparsed?.premium_paying_term_years))
    || /\bsingle[\s-]*(?:premium|pay)/i.test(words(data.plan_name, data.plan_type));
}

/** Cover for life, said in words: no policy term in years and no end date to ask for. */
export function isWholeLife(data: Data): boolean {
  const u = data._unparsed ?? {};
  return /whole[\s-]*(?:of[\s-]*)?life/i.test(words(data.plan_name, data.plan_type))
    || /whole[\s-]*(?:of[\s-]*)?life|life[\s-]*(?:long|time)/i.test(words(u.policy_term_years, u.cover_till_age, u.maturity_date, u.cover_end_date))
    || (typeof data.cover_till_age === "number" && data.cover_till_age >= 99);
}

const plainName = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const licNames = (nos: (p: (typeof LIC_PLANS)[number]) => boolean) => LIC_PLANS.filter(nos).map((p) => plainName(p.name));
const LIC_WHOLE_LIFE = licNames((p) => p.category === "Whole Life");
const LIC_PENSION = licNames((p) => p.category === "Pension" || suggestBenefitKind(p.no) === "pension");
const isOneOf = (names: string[], data: Data) => {
  const plan = ` ${plainName(words(data.plan_name))} `;
  return names.some((n) => plan.includes(` ${n} `));
};

/** LIC whole-life plans whose name does not say so. A Jeevan Tarang bond prints no term and no maturity date. */
const isLicWholeLife = (data: Data) => isOneOf(LIC_WHOLE_LIFE, data);

/** Pension or annuity: it pays an income, so it has no sum assured and no maturity date. */
export function isPension(data: Data): boolean {
  const said = words(data.plan_name, data.plan_type);
  return (/\bpension\b|\bannuit|\bretire/i.test(said) && !/endowment/i.test(said)) || isOneOf(LIC_PENSION, data);
}

/* ── Which fields it must have ───────────────────────────────────────────── */

const HOLDER = ["policyholder_name", "insurer", "policy_number"];
const LIFE_BASE = [...HOLDER, "life_assured_name", "plan_name", "premium", "start_date"];
const TERM_AND_END = ["policy_term_years", "cover_end_date", "maturity_date"];

/** The fields this policy must have, by its plan type. A key the type has no box for is ignored. */
export function requiredFields(type: string, data: Data): string[] {
  if (type === "motor") {
    const out = [...HOLDER, "vehicle_registration_no", "make_and_model", "premium", "coverage_type", "policy_start_date"];
    if (!isThirdPartyOnly(data)) out.push("idv");
    // A bundled policy prints one end date per cover and no single one.
    if (blank(data.od_expiry_date) || blank(data.tp_expiry_date)) out.push("policy_expiry_date");
    out.push(...endDatesNeeded(data));
    return out;
  }
  if (type !== "term" && type !== "life") return [];
  if (type === "life" && isPension(data)) return LIFE_BASE;
  const out = [...LIFE_BASE, "sum_assured"];
  if (!isSinglePremium(data)) out.push("premium_frequency", "premium_paying_term_years");
  if (!isWholeLife(data) && !isLicWholeLife(data)) out.push(...TERM_AND_END);
  return out;
}

/** Fields where even odd words are fine, because this kind of policy has no such value: "Whole life" as the term. */
function noSuchValue(type: string, data: Data): string[] {
  if (type === "motor") return isThirdPartyOnly(data) ? ["idv"] : [];
  const pension = type === "life" && isPension(data);
  return [
    ...(isSinglePremium(data) ? ["premium_paying_term_years", "premium_frequency"] : []),
    ...(isWholeLife(data) || pension ? [...TERM_AND_END, "cover_till_age"] : []),
    ...(pension ? ["sum_assured", "premium_paying_term_years"] : []),
  ];
}

/* ── Which of them the document does not print ───────────────────────────── */

/** LIC's old Jeevan Anand bond (plan 149) prints the date of last payment and no maturity date. */
const isOldJeevanAnand = (data: Data) => {
  const plan = plainName(words(data.plan_name));
  return /\bjeevan anand\b/.test(plan) && !/\bnew jeevan anand\b/.test(plan);
};

/** How each field is labelled, with the spaces taken out: PDF text often splits words. */
const LABELS: Record<string, RegExp> = {
  maturity_date: /matur|expir|vesting|enddate|dateofcompletion|परिपक्व|पूर्णावधि/,
  cover_end_date: /matur|expir|cessation|enddate|cover(?:age)?(?:till|until|upto|end)|valid(?:till|until|upto)|परिपक्व/,
  premium_paying_term_years: /pay(?:ing|ment)(?:term|period)|limitedpay|premiumterm|भुगतानअवधि/,
};

/**
 * Required fields left blank whose label is nowhere in the document text. Known
 * only while the document is being read, so the reader's caller stores the
 * answer. If the label is there, the field stays a "Please check".
 */
export function labelsNotInText(type: string, data: Data, text: string): string[] {
  const t = String(text ?? "").toLowerCase().replace(/\s+/g, "");
  if (t.length < 200) return [];
  const need = requiredFields(type, data);
  return Object.keys(LABELS).filter((k) => k in data && need.includes(k) && blank(data[k]) && blank(data._unparsed?.[k]) && !LABELS[k].test(t));
}

/** Fields this policy has but its document does not print. Said plainly, not flagged, never worked out. */
export function notPrinted(type: string, fields: Field[], data: Data | null | undefined): string[] {
  if (!data || data.__by_hand === true) return [];
  const need = requiredFields(type, data);
  const noted: unknown[] = Array.isArray(data[NOT_PRINTED_KEY]) ? data[NOT_PRINTED_KEY] : [];
  return fields.map((f) => f.key).filter((k) => need.includes(k) && blank(data[k]) && blank(data._unparsed?.[k])
    && (noted.includes(k) || (type === "life" && k === "maturity_date" && isOldJeevanAnand(data))));
}

/* ── The flags ───────────────────────────────────────────────────────────── */

/** The fields to check, each with the reason. Empty for policies typed in by hand. */
export function fieldsToCheck(type: string, fields: Field[], data: Data | null | undefined): Record<string, CheckReason> {
  const out: Record<string, CheckReason> = {};
  if (!(type in ENDS_AFTER) || !data || data.__by_hand === true) return out;

  const required = requiredFields(type, data);
  const skip = noSuchValue(type, data);
  const absent = notPrinted(type, fields, data);
  const edited = new Set<string>(Array.isArray(data._edited) ? data._edited : []);
  const start = parseIsoDate(data[ENDS_AFTER[type].start]);
  const doubts: Record<string, unknown> = data[DOUBTS_KEY] && typeof data[DOUBTS_KEY] === "object" ? data[DOUBTS_KEY] : {};

  for (const f of fields) {
    if (f.type === "json") continue;
    const v = data[f.key];
    if (originalWords(f.key, f.type, data) !== null) { if (!skip.includes(f.key)) out[f.key] = "unread"; continue; }
    if (blank(v)) {
      if ((required.includes(f.key) && !absent.includes(f.key)) || (doubts[f.key] === "missing" && !edited.has(f.key))) out[f.key] = "missing";
      continue;
    }
    if (edited.has(f.key)) continue; // the advisor has already looked at this one
    if (tooSmall(f.key, v)) { if (!skip.includes(f.key)) out[f.key] = "unlikely"; continue; }
    const end = ENDS_AFTER[type].ends.includes(f.key) ? parseIsoDate(v) : null;
    if (end?.ok && start.ok && compareIso(end.value, start.value) <= 0) { out[f.key] = "before_start"; continue; }
    const source = data.field_sources?.[f.key];
    // The stored answer can be wrong for amounts with paise, so the words are looked at again.
    const shown = source?.valueInExcerpt !== false || amountIsIn(source.excerpt, v);
    if (source && (source.inText === false || !shown)) { out[f.key] = "not_confirmed"; continue; }
    if (type === "motor" && f.key === "chassis_number" && oddChassis(v)) { out[f.key] = "letters"; continue; }
    if (type === "motor" && f.key === "ncb_percent" && !BONUS_STEPS.includes(Number(v))) { out[f.key] = "bonus"; continue; }
    if (doubts[f.key] === "not_confirmed") out[f.key] = "not_confirmed";
  }
  return out;
}
