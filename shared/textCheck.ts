/**
 * A second look at what the document reader returned, for motor and term.
 *
 * Every value is compared with the document's own text, in code, at read time:
 * no second reading and no extra cost. It never changes a value. It only says
 * which boxes the advisor should look at, and why:
 *
 *  - not_confirmed  the number, date or amount is nowhere in the document, the
 *                   no-claim bonus is not one the document prints as such, or
 *                   the premium is the figure before GST
 *  - missing        the box is empty and the document has a label for it
 *
 * What it cannot see: a letter misread in the text of a scan is misread in both
 * places, so it agrees. The shape rules in readFlags catch some of those.
 *
 * Pure.
 */

import { readsWithCare } from "./readValues";

/** Which fields the second look doubts. Written at read time. */
export const DOUBTS_KEY = "_doubts";

export type Doubt = "not_confirmed" | "missing";

const NUMBERS_AND_NAMES: Record<string, string[]> = {
  motor: ["policy_number", "vehicle_registration_no", "engine_number", "chassis_number"],
  term: ["policy_number"],
};
const AMOUNTS: Record<string, string[]> = { motor: ["premium", "idv"], term: ["premium", "sum_assured"] };
const DATES: Record<string, string[]> = {
  motor: ["policy_start_date", "policy_expiry_date", "od_expiry_date", "tp_expiry_date"],
  term: ["start_date", "cover_end_date"],
};

const flat = (s: unknown) => String(s ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
const blank = (v: unknown) => v === null || v === undefined || v === "";

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MONTH = `(${MONTHS.join("|")})[a-z]*`;
const iso = (y: string, m: number, d: string) =>
  `${y.length === 2 ? `20${y}` : y}-${String(m).padStart(2, "0")}-${d.padStart(2, "0")}`;

/** Every date the text prints, however it is written. Day first, as Indian policies print it. */
export function datesIn(text: string): Set<string> {
  const out = new Set<string>();
  const each = (re: RegExp, add: (m: RegExpExecArray) => string) => {
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) out.add(add(m));
  };
  each(/\b(\d{1,2})\s?[/.-]\s?(\d{1,2})\s?[/.-]\s?(\d{4}|\d{2})\b/g, (m) => iso(m[3], Number(m[2]), m[1]));
  each(/\b(\d{4})-(\d{1,2})-(\d{1,2})\b/g, (m) => iso(m[1], Number(m[2]), m[3]));
  each(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?[\\s/,.-]*${MONTH}[\\s/,.'-]*(\\d{4}|\\d{2})\\b`, "gi"), (m) =>
    iso(m[3], MONTHS.indexOf(m[2].toLowerCase()) + 1, m[1]));
  each(new RegExp(`\\b${MONTH}[\\s/,.-]*(\\d{1,2})(?:st|nd|rd|th)?[\\s,]+(\\d{4})\\b`, "gi"), (m) =>
    iso(m[3], MONTHS.indexOf(m[1].toLowerCase()) + 1, m[2]));
  return out;
}

/** Every amount the text prints, with "1 crore" and "50 lakh" worked out. */
export function amountsIn(text: string): number[] {
  const out: number[] = [];
  const re = /(\d[\d,]*(?:\.\d+)?)(?:\s*(crores?|cr|lakhs?|lacs?)\b)?/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const n = Number(m[1].replace(/,/g, ""));
    out.push(n);
    if (m[2]) out.push(n * (/^c/i.test(m[2]) ? 1e7 : 1e5));
  }
  return out;
}

const GST = 1.18;

/** The no-claim bonus percentages printed beside those words, for this policy and not the one before it. */
function bonusesIn(text: string): Set<number> {
  const out = new Set<number>();
  const re = /(?:no\s*claim\s*bonus|\bncb\b)[^\d\n]{0,28}?(\d{1,2})(?:\.0+)?(?=\s*%|\s*\)|\s*\||\s{2,}|\s*$|\s+[A-Za-z])|(\d{1,2})\s*%\s*no\s*claim\s*bonus/gim;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    // "EXPIRING NCB | 25 | NCB % | 35": the first is last year's.
    if (/(?:expiring|previous|preceding|last\s+year)[^\n\d]{0,20}$/i.test(text.slice(Math.max(0, m.index - 32), m.index))) continue;
    out.add(Number(m[1] ?? m[2]));
  }
  return out;
}

/** The end date is the start plus the policy term, or the day before. */
function followsFromTerm(data: Record<string, any>, end: string): boolean {
  const years = data.policy_term_years;
  if (typeof years !== "number" || typeof data.start_date !== "string") return false;
  const due = Date.parse(`${Number(data.start_date.slice(0, 4)) + years}${data.start_date.slice(4)}`);
  const gap = due - Date.parse(end);
  return gap === 0 || gap === 86400000;
}

/** Which fields do not agree with the document's own text. Empty when there is no text to compare. */
export function doubtsFromText(type: string, data: Record<string, any>, text: string): Record<string, Doubt> {
  const out: Record<string, Doubt> = {};
  const t = String(text ?? "");
  if (!readsWithCare(type) || !(type in AMOUNTS) || t.trim().length < 200) return out;

  const letters = flat(t);
  for (const k of NUMBERS_AND_NAMES[type]) {
    const v = flat(data[k]);
    if (v.length >= 4 && !letters.includes(v)) out[k] = "not_confirmed";
  }

  const amounts = amountsIn(t);
  const printed = (n: number) => amounts.some((a) => Math.abs(a - n) < 1);
  for (const k of AMOUNTS[type]) {
    const v = data[k];
    if (typeof v === "number" && v > 0 && !printed(v)) out[k] = "not_confirmed";
  }
  // The figure before GST is on the page too, so being printed is not enough.
  // If it plus 18% is also printed, the total payable is the other one.
  const premium = data.premium;
  if (type === "motor" && typeof premium === "number" && premium >= 100 && printed(premium * GST)) out.premium = "not_confirmed";

  const dates = datesIn(t);
  for (const k of DATES[type]) {
    const v = data[k];
    if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v) || dates.has(v)) continue;
    // A term policy may print only its start and its years. An end date that
    // follows from the two is right, though it is not printed.
    if (k === "cover_end_date" && followsFromTerm(data, v)) continue;
    out[k] = "not_confirmed";
  }

  if (type === "motor") {
    const bonuses = bonusesIn(t);
    const ncb = data.ncb_percent;
    if (typeof ncb === "number" && ncb > 0 && bonuses.size && !bonuses.has(ncb)) out.ncb_percent = "not_confirmed";
    if (blank(data.chassis_number) && /chassis\s*(?:no|number)/i.test(t)) out.chassis_number = "missing";
    if (blank(data.engine_number) && /engine\s*(?:no|number)/i.test(t)) out.engine_number = "missing";
  }
  return out;
}
