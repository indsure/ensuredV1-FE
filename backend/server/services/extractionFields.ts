/**
 * Field registry for the "data-entry" insurance lanes (motor / life / term /
 * travel / property, plus the commercial lines fire / marine /
 * contractor_all_risk). These types do NOT run the forensic audit pipeline — AI is used
 * only to OCR the document and read these flat fields, which the agent then
 * reviews/edits.
 *
 * IMPORTANT: keep this in sync with the frontend copy at
 *   frontend/client/src/lib/insuranceTypes.ts
 * (the review form + Excel export are driven by the same field list).
 */

import { HOLDER_CONTACT_RULE } from "../../../shared/holderDetails";
import { readField } from "../../../shared/readValues";

export type FieldType = "text" | "number" | "date" | "json";

/** Shared `clients` columns a field can also populate, so the unified
 *  My-Policies list + filters work without reading into `extracted_data`. */
export type SharedColumn =
  | "insurer"
  | "policy_name"
  | "expiry_date"
  | "sum_insured"
  | "policyholder_name";

export interface ExtractionField {
  key: string;
  label: string;
  type: FieldType;
  /** If set, this field's value is also copied into that top-level column. */
  shared?: SharedColumn;
}

/** The non-health types that use the OCR/data-entry lane. */
export const DATA_ENTRY_TYPES = [
  "motor",
  "life",
  "term",
  "travel",
  "property",
  "fire",
  "marine",
  "contractor_all_risk",
  // Anything that fits none of the above, or a policy the advisor cannot place.
  // Same flat read, plus the kind of insurance as the document names it.
  "other",
] as const;
export type DataEntryType = (typeof DATA_ENTRY_TYPES)[number];

export function isDataEntryType(type: string): type is DataEntryType {
  return (DATA_ENTRY_TYPES as readonly string[]).includes(type);
}

/**
 * Every insurance type an upload endpoint accepts: `health` (the forensic
 * audit lane) plus every data-entry lane above. Derived, never retyped.
 *
 * This exists because /api/agent/analyze carried its own hand-written set of
 * four — health, term, life, motor — while the upload page offered all nine.
 * The other five (travel, property, fire, marine, contractor_all_risk) missed
 * the set and fell through a `has(x) ? x : "health"` fallback, so they were
 * audited as health policies. A marine policy came back "Document does not
 * appear to be a readable health insurance policy", drawn against a
 * policy-check credit, on a screen that had just promised data entry and one
 * data-entry entry. The two lists were never wired together, so the second one
 * went stale the moment the first one grew.
 *
 * Keep in sync with the frontend registry at
 *   frontend/client/src/lib/insuranceTypes.ts
 * whose TYPE_META keys are exactly this list.
 */
export const SUPPORTED_INSURANCE_TYPES = ["health", ...DATA_ENTRY_TYPES] as const;
export type SupportedInsuranceType = (typeof SUPPORTED_INSURANCE_TYPES)[number];

export function isSupportedInsuranceType(type: string): type is SupportedInsuranceType {
  return (SUPPORTED_INSURANCE_TYPES as readonly string[]).includes(type);
}

export const EXTRACTION_FIELDS: Record<DataEntryType, ExtractionField[]> = {
  motor: [
    { key: "policyholder_name", label: "Policyholder name", type: "text", shared: "policyholder_name" },
    { key: "insurer", label: "Insurer", type: "text", shared: "insurer" },
    { key: "policy_number", label: "Policy number", type: "text" },
    { key: "plan_name", label: "Plan / product name", type: "text", shared: "policy_name" },
    { key: "vehicle_registration_no", label: "Vehicle registration no.", type: "text" },
    { key: "make_and_model", label: "Make & model", type: "text" },
    { key: "manufacturing_year", label: "Manufacturing year", type: "text" },
    { key: "engine_number", label: "Engine number", type: "text" },
    { key: "chassis_number", label: "Chassis number", type: "text" },
    { key: "idv", label: "IDV (sum insured)", type: "number", shared: "sum_insured" },
    { key: "ncb_percent", label: "No-claim bonus (%)", type: "number" },
    { key: "premium", label: "Premium", type: "number" },
    { key: "coverage_type", label: "Coverage type", type: "text" },
    { key: "policy_start_date", label: "Policy start date", type: "date" },
    { key: "policy_expiry_date", label: "Policy expiry date", type: "date", shared: "expiry_date" },
    // A bundled motor policy is two covers with two different end dates: own
    // damage runs a year, third party runs three (car) or five (two-wheeler).
    // Only one of them is the renewal an advisor sells against, and it is the
    // OD one. Capturing a single "policy expiry" left the model to pick, and it
    // picked inconsistently, so a bundled policy could be chased years late.
    { key: "od_expiry_date", label: "Own-damage (OD) cover end date", type: "date" },
    { key: "tp_expiry_date", label: "Third-party (TP) cover end date", type: "date" },
  ],
  life: [
    { key: "policyholder_name", label: "Policyholder / proposer", type: "text", shared: "policyholder_name" },
    { key: "life_assured_name", label: "Life assured", type: "text" },
    { key: "insurer", label: "Insurer", type: "text", shared: "insurer" },
    { key: "policy_number", label: "Policy number", type: "text" },
    { key: "plan_name", label: "Plan / product name", type: "text", shared: "policy_name" },
    { key: "sum_assured", label: "Sum assured", type: "number", shared: "sum_insured" },
    { key: "premium", label: "Premium", type: "number" },
    { key: "premium_frequency", label: "Premium frequency", type: "text" },
    { key: "policy_term_years", label: "Policy term (years)", type: "number" },
    { key: "premium_paying_term_years", label: "Premium paying term (years)", type: "number" },
    { key: "start_date", label: "Commencement date", type: "date" },
    { key: "next_premium_date", label: "Next premium due date", type: "date" },
    { key: "maturity_date", label: "Maturity date", type: "date", shared: "expiry_date" },
    { key: "plan_type", label: "Plan type (term / return of premium / endowment / money back / unit linked)", type: "text" },
    // A money-back or guaranteed-income plan pays the customer during the term
    // and states its maturity amount separately from the death cover. Without
    // these the schedule silently loses both.
    { key: "maturity_amount", label: "Maturity amount stated on the schedule", type: "number" },
    { key: "payout_amount", label: "Survival / income payout amount", type: "number" },
    { key: "payout_frequency", label: "Payout frequency (monthly / yearly)", type: "text" },
    { key: "payout_start_date", label: "First payout date", type: "date" },
    { key: "payout_end_date", label: "Last payout date", type: "date" },
    { key: "bonus_per_1000", label: "Declared bonus per ₹1,000 sum assured (if any)", type: "number" },
    { key: "fund_value", label: "Fund value (unit linked only)", type: "number" },
    { key: "fund_value_as_on", label: "Fund value as on (statement date)", type: "date" },
    { key: "age_at_entry", label: "Age when the policy started", type: "number" },
    { key: "illustrated_maturity_value", label: "Maturity value stated in the document's illustration", type: "number" },
    // Surrender-value evidence (lib/policyValue). Read only where the document
    // states them; absent stays absent. field_sources keeps the words each key
    // figure was read from, checked against the document text on extraction.
    { key: "uin", label: "Product UIN", type: "text" },
    { key: "issue_date", label: "Policy issue date", type: "date" },
    { key: "basic_sum_assured", label: "Basic sum assured", type: "number" },
    { key: "annualised_premium", label: "Annualised premium", type: "number" },
    { key: "premium_excluding_taxes", label: "Premium per instalment without taxes and riders", type: "number" },
    { key: "premium_due_schedule", label: "Premium due dates as stated", type: "text" },
    { key: "last_premium_due_date", label: "Due date of last premium", type: "date" },
    { key: "stated_paid_to_date", label: "Premiums paid up to (as stated)", type: "date" },
    { key: "policy_status_stated", label: "Policy status (as stated)", type: "text" },
    { key: "status_as_on", label: "Status as on", type: "date" },
    { key: "vested_bonus", label: "Bonus already added (vested)", type: "number" },
    { key: "vested_bonus_as_on", label: "Vested bonus as on", type: "date" },
    { key: "loan_outstanding", label: "Policy loan outstanding", type: "number" },
    { key: "loan_interest_accrued", label: "Loan interest due", type: "number" },
    { key: "loan_statement_date", label: "Loan statement date", type: "date" },
    { key: "field_sources", label: "Where key figures were read", type: "json" },
    { key: "policy_parameters", label: "Charges and assumptions", type: "json" },
    { key: "nominee_name", label: "Nominee", type: "text" },
  ],
  term: [
    { key: "policyholder_name", label: "Policyholder / proposer", type: "text", shared: "policyholder_name" },
    { key: "life_assured_name", label: "Life assured", type: "text" },
    { key: "insurer", label: "Insurer", type: "text", shared: "insurer" },
    { key: "policy_number", label: "Policy number", type: "text" },
    { key: "plan_name", label: "Plan / product name", type: "text", shared: "policy_name" },
    { key: "sum_assured", label: "Sum assured (cover)", type: "number", shared: "sum_insured" },
    { key: "premium", label: "Premium", type: "number" },
    { key: "premium_frequency", label: "Premium frequency", type: "text" },
    { key: "policy_term_years", label: "Policy term (years)", type: "number" },
    { key: "premium_paying_term_years", label: "Premium paying term (years)", type: "number" },
    { key: "cover_till_age", label: "Cover till age", type: "number" },
    { key: "start_date", label: "Commencement date", type: "date" },
    { key: "next_premium_date", label: "Next premium due date", type: "date" },
    { key: "cover_end_date", label: "Cover end date", type: "date", shared: "expiry_date" },
    { key: "plan_type", label: "Plan type (term / return of premium)", type: "text" },
    { key: "death_benefit_payout", label: "Death benefit payout (lump sum / income)", type: "text" },
    { key: "age_at_entry", label: "Age when the policy started", type: "number" },
    { key: "illustrated_maturity_value", label: "Maturity value stated in the document's illustration", type: "number" },
    // Evidence fields, read only where stated (see the life list).
    { key: "uin", label: "Product UIN", type: "text" },
    { key: "issue_date", label: "Policy issue date", type: "date" },
    { key: "annualised_premium", label: "Annualised premium", type: "number" },
    { key: "premium_due_schedule", label: "Premium due dates as stated", type: "text" },
    { key: "last_premium_due_date", label: "Due date of last premium", type: "date" },
    { key: "stated_paid_to_date", label: "Premiums paid up to (as stated)", type: "date" },
    { key: "policy_status_stated", label: "Policy status (as stated)", type: "text" },
    { key: "status_as_on", label: "Status as on", type: "date" },
    { key: "field_sources", label: "Where key figures were read", type: "json" },
    { key: "policy_parameters", label: "Charges and assumptions", type: "json" },
    { key: "nominee_name", label: "Nominee", type: "text" },
  ],
  travel: [
    { key: "policyholder_name", label: "Policyholder name", type: "text", shared: "policyholder_name" },
    { key: "insurer", label: "Insurer", type: "text", shared: "insurer" },
    { key: "policy_number", label: "Policy number", type: "text" },
    { key: "plan_name", label: "Plan / product name", type: "text", shared: "policy_name" },
    { key: "traveller_names", label: "Traveller(s)", type: "text" },
    { key: "destination", label: "Destination", type: "text" },
    { key: "geographical_scope", label: "Geographical scope", type: "text" },
    { key: "trip_start_date", label: "Trip start date", type: "date" },
    { key: "trip_end_date", label: "Trip end date", type: "date", shared: "expiry_date" },
    { key: "sum_insured", label: "Sum insured", type: "number", shared: "sum_insured" },
    { key: "premium", label: "Premium", type: "number" },
  ],
  property: [
    { key: "policyholder_name", label: "Policyholder name", type: "text", shared: "policyholder_name" },
    { key: "insurer", label: "Insurer", type: "text", shared: "insurer" },
    { key: "policy_number", label: "Policy number", type: "text" },
    { key: "plan_name", label: "Plan / product name", type: "text", shared: "policy_name" },
    { key: "property_address", label: "Property address", type: "text" },
    { key: "coverage_type", label: "Coverage type (structure/contents)", type: "text" },
    { key: "sum_insured", label: "Sum insured", type: "number", shared: "sum_insured" },
    { key: "structure_sum_insured", label: "Structure sum insured", type: "number" },
    { key: "contents_sum_insured", label: "Contents sum insured", type: "number" },
    { key: "premium", label: "Premium", type: "number" },
    { key: "policy_start_date", label: "Policy start date", type: "date" },
    { key: "policy_expiry_date", label: "Policy expiry date", type: "date", shared: "expiry_date" },
  ],
  fire: [
    { key: "policyholder_name", label: "Insured name", type: "text", shared: "policyholder_name" },
    { key: "insurer", label: "Insurer", type: "text", shared: "insurer" },
    { key: "policy_number", label: "Policy number", type: "text" },
    { key: "plan_name", label: "Plan / product name", type: "text", shared: "policy_name" },
    { key: "risk_location", label: "Risk location / address", type: "text" },
    { key: "occupancy", label: "Occupancy / nature of business", type: "text" },
    { key: "building_sum_insured", label: "Building sum insured", type: "number" },
    { key: "plant_machinery_sum_insured", label: "Plant & machinery sum insured", type: "number" },
    { key: "stock_sum_insured", label: "Stock sum insured", type: "number" },
    { key: "sum_insured", label: "Total sum insured", type: "number", shared: "sum_insured" },
    { key: "valuation_basis", label: "Basis of valuation (reinstatement / market value)", type: "text" },
    { key: "add_on_covers", label: "Add-on covers", type: "text" },
    { key: "premium", label: "Premium", type: "number" },
    { key: "policy_start_date", label: "Policy start date", type: "date" },
    { key: "policy_expiry_date", label: "Policy expiry date", type: "date", shared: "expiry_date" },
  ],
  marine: [
    { key: "policyholder_name", label: "Insured name", type: "text", shared: "policyholder_name" },
    { key: "insurer", label: "Insurer", type: "text", shared: "insurer" },
    { key: "policy_number", label: "Policy / certificate number", type: "text" },
    { key: "plan_name", label: "Policy type (open / specific voyage)", type: "text", shared: "policy_name" },
    { key: "cover_clauses", label: "Cover clauses (ICC A / B / C)", type: "text" },
    { key: "goods_description", label: "Goods / commodity insured", type: "text" },
    { key: "transit_mode", label: "Mode of transit (sea / air / road / rail)", type: "text" },
    { key: "transit_from", label: "Transit from", type: "text" },
    { key: "transit_to", label: "Transit to", type: "text" },
    { key: "sum_insured", label: "Sum insured", type: "number", shared: "sum_insured" },
    { key: "per_sending_limit", label: "Limit per sending / per bottom", type: "number" },
    { key: "valuation_basis", label: "Basis of valuation", type: "text" },
    { key: "premium", label: "Premium", type: "number" },
    { key: "policy_start_date", label: "Policy start date", type: "date" },
    { key: "policy_expiry_date", label: "Policy expiry date", type: "date", shared: "expiry_date" },
  ],
  contractor_all_risk: [
    { key: "policyholder_name", label: "Insured (principal / contractor)", type: "text", shared: "policyholder_name" },
    { key: "insurer", label: "Insurer", type: "text", shared: "insurer" },
    { key: "policy_number", label: "Policy number", type: "text" },
    { key: "plan_name", label: "Plan / product name", type: "text", shared: "policy_name" },
    { key: "project_name", label: "Project / contract name", type: "text" },
    { key: "project_site", label: "Project site address", type: "text" },
    { key: "contract_value", label: "Contract value / sum insured", type: "number", shared: "sum_insured" },
    { key: "material_damage_sum_insured", label: "Section I — material damage sum insured", type: "number" },
    { key: "third_party_liability_limit", label: "Section II — third-party liability limit", type: "number" },
    { key: "deductible", label: "Deductible / excess", type: "number" },
    { key: "premium", label: "Premium", type: "number" },
    { key: "project_start_date", label: "Project start date", type: "date" },
    { key: "project_completion_date", label: "Project completion date", type: "date", shared: "expiry_date" },
    { key: "maintenance_period_months", label: "Maintenance period (months)", type: "number" },
  ],  other: [
    { key: "policyholder_name", label: "Policyholder / insured name", type: "text", shared: "policyholder_name" },
    { key: "insurer", label: "Insurer", type: "text", shared: "insurer" },
    { key: "policy_number", label: "Policy number", type: "text" },
    { key: "policy_type_stated", label: "Type of insurance (as written)", type: "text" },
    { key: "plan_name", label: "Plan / product name", type: "text", shared: "policy_name" },
    { key: "sum_insured", label: "Sum insured", type: "number", shared: "sum_insured" },
    { key: "premium", label: "Premium", type: "number" },
    { key: "policy_start_date", label: "Policy start date", type: "date" },
    { key: "policy_expiry_date", label: "Policy expiry date", type: "date", shared: "expiry_date" },
  ],
};

/** Human-readable name for the prompt — the raw key reads badly for the
 *  commercial lines ("contractor_all_risk insurance"). */
const TYPE_PROMPT_NAME: Record<DataEntryType, string> = {
  motor: "motor",
  life: "life",
  term: "term life",
  travel: "travel",
  property: "property / home",
  fire: "fire (standard fire & special perils / Bharat commercial fire)",
  marine: "marine cargo",
  contractor_all_risk: "contractor's all risk (CAR)",
  other: "general (the advisor did not say which kind; it can be any kind of)",
};

/** Build the strict, type-specific OCR/extraction prompt. */
export function buildExtractionPrompt(type: DataEntryType): string {
  const fields = EXTRACTION_FIELDS[type];
  const lines = fields
    .map((f) => {
      const hint =
        f.type === "date"
          ? " (date, format YYYY-MM-DD)"
          : f.type === "number"
          ? " (number only — no currency symbols, commas, or units)"
          : "";
      return `  "${f.key}": <${f.label}${hint}>`;
    })
    .join(",\n");

  const hasOdTp = fields.some((f) => f.key === "od_expiry_date");
  const odTpRule = hasOdTp
    ? `
- "od_expiry_date" and "tp_expiry_date": an Indian motor policy may be a BUNDLED or LONG-TERM policy covering own damage (OD) and third party (TP) for DIFFERENT periods - typically OD for 1 year and TP for 3 years (private car) or 5 years (two-wheeler). Read BOTH end dates separately when the document states two periods. If the policy is a single package where both covers end on the same day, put that same date in both. If it is a standalone TP-only or OD-only policy, fill the one it covers and use null for the other. Never copy one into the other as a guess.`
    : "";

  const hasNextPremium = fields.some((f) => f.key === "next_premium_date");
  /* The next premium date used to be WORKED OUT here: the model was told to
     roll the recurring due date forward past today. That produced a date that
     looked read from the document and quietly implied every earlier premium
     had been paid. Now it is read only where the document states one, and the
     schedule itself is extracted so code can work out due dates openly. */
  const nextPremiumRule = hasNextPremium
    ? `
- "next_premium_date": only an upcoming due date the document explicitly states as the next premium due. Do NOT calculate one from a recurring schedule, and do not assume any premium has been paid. If none is stated, use null.
- "premium": the amount paid at each instalment, exactly as stated. "annualised_premium": the yearly total, only if stated separately. Never multiply or divide one to get the other.`
    : "";

  const hasEvidence = fields.some((f) => f.key === "field_sources");
  const evidenceRule = hasEvidence
    ? `
- "premium_due_schedule": the premium due dates as written (e.g. "21 June every year"). "last_premium_due_date": the stated due date of the last premium.
- "stated_paid_to_date", "policy_status_stated", "status_as_on", "vested_bonus", "vested_bonus_as_on", "loan_outstanding", "loan_interest_accrued", "loan_statement_date": only if the document (for example a premium receipt, bonus statement or loan statement) states them. A policy schedule issued at the start does not tell you later payments; use null.
- "basic_sum_assured": the basic sum assured if the document states it separately from the death benefit; otherwise null. Never copy the death benefit into it.
- "premium_excluding_taxes": the instalment premium before GST, rider premiums and extra loadings, only if stated.
- "uin": the product's UIN as printed (e.g. "512N123V01"), otherwise null.
- "field_sources": an object. For each of premium, premium_excluding_taxes, sum_assured, basic_sum_assured, maturity_amount, policy_term_years, premium_paying_term_years, start_date, uin, vested_bonus, loan_outstanding, stated_paid_to_date and policy_status_stated that you filled, add "<key>": {"excerpt": "<the exact words from the document the value was read from, at most 200 characters>", "page": <page number if printed, else null>}. Copy the words exactly; do not paraphrase.`
    : "";

  const otherRule =
    type === "other"
      ? `
- "policy_type_stated": the kind of insurance exactly as the document names it (for example "Personal Accident", "Shopkeeper's Package", "Public Liability"). Copy the document's own words. If the document does not name it, use null; do not work it out from the cover.`
      : "";

  /* Life and term also read the customer's own DOB / mobile / email. These keys are NOT in
     EXTRACTION_FIELDS on purpose: extractStructuredData moves them into clients.holder_details,
     so they never reach extracted_data (Excel export, share link, bot, review form). */
  const readsHolder = type === "life" || type === "term";
  const holderLines = readsHolder
    ? `,
  "proposer_dob": <Policyholder / proposer date of birth (date, format YYYY-MM-DD)>,
  "life_assured_dob": <Life assured date of birth (date, format YYYY-MM-DD)>,
  "proposer_mobile": <Policyholder's own mobile number>,
  "proposer_email": <Policyholder's own email>`
    : "";
  const holderRule = readsHolder
    ? `
- "proposer_dob", "life_assured_dob", "proposer_mobile", "proposer_email": ${HOLDER_CONTACT_RULE}`
    : "";

  return `You are an insurance policy data-entry assistant for ${TYPE_PROMPT_NAME[type]} insurance.
Read the provided policy document text and extract ONLY the fields below.
Return STRICTLY a single JSON object with EXACTLY these keys and nothing else:

{
${lines}${holderLines}
}

Rules:
- Use null for any field not clearly stated in the document. Do NOT guess or infer.
- Dates must be formatted as YYYY-MM-DD.
- Numeric fields must contain a plain number (e.g. 500000), no currency symbols, commas, or words.${odTpRule}${nextPremiumRule}${evidenceRule}${otherRule}${holderRule}
- Do NOT add extra keys, comments, or markdown. Return only the raw JSON object.`;
}

/**
 * Merge an incoming edit into the stored `extracted_data` blob.
 *
 * The save endpoint used to write the request body over the column wholesale,
 * and the review form builds its body from the non-`json` fields only
 * (a text input would stringify an object and destroy it on the next save).
 * Between the two, every `json` field was deleted the first time an agent
 * corrected a typo: a life or term policy lost `policy_parameters`, which is
 * the blob the policy-value chart reads, and the chart went blank with no
 * error anywhere. The form never sent that key, so nothing looked wrong.
 *
 * Shallow by design. A key present in the patch wins, including an explicit
 * null (that is how the form clears a field). A key absent from the patch
 * survives. Keys are never removed.
 */
export function mergeExtractedData(
  existing: Record<string, any> | null | undefined,
  patch: Record<string, any>
): Record<string, any> {
  return { ...(existing ?? {}), ...patch };
}

/**
 * Map an extracted data object to the shared top-level `clients` columns,
 * so the unified policy list + filters work. Returns only the columns that
 * have a non-empty value.
 */
export function deriveSharedColumns(
  type: string,
  data: Record<string, any> | null | undefined
): Partial<Record<SharedColumn, any>> {
  const out: Partial<Record<SharedColumn, any>> = {};
  if (!data || !isDataEntryType(type)) return out;
  /* expiry_date and sum_insured are a real date and a real number in Postgres,
     so one value it cannot read fails the whole save, and it reads 12/03/2026
     as 3 December. Motor, term and life go through the same reader the
     document does; what it cannot read is left out of the column. */
  const careful = type === "motor" || type === "life" || type === "term";
  for (const f of EXTRACTION_FIELDS[type]) {
    if (!f.shared) continue;
    const raw = careful ? readField(f.key, f.type, data[f.key]).value : data[f.key];
    if (raw === null || raw === undefined || raw === "") continue;
    out[f.shared] = raw;
  }

  /* Motor renews on the own-damage date, not the third-party one.
     `clients.expiry_date` is the single date every renewal surface reads, and
     on a bundled policy the two covers end years apart: OD after a year, TP
     after three (car) or five (two-wheeler). Chasing the TP date means chasing
     a renewal that is not due, and missing the one that is, which for an
     advisor is a lost commission rather than a cosmetic slip.

     This is a deliberate override rather than a `shared` mapping on the field,
     because two fields cannot both claim one column and the fallback order
     matters: OD when we read it, otherwise whatever the single policy expiry
     said. A document with no OD date, and every row written before this change,
     therefore behaves exactly as it did. */
  if (type === "motor") {
    const od = readField("od_expiry_date", "date", data.od_expiry_date).value;
    if (od !== null) out.expiry_date = od;
  }

  return out;
}
