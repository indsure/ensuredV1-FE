// Read LIC policies from an Excel (.xlsx/.xls) or CSV file, in the browser.
// Plan: docs/plans/2026-12-17-lic-hand-entry-excel.md, Part B (section 12 wins).
//
// This only turns cells into plain values. It never decides whether a row is good: the server
// checks every value with the same rules as the hand-entry form and answers row by row. A value
// this file cannot read is sent as it was, so the server refuses it and the preview says why.
//
// The pure part (rowsFromTable) has no imports, so backend tests can run it on built tables.

import {
  LIC_HEADER_WORDS, LIC_MODE_WORDS_IN, normHeader, type ImportField,
} from "./licColumns";

export const MAX_FILE_BYTES = 5 * 1024 * 1024;
export const MAX_ROWS = 2000;

/** One cell: its value, and Excel's number format when it has one ("0.00E+00" etc.). */
export interface Cell {
  v: unknown;
  z?: string;
}

/** What one row becomes. `values` keys are the server's field names. */
export interface ReadRow {
  row: number;
  values: Record<string, string | number>;
  /** The policy number cell looks shortened by Excel (scientific format). */
  shortened?: boolean;
}

export type ReadError = "no_header" | "too_many_rows" | "empty" | "too_big" | "unreadable";

export class LicSheetError extends Error {
  constructor(public code: ReadError) { super(code); }
}

/* ── values ───────────────────────────────────────────────────────────── */

const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12,
};
const pad = (n: number) => String(n).padStart(2, "0");

function realDate(y: number, m: number, d: number): string | null {
  if (y < 1900 || y > 2130 || m < 1 || m > 12 || d < 1) return null;
  const t = new Date(Date.UTC(y, m - 1, d));
  if (t.getUTCMonth() !== m - 1 || t.getUTCDate() !== d) return null;
  return `${y}-${pad(m)}-${pad(d)}`;
}

/**
 * A date to YYYY-MM-DD. Indian order: day first. Two-digit years are refused (1995 or 2095?).
 * Future dates are fine (maturity). Null when the cell is empty; the raw text when unreadable.
 */
export function readDate(raw: unknown): string | null {
  if (raw == null || raw === "") return null;
  if (raw instanceof Date) {
    if (isNaN(raw.getTime())) return String(raw);
    // Excel dates arrive as local midnight, give or take rounding (as lib/customerSheet.ts).
    const x = new Date(raw.getTime() + 60_000);
    return realDate(x.getFullYear(), x.getMonth() + 1, x.getDate()) ?? String(raw);
  }
  const s = String(raw).trim();
  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(s);
  if (m) return realDate(+m[1], +m[2], +m[3]) ?? s;
  m = /^(\d{1,2})[-/. ](\d{1,2})[-/. ](\d{4})$/.exec(s);
  if (m) return realDate(+m[3], +m[2], +m[1]) ?? s;
  m = /^(\d{1,2})[-/. ]+([A-Za-z]{3,9})[-/., ]+(\d{4})$/.exec(s);
  if (m) {
    const mo = MONTHS[m[2].toLowerCase().slice(0, m[2].toLowerCase().startsWith("sept") ? 4 : 3)];
    return mo ? realDate(+m[3], mo, +m[1]) ?? s : s;
  }
  return s;
}

/** Money: 24500, "24,500", "1,00,000", "Rs. 24500/-", "₹24,500.50". Raw text when unreadable. */
export function readMoney(raw: unknown): number | string | null {
  if (raw == null || raw === "") return null;
  if (typeof raw === "number") return raw;
  const s = String(raw).trim();
  const t = s.replace(/^(rs\.?|inr|₹)\s*/i, "").replace(/\/-$/, "").replace(/[,\s]/g, "");
  if (/^\d+(\.\d+)?$/.test(t)) return Number(t);
  return s;
}

/** A whole number of years or a plan number: 21, "21", "21 years". Raw text when unreadable. */
export function readInt(raw: unknown): number | string | null {
  if (raw == null || raw === "") return null;
  if (typeof raw === "number") return raw;
  const s = String(raw).trim();
  const m = /^(\d{1,4})(\s*(yrs?|years?))?$/i.exec(s);
  return m ? Number(m[1]) : s;
}

/** Plan: 936, "936", or our export's "Jeevan Labh (936)". */
export function readPlan(raw: unknown): number | string | null {
  if (raw == null || raw === "") return null;
  if (typeof raw === "number") return raw;
  const s = String(raw).trim();
  const inBrackets = /\((\d{1,4})\)\s*$/.exec(s);
  if (inBrackets) return Number(inBrackets[1]);
  return readInt(s);
}

/** "936-21-16", "149/21", "936 / 21 / 16": plan, term, paying term. */
export function readPlanTerm(raw: unknown): { planNo?: number | string; term?: number | string; payingTerm?: number | string } {
  if (raw == null || raw === "") return {};
  const s = String(raw).trim();
  const parts = s.split(/\s*[-/]\s*/);
  if (parts.length < 2 || parts.length > 3 || !parts.every((p) => /^\d{1,4}$/.test(p))) return { planNo: s };
  return { planNo: Number(parts[0]), term: Number(parts[1]), ...(parts[2] ? { payingTerm: Number(parts[2]) } : {}) };
}

/** Yly / Yearly / Annual / SSS ... to Y/H/Q/M/S. Raw text when unknown (the server refuses it). */
export function readMode(raw: unknown): string | null {
  if (raw == null || raw === "") return null;
  const s = String(raw).trim();
  return LIC_MODE_WORDS_IN[normHeader(s)] ?? s;
}

/** Policy number: digits only. A number in scientific format was shortened by Excel. */
export function readPolicyNo(cell: Cell | undefined): { value: string | null; shortened: boolean } {
  const raw = cell?.v;
  if (raw == null || raw === "") return { value: null, shortened: false };
  if (typeof raw === "number") {
    // A scientific format ("0.00E+00"), not just any format with an "e" in it ("General").
    if (/E[+-]/i.test(cell?.z ?? "") || !Number.isInteger(raw)) return { value: String(raw), shortened: true };
    return { value: String(raw), shortened: false };
  }
  const s = String(raw).trim();
  if (/^\d+(\.\d+)?e\+?\d+$/i.test(s)) return { value: s, shortened: true };
  const digits = s.replace(/\s+/g, "");
  return { value: /^\d+$/.test(digits) ? digits : s, shortened: false };
}

const textOf = (raw: unknown) => (raw == null ? "" : String(raw).trim().replace(/\s+/g, " "));

/* ── table ────────────────────────────────────────────────────────────── */

/** Which column holds which field, from a header row. Null when there is no policy number column. */
export function mapHeader(header: Cell[]): Partial<Record<ImportField, number>> | null {
  const names = header.map((c) => normHeader(c?.v).replace(/^\*+|\*+$/g, ""));
  const col: Partial<Record<ImportField, number>> = {};
  const used = new Set<number>();
  for (const field of Object.keys(LIC_HEADER_WORDS) as ImportField[]) {
    for (const word of LIC_HEADER_WORDS[field]) {
      const i = names.findIndex((n, j) => n === word && !used.has(j));
      if (i >= 0) { col[field] = i; used.add(i); break; }
    }
  }
  return col.policyNo === undefined ? null : col;
}

/**
 * Rows from a table of cells. The header is the first row (of the first 30) with a policy number
 * column; title rows above it are skipped. Row numbers are the spreadsheet's own (1 = first row).
 */
export function rowsFromTable(table: Cell[][]): ReadRow[] {
  let headAt = -1;
  let col: Partial<Record<ImportField, number>> | null = null;
  for (let i = 0; i < Math.min(table.length, 30); i++) {
    col = mapHeader(table[i] ?? []);
    if (col) { headAt = i; break; }
  }
  if (!col || headAt < 0) throw new LicSheetError("no_header");

  const out: ReadRow[] = [];
  for (let i = headAt + 1; i < table.length; i++) {
    const r = table[i] ?? [];
    const at = (f: ImportField): Cell | undefined => (col![f] === undefined ? undefined : r[col![f]!]);
    const v = (f: ImportField) => at(f)?.v;
    if (!r.some((c) => textOf(c?.v))) continue;
    const pn = readPolicyNo(at("policyNo"));
    const name = textOf(v("holderName"));
    // A totals line or a note under the table, not a policy.
    if (!pn.value && (!name || /total/i.test(name))) continue;

    const values: Record<string, string | number> = {};
    const put = (k: string, x: string | number | null | undefined) => { if (x != null && x !== "") values[k] = x; };
    put("policyNo", pn.value);
    put("holderName", name);
    if (col.planTerm !== undefined) {
      const pt = readPlanTerm(v("planTerm"));
      put("planNo", pt.planNo);
      put("term", pt.term);
      put("payingTerm", pt.payingTerm);
    }
    if (col.planNo !== undefined) put("planNo", readPlan(v("planNo")));
    if (col.term !== undefined) put("term", readInt(v("term")));
    if (col.payingTerm !== undefined) put("payingTerm", readInt(v("payingTerm")));
    put("mode", readMode(v("mode")));
    put("premium", readMoney(v("premium")));
    put("sumAssured", readMoney(v("sumAssured")));
    put("commencement", readDate(v("commencement")));
    put("maturity", readDate(v("maturity")));
    put("dob", readDate(v("dob")));
    put("nomineeName", textOf(v("nomineeName")));
    put("nomineeRelation", textOf(v("nomineeRelation")));
    out.push({ row: i + 1, values, ...(pn.shortened ? { shortened: true } : {}) });
    if (out.length > MAX_ROWS) throw new LicSheetError("too_many_rows");
  }
  if (!out.length) throw new LicSheetError("empty");
  return out;
}

/* ── file ─────────────────────────────────────────────────────────────── */

/** Read the file: the sheet named "LIC" first (our own export), else the first sheet that has a policy number column. */
export async function readLicFile(file: File): Promise<{ rows: ReadRow[]; sheetName: string }> {
  if (file.size > MAX_FILE_BYTES) throw new LicSheetError("too_big");
  const XLSX = await import("xlsx");
  let book: any;
  try {
    // raw keeps CSV text as typed (05/06/1980 stays day first); cellNF keeps number formats,
    // so a policy number Excel turned into 9.12E+08 can be caught.
    book = XLSX.read(await file.arrayBuffer(), { type: "array", cellDates: true, raw: true, cellNF: true });
  } catch {
    throw new LicSheetError("unreadable");
  }
  const names: string[] = book.SheetNames ?? [];
  const order = [...names.filter((n) => n.trim().toLowerCase() === "lic"), ...names.filter((n) => n.trim().toLowerCase() !== "lic")];
  let lastError: LicSheetError = new LicSheetError("no_header");
  for (const name of order) {
    const sheet = book.Sheets[name];
    if (!sheet?.["!ref"]) continue;
    const range = XLSX.utils.decode_range(sheet["!ref"]);
    const table: Cell[][] = [];
    for (let R = range.s.r; R <= Math.min(range.e.r, range.s.r + MAX_ROWS + 40); R++) {
      const row: Cell[] = [];
      for (let C = range.s.c; C <= Math.min(range.e.c, range.s.c + 60); C++) {
        const cell = sheet[XLSX.utils.encode_cell({ r: R, c: C })];
        row.push(cell ? { v: cell.v, z: typeof cell.z === "string" ? cell.z : undefined } : { v: "" });
      }
      table[R - range.s.r] = row;
    }
    try {
      // Row numbers as the agent sees them in Excel, even when the sheet starts lower down.
      return { rows: rowsFromTable(table).map((r) => ({ ...r, row: r.row + range.s.r })), sheetName: name };
    } catch (e) {
      if (e instanceof LicSheetError) {
        lastError = e;
        if (e.code === "too_many_rows") throw e;
        continue;
      }
      throw e;
    }
  }
  throw lastError;
}
