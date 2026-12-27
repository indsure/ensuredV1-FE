/**
 * Which boxes on a motor, term or life policy the advisor should check.
 *
 * Worked out from what is stored each time the page opens. Nothing is written,
 * so policies read before this file existed are marked too, without being
 * changed.
 *
 * A flag is a request to look, not a statement that the value is wrong. It says
 * why, in one of five ways:
 *
 *  - unread        the document has something here we could not turn into a value
 *  - missing       a field every such policy has, and we did not find it
 *  - unlikely      an amount too small to be real (0, or 0.5 from the old cleaner)
 *  - before_start  an end date that is not after the start date
 *  - not_confirmed the words the reader quoted are not in the document, or do
 *                  not contain the value (term and life only for now)
 */

import { compareIso, parseIsoDate } from "./policyNumbers";
import { LIC_PLANS } from "./licPlans";
import { ADD_ON_FINDINGS_KEY } from "./motorAddOns";
import { readOwnDamage } from "./motorScore";
import { originalWords, type ReadKind } from "./readValues";

export type CheckReason = "unread" | "missing" | "unlikely" | "before_start" | "not_confirmed";

type Data = Record<string, any>;

const LIFE_AND_TERM = [
  "policyholder_name", "life_assured_name", "insurer", "policy_number", "plan_name", "sum_assured", "premium",
  "premium_frequency", "policy_term_years", "premium_paying_term_years", "start_date",
];

const REQUIRED: Record<string, string[]> = {
  motor: [
    "policyholder_name", "insurer", "policy_number", "vehicle_registration_no", "make_and_model", "idv", "premium",
    "coverage_type", "policy_start_date", "policy_expiry_date",
  ],
  term: [...LIFE_AND_TERM, "cover_end_date"],
  life: [...LIFE_AND_TERM, "maturity_date"],
};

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

/** Third party only: the policy covers no damage to the vehicle, so it has no IDV. */
export function isThirdPartyOnly(data: Data): boolean {
  const own = readOwnDamage(data[ADD_ON_FINDINGS_KEY], data.coverage_type);
  if (own !== "unknown") return own === "not_covered";
  return /third[\s-]*party|\btp\b|\bact\b|liability/i.test(words(data.coverage_type));
}

/** One premium, paid once: no paying term and no frequency to ask for. */
export function isSinglePremium(data: Data): boolean {
  return /\bsingle\b|one[\s-]?time|lump[\s-]?sum/i.test(words(data.premium_frequency, data._unparsed?.premium_paying_term_years))
    || /\bsingle[\s-]*(?:premium|pay)/i.test(words(data.plan_name, data.plan_type));
}

/** Cover for life: no policy term in years and no end date to ask for. */
export function isWholeLife(data: Data): boolean {
  const u = data._unparsed ?? {};
  return /whole[\s-]*(?:of[\s-]*)?life/i.test(words(data.plan_name, data.plan_type))
    || /whole[\s-]*(?:of[\s-]*)?life|life[\s-]*(?:long|time)/i.test(words(u.policy_term_years, u.cover_till_age, u.maturity_date, u.cover_end_date))
    || (typeof data.cover_till_age === "number" && data.cover_till_age >= 99);
}

const LIC_WHOLE_LIFE = LIC_PLANS.filter((p) => p.category === "Whole Life").map((p) => p.name.toLowerCase());

/**
 * Required fields this policy may leave off its schedule. A blank is fine; a
 * value that is there is still checked.
 *  - LIC's whole-life plans whose name does not say so. A Jeevan Tarang bond
 *    prints no policy term and no maturity date.
 *  - A bundled motor policy prints one end date per cover and no single one.
 */
function mayBeBlank(type: string, data: Data): string[] {
  if (type === "motor") return blank(data.od_expiry_date) || blank(data.tp_expiry_date) ? [] : ["policy_expiry_date"];
  const plan = words(data.plan_name).toLowerCase();
  return LIC_WHOLE_LIFE.some((name) => plan.includes(name)) ? ["policy_term_years", "maturity_date", "cover_end_date"] : [];
}

/** Fields this kind of policy does not have, so neither a gap nor odd words there need a look. */
function notExpected(type: string, data: Data): Set<string> {
  const out = new Set<string>();
  if (type === "motor") {
    if (isThirdPartyOnly(data)) out.add("idv");
    return out;
  }
  if (isSinglePremium(data)) for (const k of ["premium_paying_term_years", "premium_frequency"]) out.add(k);
  if (isWholeLife(data)) for (const k of ["policy_term_years", "cover_till_age", "maturity_date", "cover_end_date"]) out.add(k);
  return out;
}

/** The fields to check, each with the reason. Empty for policies typed in by hand. */
export function fieldsToCheck(
  type: string, fields: { key: string; type: ReadKind }[], data: Data | null | undefined
): Record<string, CheckReason> {
  const out: Record<string, CheckReason> = {};
  const required = REQUIRED[type];
  if (!required || !data || data.__by_hand === true) return out;

  const skip = notExpected(type, data);
  const optional = mayBeBlank(type, data);
  const edited = new Set<string>(Array.isArray(data._edited) ? data._edited : []);
  const start = parseIsoDate(data[ENDS_AFTER[type].start]);

  for (const f of fields) {
    if (f.type === "json" || skip.has(f.key)) continue;
    const v = data[f.key];
    if (originalWords(f.key, f.type, data) !== null) { out[f.key] = "unread"; continue; }
    if (blank(v)) {
      if (required.includes(f.key) && !optional.includes(f.key)) out[f.key] = "missing";
      continue;
    }
    if (edited.has(f.key)) continue; // the advisor has already looked at this one
    if (tooSmall(f.key, v)) { out[f.key] = "unlikely"; continue; }
    const end = ENDS_AFTER[type].ends.includes(f.key) ? parseIsoDate(v) : null;
    if (end?.ok && start.ok && compareIso(end.value, start.value) <= 0) { out[f.key] = "before_start"; continue; }
    const source = data.field_sources?.[f.key];
    if (source && (source.inText === false || source.valueInExcerpt === false)) out[f.key] = "not_confirmed";
  }
  return out;
}
