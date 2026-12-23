import { getFields, typeLabel, isDataEntryType, type InsuranceType } from "./insuranceTypes";
import { ADD_ON_FINDINGS_KEY } from "@shared/motorAddOns";
import { scoreMotorPolicy } from "@shared/motorScore";
import { isoDay } from "./lifePremium";
import type { LifeListRow } from "./lifeList";
import { niceName, planLabel, type LicRow, type LicSavedDetails, type LicSavedItem } from "./lic";
import { LIC_EXPORT as H, LIC_EXPORT_PAYS as HP, LIC_MODE_WORDS } from "./licColumns";
import { getTranslator } from "@/i18n";
import { relevant } from "@shared/licBenefits";

/** Minimal shape the exporter needs from a policy row. */
export interface ExportablePolicy {
  policyholder_name?: string | null;
  name?: string | null;
  insurance_type?: string | null;
  insurer?: string | null;
  policy_name?: string | null;
  policy_identifier?: string | null;
  expiry_date?: string | null;
  sum_insured?: number | null;
  score?: number | null;
  created_at?: string | null;
  extracted_data?: Record<string, any> | null;
  /** "Sold through" (migration 050), already named. Absent = the columns are left out. */
  sold_through?: string;
  broker_ref?: string;
}

/**
 * The score column.
 *
 * Health reads the stored column. Motor is computed from the add-on scan on the
 * row, the same reading the portal shows, so a sheet mailed to a customer cannot
 * disagree with the screen the advisor is looking at. Everything else exports
 * blank, because nothing else is scored.
 */
function scoreFor(type: InsuranceType, p: ExportablePolicy): number | string {
  if (type === "health") return p.score ?? "";
  if (type !== "motor") return "";
  const ed = p.extracted_data;
  if (!ed || typeof ed !== "object") return "";
  const s = scoreMotorPolicy(
    (ed as any)[ADD_ON_FINDINGS_KEY] ?? null,
    typeof ed.coverage_type === "string" ? ed.coverage_type : null,
  );
  return s.score ?? "";
}

function baseRow(p: ExportablePolicy): Record<string, any> {
  const type = (p.insurance_type || "health") as InsuranceType;
  return {
    Customer: p.policyholder_name || p.name || "",
    Type: typeLabel(type),
    Insurer: p.insurer || "",
    "Plan / Policy": p.policy_name || "",
    "Policy ID": p.policy_identifier || "",
    ...(p.sold_through !== undefined ? { "Sold through": p.sold_through, "Broker ref. no.": p.broker_ref ?? "" } : {}),
    "Expiry": p.expiry_date || "",
    "Sum Insured": p.sum_insured ?? "",
    Score: scoreFor(type, p),
    Created: p.created_at ? new Date(p.created_at).toLocaleDateString("en-IN") : "",
  };
}

const LIC_MODE = LIC_MODE_WORDS;
const LIC_STATUS: Record<LicRow["status"], string> = {
  paid: "Paid", part_paid: "Part paid", due: "Due soon", in_grace: "In grace", past_grace: "Past grace",
};
const LIC_FLAG: Record<string, string> = { LP: "Last premium", MT: "Matures after this premium", FY: "First year", ST: "2nd or 3rd year" };

/** LIC policies in the Policies sheet: the same columns as every other row. */
function licBaseRow(r: LicRow): Record<string, any> {
  return {
    Customer: niceName(r.holderName),
    Type: "LIC",
    Insurer: "LIC",
    "Plan / Policy": planLabel(r.planNo),
    "Policy ID": r.policyNo,
    "Expiry": "",
    "Sum Insured": "",
    Score: "",
    Created: "",
  };
}

const SOURCE_WORDS: Record<LicSavedDetails["source"], string> = { typed: "Typed by you", excel: "Your Excel file", photo: "Policy bond photo" };
const lastSheetWords = (r: LicSavedItem) =>
  r.lastSheet ? `Last on ${r.lastSheet.kind === "due" ? "Premium due list" : "Commission sheet"} of ${r.lastSheet.period}` : "";

/** This sheet has always been in English, whatever language the portal is in. */
const en = getTranslator("en");

/**
 * Saved columns, shared by both kinds of LIC row. Header names are the importer's (licColumns).
 * `relevant` drops what does not belong to the kind of policy: a pension has no sum assured.
 */
function savedCols(saved: LicSavedDetails | undefined) {
  const d = saved && relevant(saved);
  const once = (kind: string | null | undefined, amount: number | null | undefined) =>
    kind === "none" ? "Nothing" : amount == null ? "" : kind === "at_least" ? `At least ${amount}` : amount;
  return {
    [H.sumAssured]: d?.sumAssured ?? "",
    [H.maturity]: d?.maturity ?? "",
    [H.dob]: saved?.dob ?? "",
    [H.nominee]: saved?.nomineeName ?? "",
    [H.nomineeRelation]: saved?.nomineeRelation ?? "",
    [H.payingTerm]: d?.payingTerm ?? "",
    [HP.kind]: d?.benefitKind ? en(`lic_pays.kind_${d.benefitKind}`) : "",
    [HP.amount]: d?.payoutAmount ?? "",
    [HP.every]: d?.payoutEveryMonths ? en(`lic_pays.every_${d.payoutEveryMonths}`) : "",
    [HP.start]: d?.payoutStart ?? "",
    [HP.until]: d?.payoutUntil === "life" ? en("lic_pays.until_life") : d?.payoutEnd ?? "",
    [HP.death]: once(d?.deathKind, d?.deathAmount),
    [HP.atMaturity]: once(d?.maturityKind, d?.maturityAmount),
    [HP.state]: d?.policyState ? en(`lic_pays.state_${d.policyState}`) : "",
  };
}

/**
 * LIC policies in their own sheet, with what the LIC sheets say and the details the agent saved.
 * The headers are the ones the Excel import reads, so this sheet can be filled in and imported.
 */
function licFullRow(r: LicRow, d?: LicSavedDetails): Record<string, any> {
  const unpaid = r.status !== "paid";
  return {
    [H.name]: niceName(r.holderName),
    [H.policyNo]: r.policyNo,
    [H.plan]: planLabel(r.planNo),
    [H.mode]: LIC_MODE[r.mode] ?? r.mode,
    [H.premium]: r.instPrem,
    "Premiums owed": r.dueCount,
    Status: LIC_STATUS[r.status],
    "Still due": unpaid ? r.stillDue : 0,
    "Paid so far": r.paidAmount,
    "Unpaid since": unpaid ? r.fup : "",
    "Due date": unpaid ? r.dueDate : "",
    "Grace ends": unpaid ? r.graceEnds : "",
    [H.term]: r.chosenTerm ?? (d ? relevant(d).term : null) ?? "",
    [H.commencement]: r.doc,
    Note: r.flag ? LIC_FLAG[r.flag] ?? r.flag : "",
    "Estimated commission": r.estComm,
    ...savedCols(d),
    [H.source]: d ? `LIC sheet, ${SOURCE_WORDS[d.source] ?? d.source}` : "LIC sheet",
  };
}

/** A saved policy that is not on this month's due list: same columns, no due or payment figures. */
function licSavedFullRow(r: LicSavedItem, d?: LicSavedDetails): Record<string, any> {
  const state = { running: "Not on this month's due list", paid_up: "Paid-up", ended: "Matured", surrendered: "Surrendered", claimed: "Claim paid" };
  return {
    [H.name]: niceName(r.holderName),
    [H.policyNo]: r.policyNo,
    [H.plan]: r.planNo != null ? planLabel(r.planNo) : "",
    [H.mode]: r.mode ? LIC_MODE[r.mode] ?? r.mode : "",
    [H.premium]: r.premium ?? "",
    "Premiums owed": "",
    Status: r.view.state === "ended" && r.view.kind === "pension" ? "Pension ended" : r.view.state === "ended" && r.view.kind === "cover_only" ? "Cover ended" : state[r.view.state],
    "Still due": "",
    "Paid so far": "",
    "Unpaid since": "",
    "Due date": "",
    "Grace ends": "",
    [H.term]: relevant(d ?? r).term ?? "",
    [H.commencement]: d?.commencement ?? "",
    Note: lastSheetWords(r),
    "Estimated commission": "",
    ...savedCols(d),
    [H.source]: r.source === "sheet" ? "LIC sheet" : r.lastSheet ? `LIC sheet, ${SOURCE_WORDS[r.source] ?? r.source}` : SOURCE_WORDS[r.source] ?? r.source,
  };
}

/** A saved policy in the Policies sheet: the same columns as every other row. */
function licSavedBaseRow(r: LicSavedItem): Record<string, any> {
  return {
    Customer: niceName(r.holderName),
    Type: "LIC",
    Insurer: "LIC",
    "Plan / Policy": r.planNo != null ? planLabel(r.planNo) : "",
    "Policy ID": r.policyNo,
    "Expiry": relevant(r).maturity ?? "",
    "Sum Insured": relevant(r).sumAssured ?? "",
    Score: "",
    Created: "",
  };
}

/**
 * Export the given (already-filtered) policy rows to an .xlsx file.
 * When the active filter is a single data-entry type, its extracted fields
 * are appended as extra columns so the sheet is genuinely useful for that type.
 * LIC policies from the agent's LIC sheets (founder, 2026-11-28) join the Policies sheet and
 * also get an "LIC" sheet of their own with the due and payment columns.
 */
export async function exportPoliciesToExcel(
  rows: ExportablePolicy[],
  // "others" is the sidebar's catch-all filter, not an insurance type. It has no
  // single field set, so it falls through to the base columns below.
  typeFilter: "all" | "others" | "lic" | InsuranceType,
  licRows: LicRow[] = [],
  /** Saved LIC policies not on this month's due list, in list order (2026-12-17). */
  licSaved: LicSavedItem[] = [],
  /** Every saved policy's full details, matched by policy number. */
  licDetails: LicSavedDetails[] = []
): Promise<void> {
  // xlsx is ~280 kB and only ever runs on this one click, so it is pulled in
  // here rather than at the top of the file. Statically imported it rode along
  // in the Policies chunk, tripling the weight of the screen everyone opens for
  // a feature almost nobody uses in a given session.
  const XLSX = await import("xlsx");

  let data: Record<string, any>[];

  if (isDataEntryType(typeFilter)) {
    // Append the non-shared extracted fields (shared ones already live in baseRow).
    const extra = getFields(typeFilter).filter((f) => !f.shared);
    data = rows.map((p) => {
      const obj = baseRow(p);
      const ex = p.extracted_data || {};
      for (const f of extra) obj[f.label] = ex[f.key] ?? "";
      return obj;
    });
  } else {
    data = rows.map(baseRow);
  }
  const detail = new Map(licDetails.map((d) => [d.policyNo, d]));
  data = [
    ...data,
    ...licRows.map((r) => {
      const row = licBaseRow(r);
      const saved = detail.get(r.policyNo);
      const sum = saved && relevant(saved).sumAssured;
      return sum != null ? { ...row, "Sum Insured": sum } : row;
    }),
    ...licSaved.map(licSavedBaseRow),
  ];

  const wb = XLSX.utils.book_new();
  // Under the LIC chip the Policies sheet would only repeat the LIC one, so it is left out.
  if (typeFilter !== "lic") XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(data), "Policies");
  const licSheet = [
    ...licRows.map((r) => licFullRow(r, detail.get(r.policyNo))),
    ...licSaved.map((r) => licSavedFullRow(r, detail.get(r.policyNo))),
  ];
  if (licSheet.length > 0) XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(licSheet), "LIC");

  const stamp = new Date().toISOString().slice(0, 10);
  const suffix = typeFilter === "all" ? "" : `-${typeFilter}`;
  XLSX.writeFile(wb, `indsure-policies${suffix}-${stamp}.xlsx`);
}

/** The Life section's rows (lib/lifeList), in the columns that list shows. No surrender column:
 *  its figures come on different bases and the Free plan does not see them. */
export async function exportLifePolicies(
  rows: LifeListRow[],
  typeFilter: "all" | "life" | "term",
  /** "Sold through" (migration 050) when the advisor has it; absent = the columns are left out. */
  broker?: (id: string) => { sold: string; ref: string }
): Promise<void> {
  const XLSX = await import("xlsx");
  const data = rows.map((r) => ({
    Customer: r.clientName,
    Type: r.type === "term" ? "Term" : "Life",
    Insurer: r.insurer ?? "",
    "Plan / Policy": r.planName ?? "",
    "Policy number": r.policyNumber ?? "",
    ...(broker ? { "Sold through": broker(r.id).sold, "Broker ref. no.": broker(r.id).ref } : {}),
    "Sum assured": r.sumAssured ?? "",
    Premium: r.premium ?? "",
    "Premium frequency": r.frequency ?? "",
    "Next premium": r.due ? isoDay(r.due.date) : "",
    "Next premium basis": r.due ? r.due.basis : "",
    "Maturity / cover ends": r.endDate ?? "",
  }));
  const ws = XLSX.utils.json_to_sheet(data);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Life");
  const stamp = new Date().toISOString().slice(0, 10);
  XLSX.writeFile(wb, `indsure-life${typeFilter === "all" ? "" : `-${typeFilter}`}-${stamp}.xlsx`);
}
