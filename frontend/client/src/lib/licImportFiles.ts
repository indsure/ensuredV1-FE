// Files the LIC Excel import hands to the agent: the empty template, and the rows it skipped so
// they can be fixed and imported again. Plan: docs/plans/2026-12-17-lic-hand-entry-excel.md (B1, B3)

import { LIC_MODE_WORDS, LIC_TEMPLATE_HEADERS, type LicMode } from "./licColumns";

/** The template's "How to fill" lines. No example row: an example row gets imported by mistake. */
const HOW_TO: Record<"en" | "hi", string[]> = {
  en: [
    "Fill one policy in each row of the first sheet. Do not change the headings in row 1.",
    "Policy number and Name must be filled in. Everything else can be left empty.",
    "Policy number: all 9 digits. If Excel shows it like 9.12E+08, select the column, choose Format Cells, then Text, and type the numbers again.",
    "Plan: the LIC plan (table) number, like 936.",
    "Pays: Yearly, Half-yearly, Quarterly, Monthly or Single premium.",
    "Premium: the amount of each instalment, in rupees.",
    "Dates: day first, like 25/03/2015.",
    "Policies that already have saved details are skipped. Nothing you saved before is changed.",
  ],
  hi: [
    "पहली शीट की हर पंक्ति में एक पॉलिसी भरें। पहली पंक्ति के शीर्षक न बदलें।",
    "Policy number और Name भरना ज़रूरी है। बाकी खाली छोड़ सकते हैं।",
    "पॉलिसी नंबर: पूरे 9 अंक। अगर Excel में 9.12E+08 जैसा दिखे, तो कॉलम चुनें, Format Cells में Text चुनें, और नंबर फिर से टाइप करें।",
    "Plan: LIC प्लान (टेबल) नंबर, जैसे 936।",
    "Pays: Yearly, Half-yearly, Quarterly, Monthly या Single premium।",
    "Premium: हर किस्त की रकम, रुपये में।",
    "तारीख: पहले दिन, जैसे 25/03/2015।",
    "जिन पॉलिसियों की जानकारी पहले से सेव है, वे छोड़ दी जाती हैं। पहले सेव किया कुछ नहीं बदलता।",
  ],
};

export async function downloadLicTemplate(locale: string): Promise<void> {
  const XLSX = await import("xlsx");
  const sheet = XLSX.utils.aoa_to_sheet([[...LIC_TEMPLATE_HEADERS]]);
  // Policy number as text, so Excel never shortens it to 9.12E+08 while the agent types.
  for (let r = 1; r <= 2000; r++) sheet[XLSX.utils.encode_cell({ r, c: 0 })] = { t: "s", v: "", z: "@" };
  sheet["!ref"] = XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: 2000, c: LIC_TEMPLATE_HEADERS.length - 1 } });
  sheet["!cols"] = LIC_TEMPLATE_HEADERS.map((h) => ({ wch: Math.max(14, h.length + 2) }));
  const how = XLSX.utils.aoa_to_sheet(HOW_TO[locale === "hi" ? "hi" : "en"].map((line) => [line]));
  how["!cols"] = [{ wch: 110 }];
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, sheet, "LIC");
  XLSX.utils.book_append_sheet(book, how, locale === "hi" ? "कैसे भरें" : "How to fill");
  XLSX.writeFile(book, "indsure-lic-policies-template.xlsx");
}

/** One skipped row: what the file said (as read) and why it was skipped, in the agent's words. */
export interface SkippedRow {
  row: number;
  values: Record<string, string | number>;
  why: string;
  /** Excel shortened the policy number: it is written back shortened (9.12346E+8), never as 912346000. */
  shortened?: boolean;
}

/** 912346000 -> "9.12346E+8": the importer refuses this form, so an unfixed row is refused again. */
function stillShortened(v: string | number): string {
  const n = Number(v);
  return Number.isFinite(n) && !/e/i.test(String(v)) ? n.toExponential().toUpperCase() : String(v);
}

/** The skipped rows, in the template's columns, so they can be fixed and imported again. */
export async function downloadSkippedRows(rows: SkippedRow[], filename: string, whyHeader: string): Promise<void> {
  const XLSX = await import("xlsx");
  const [hPolicy, hName, hPlan, hTerm, hPaying, hPays, hPremium, hSum, hStart, hMaturity, hDob, hNominee, hRelation] = LIC_TEMPLATE_HEADERS;
  const v = (r: SkippedRow, k: string) => r.values[k] ?? "";
  const data = rows.map((r) => ({
    [hPolicy]: r.shortened ? stillShortened(v(r, "policyNo")) : String(v(r, "policyNo")),
    [hName]: v(r, "holderName"),
    [hPlan]: v(r, "planNo"),
    [hTerm]: v(r, "term"),
    [hPaying]: v(r, "payingTerm"),
    [hPays]: LIC_MODE_WORDS[String(v(r, "mode")) as LicMode] ?? v(r, "mode"),
    [hPremium]: v(r, "premium"),
    [hSum]: v(r, "sumAssured"),
    [hStart]: v(r, "commencement"),
    [hMaturity]: v(r, "maturity"),
    [hDob]: v(r, "dob"),
    [hNominee]: v(r, "nomineeName"),
    [hRelation]: v(r, "nomineeRelation"),
    [whyHeader]: r.why,
  }));
  const sheet = XLSX.utils.json_to_sheet(data, { header: [...LIC_TEMPLATE_HEADERS, whyHeader] });
  // Keep policy numbers as text in the file we hand back.
  for (let i = 0; i < data.length; i++) {
    const cell = sheet[XLSX.utils.encode_cell({ r: i + 1, c: 0 })];
    if (cell) { cell.t = "s"; cell.z = "@"; }
  }
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, sheet, "LIC");
  const base = filename.replace(/\.[^.]+$/, "").replace(/[^\w\- ]+/g, "").trim() || "lic";
  XLSX.writeFile(book, `${base}-skipped-rows.xlsx`);
}
