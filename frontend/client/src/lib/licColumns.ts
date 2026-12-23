// Column names for LIC policies in Excel: the template agents fill in, the "LIC" sheet our export
// writes, and the words the importer reads. One place, so export -> fill in -> import keeps working.
// Pure: no imports, so backend tests can load it. Plan: docs/plans/2026-12-17-lic-hand-entry-excel.md

export type LicMode = "Y" | "H" | "Q" | "M" | "S";

/** How the export and the template write the premium frequency. */
export const LIC_MODE_WORDS: Record<LicMode, string> = {
  Y: "Yearly", H: "Half-yearly", Q: "Quarterly", M: "Monthly", S: "Single premium",
};

/** Headers our Excel export writes on its LIC sheet (lib/exportPolicies.ts licFullRow). */
export const LIC_EXPORT = {
  name: "Customer",
  policyNo: "Policy number",
  plan: "Plan",
  mode: "Pays",
  premium: "Premium (each instalment)",
  term: "Policy term (years)",
  commencement: "Commencement date",
  payingTerm: "Premium paying term",
  sumAssured: "Sum assured",
  maturity: "Maturity date",
  dob: "Date of birth",
  nominee: "Nominee",
  nomineeRelation: "Nominee relation",
  source: "Details from",
} as const;

/**
 * Extra export columns for what a policy pays (2026-12-21). They go out but are not read back in,
 * so none may equal a word in LIC_HEADER_WORDS below (licBenefits.test.ts checks).
 */
export const LIC_EXPORT_PAYS = {
  kind: "What it pays",
  amount: "Amount paid each time",
  every: "How often it is paid",
  start: "First payment date",
  until: "Paid until",
  death: "Amount on death",
  atMaturity: "Amount at maturity",
  state: "Policy status",
} as const;

/** The template's headers, in order. Starred ones must be filled in. */
export const LIC_TEMPLATE_HEADERS = [
  "Policy number*", "Name*", "Plan", "Policy term (years)", "Premium paying term", "Pays",
  "Premium (each instalment)", "Sum assured", "Commencement date", "Maturity date", "Date of birth",
  "Nominee", "Nominee relation",
] as const;

/** Lowercase, letters and digits only. "Policy No." and "POLICY_NO" both become "policyno". */
export const normHeader = (s: unknown) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");

export type ImportField =
  | "policyNo" | "holderName" | "planNo" | "planTerm" | "term" | "payingTerm" | "mode" | "premium"
  | "sumAssured" | "commencement" | "maturity" | "dob" | "nomineeName" | "nomineeRelation";

/**
 * Header words per field, matched EXACTLY after normHeader (never "contains": "Premium paying
 * term" must not count as Premium, "Nominee name" must not count as Name). Within a field the
 * first word found in the sheet wins, so the more specific words come first.
 */
export const LIC_HEADER_WORDS: Record<ImportField, string[]> = {
  policyNo: ["policynumber", "policyno", "polno", "policynum", "policyid", "policynos", "policy"],
  holderName: [
    "name", "customer", "customername", "policyholder", "policyholdername", "holdername", "holder",
    "nameofpolicyholder", "lifeassured", "lifeassuredname", "nameofassured", "nameofthelifeassured",
    "assuredname", "laname", "clientname", "client", "fullname", "insuredname",
  ],
  planNo: ["plan", "planno", "plannumber", "plancode", "table", "tableno", "pln", "planpolicy", "planname"],
  planTerm: ["plnterm", "plntm", "planterm", "plantm", "tableterm", "plntmppt", "plantermppt", "tabletermppt", "pltm"],
  term: ["policytermyears", "policyterm", "term", "termyears", "tm", "polterm"],
  payingTerm: ["premiumpayingterm", "premiumpayingtermyears", "payingterm", "ppt", "premterm"],
  mode: ["pays", "mode", "premiummode", "paymentmode", "modeofpayment", "premiumfrequency", "frequency", "mod"],
  premium: [
    "premiumeachinstalment", "premiumeachinstallment", "instalmentpremium", "installmentpremium", "instprem",
    "modalpremium", "premium", "premiumamount", "prem",
  ],
  sumAssured: ["sumassured", "basicsumassured", "sa", "bsa", "sumassuredrs", "suminsured"],
  commencement: ["commencementdate", "dateofcommencement", "doc", "commencement", "policystartdate", "startdate"],
  maturity: ["maturitydate", "dateofmaturity", "maturity", "dom", "maturitydt"],
  dob: ["dateofbirth", "dob", "birthdate", "birthday"],
  nomineeName: ["nominee", "nomineename", "nameofnominee"],
  nomineeRelation: ["nomineerelation", "relation", "relationship", "relationwithnominee"],
};

/** Premium frequency words to Y/H/Q/M/S. SSS (Salary Savings Scheme) and ECS/NACH are monthly. */
export const LIC_MODE_WORDS_IN: Record<string, LicMode> = {
  y: "Y", yly: "Y", yearly: "Y", annual: "Y", annually: "Y", yr: "Y",
  h: "H", hly: "H", halfyearly: "H", halfyly: "H", hy: "H", semiannual: "H",
  q: "Q", qly: "Q", quarterly: "Q", qtly: "Q", qtr: "Q",
  m: "M", mly: "M", monthly: "M", ecs: "M", nach: "M", sss: "M",
  s: "S", sgl: "S", single: "S", singlepremium: "S", ssp: "S",
};
