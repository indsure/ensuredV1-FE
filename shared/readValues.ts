/**
 * Turns what the document reader returned into a value we can store, for motor,
 * term and life.
 *
 * The reader is asked for plain numbers and YYYY-MM-DD dates and does not always
 * comply: it copies "Rs. 5,00,000", "20 years" or "12/03/2026" as printed. The
 * old motor cleaner deleted characters, which turned those into 0.5 and saved
 * 12 March as 3 December. The rules here:
 *
 *  - A value is either understood in full or left blank. Nothing is stripped
 *    down until it happens to look like a number.
 *  - "N/A" is blank, never 0.
 *  - A slash date is DAY/MONTH/YEAR, as every Indian policy prints it.
 *  - What could not be understood is handed back in `unparsed`, word for word,
 *    so the advisor sees what the document said.
 *
 * Pure. The backend and the portal both import this file.
 */

import { parseIsoDate, parseRupees } from "./policyNumbers";

export type ReadKind = "text" | "number" | "date" | "json";

/** The policy types read this way. The others keep the older cleaner for now. */
export const readsWithCare = (type: string): boolean => type === "motor" || type === "life" || type === "term";

/** Shown to the advisor when a file gave no details at all. */
export const NO_DETAILS_MESSAGE =
  "We could not find any policy details in this file, so nothing was charged. Please check that it is the policy " +
  "itself and that you picked the right policy type. You can also add the policy by hand.";

export interface ReadValue {
  value: unknown;
  /** The original words when they could not be read, otherwise null. */
  unparsed: string | null;
}

const BLANK: ReadValue = { value: null, unparsed: null };
const MAX_ORIGINAL = 120;

const read = (value: unknown): ReadValue => ({ value, unparsed: null });
const unread = (raw: unknown): ReadValue => ({
  value: null,
  unparsed: (typeof raw === "string" ? raw.trim() : JSON.stringify(raw) ?? "").slice(0, MAX_ORIGINAL),
});

/** NUL breaks a jsonb save, so it never gets past here. */
const tidy = (s: string) => s.replace(/\u0000/g, "").replace(/\s+/g, " ").trim();

/** Words that mean "there is no value here". "Nil" is not one: it can mean zero. */
const PLACEHOLDER = /^(?:n\s?[./]?\s?a\.?|not (?:applicable|available|mentioned|stated|specified|provided|found)(?: in (?:the |this )?(?:document|policy|text|schedule))?\.?|none|null|undefined|unknown|[-\u2013\u2014]+)$/i;

export const isPlaceholder = (raw: unknown): boolean =>
  typeof raw === "string" && (tidy(raw) === "" || PLACEHOLDER.test(tidy(raw)));

/* ── Numbers ─────────────────────────────────────────────────────────────── */

/**
 * Are these printed words showing this amount? Numbers are compared as numbers,
 * to the rupee: rounding first and matching digits missed every amount with
 * 50 paise or more ("6,283" is not in "6,282.81").
 */
export const amountIsIn = (words: unknown, value: unknown): boolean =>
  typeof words === "string" && typeof value === "number" &&
  (words.match(/\d[\d,]*(?:\.\d+)?/g) ?? []).some((n) => Math.abs(Number(n.replace(/,/g, "")) - value) < 1);

const YEAR_FIELDS = new Set(["policy_term_years", "premium_paying_term_years"]);
const AGE_FIELDS = new Set(["cover_till_age", "age_at_entry"]);
const PERCENT_FIELDS = new Set(["ncb_percent"]);

const MAX_YEARS = 120;

/** "20", "20 years", "20 Yrs.", "20 (Twenty) year(s)", "240 months", "20 years 0 months". */
function readYears(s: string): number | null {
  const t = s.replace(/\(s\)/gi, "s").replace(/\([a-z\s-]+\)/gi, " ").replace(/\s+/g, " ").trim();
  const y = /^(\d{1,3})(?:\.0+)?(?: ?(?:years?|yrs?)\.?)?(?: 0 ?months?)?$/i.exec(t);
  if (y) return Number(y[1]);
  const m = /^(\d{1,4}) ?months?$/i.exec(t);
  return m && Number(m[1]) % 12 === 0 ? Number(m[1]) / 12 : null;
}

/** "35", "35 years", "35 yrs old", "till age 75", "up to age 75 years". */
function readAge(s: string): number | null {
  const m = /^(?:(?:up ?to|till|until) )?(?:age )?(\d{1,3})(?: ?(?:years?|yrs?)\.?)?(?: old)?$/i.exec(s);
  return m ? Number(m[1]) : null;
}

/** "20", "20%", "20 percent". A no-claim bonus of "Nil" is a real answer: none. */
function readPercent(s: string): number | null {
  if (/^nil$/i.test(s)) return 0;
  const m = /^(\d{1,3}(?:\.\d+)?) ?(?:%|per ?cent)?$/i.exec(s);
  return m ? Number(m[1]) : null;
}

/**
 * "Rs. 5,00,000", "5 lakh", "INR 12,345.50", "Rupees 5,00,000/- only",
 * "Rs. 5,00,000 (Rupees five lakh only)". Many insurer fonts carry the rupee
 * sign as a backtick, so that is a rupee sign here too. Others turn it into one
 * stray letter or a box ("n 85,000"), accepted only before a full comma amount.
 */
function readMoney(s: string): number | null {
  const t = s
    .replace(/\s*\([^()\d]*\)$/, "")
    .replace(/^(?:rupees|`)\s*/i, "")
    .replace(/^[a-z\u25a0\u25a1\ufffd] ?(?=\d{1,3}(?:,\d{2,3})+(?:\.\d+)?(?:\/-)?$)/i, "")
    .replace(/\s*(?:rupees)?(?:\s*only)?\.?$/i, "");
  const p = parseRupees(t);
  return p.ok ? p.value : null;
}

/** True for years, ages and percentages, where an amount like "5 lakh" makes no sense. */
export const isCountField = (key: string): boolean =>
  YEAR_FIELDS.has(key) || AGE_FIELDS.has(key) || PERCENT_FIELDS.has(key);

/** A number for this field, in rupees, years, age or percent as the field needs. */
export function readNumber(key: string, raw: unknown): ReadValue {
  if (raw === null || raw === undefined) return BLANK;
  if (typeof raw === "string" && isPlaceholder(raw)) return BLANK;
  if (typeof raw !== "number" && typeof raw !== "string") return unread(raw);

  const s = typeof raw === "string" ? tidy(raw) : "";
  const pick = (fromText: (t: string) => number | null) => (typeof raw === "number" ? raw : fromText(s));

  let n: number | null;
  let max = Infinity;
  if (YEAR_FIELDS.has(key)) { n = pick(readYears); max = MAX_YEARS; }
  else if (AGE_FIELDS.has(key)) { n = pick(readAge); max = MAX_YEARS; }
  else if (PERCENT_FIELDS.has(key)) { n = pick(readPercent); max = 100; }
  else n = pick(readMoney);

  return n === null || !Number.isFinite(n) || n < 0 || n > max ? unread(raw) : read(n);
}

/* ── Dates ───────────────────────────────────────────────────────────────── */

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MONTH_NAMES = [
  "january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december",
];

function monthNumber(word: string): number | null {
  const w = word.toLowerCase();
  if (w === "sept") return 9;
  const i = w.length === 3 ? MONTHS.indexOf(w) : MONTH_NAMES.indexOf(w);
  return i < 0 ? null : i + 1;
}

const pad = (n: number) => String(n).padStart(2, "0");

/** A motor policy starts and ends in this century, so "07 Aug 25" is 2025. */
const MOTOR_DATES = new Set(["policy_start_date", "policy_expiry_date", "od_expiry_date", "tp_expiry_date"]);

/**
 * A calendar date as YYYY-MM-DD. Slash, dash and dot dates are day first. A
 * two-digit year is read on motor dates only (`shortYear`). On a life policy it
 * is not guessed: "98" is 1998 on an old bond and 2098 to a program.
 */
export function readDate(raw: unknown, shortYear = false): ReadValue {
  if (raw === null || raw === undefined) return BLANK;
  if (typeof raw !== "string") return unread(raw);
  if (isPlaceholder(raw)) return BLANK;

  const s = tidy(raw);
  const settle = (y: number, m: number | null, d: number): ReadValue => {
    if (m === null) return unread(raw);
    const p = parseIsoDate(`${y}-${pad(m)}-${pad(d)}`);
    return p.ok ? read(p.value) : unread(raw);
  };

  const exact = parseIsoDate(s);
  if (exact.ok) return read(exact.value);
  // An ISO date with a clock time but no time zone is the date as written.
  const iso = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T ]\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?)?$/.exec(s);
  if (iso) return settle(Number(iso[1]), Number(iso[2]), Number(iso[3]));

  // Schedules print "Midnight of 11/03/2027" and "12-Mar-2026 00:00 Hrs".
  const t = s
    .replace(/\b\d{1,2}[:.]\d{2}(?::\d{2})? ?(?:hrs?|hours?|am|pm)\b\.?/gi, " ")
    .replace(/\b\d{1,2}:\d{2}(?::\d{2})?\b/g, " ")
    .replace(/\b(?:midnight|hrs?|hours?|of|on|at)\b/gi, " ")
    .replace(/[(),]/g, " ")
    .replace(/(\d)(?:st|nd|rd|th)\b/gi, "$1")
    .replace(/\s+/g, " ")
    .trim();

  const year = (y: string) => (y.length === 4 ? Number(y) : shortYear ? 2000 + Number(y) : NaN);
  const dmy = /^(\d{1,2}) ?([-/.]) ?(\d{1,2}) ?\2 ?(\d{4}|\d{2})$/.exec(t);
  if (dmy) return settle(year(dmy[4]), Number(dmy[3]), Number(dmy[1]));
  const dMon = /^(\d{1,2})[ \-/.']*([a-z]{3,9})[ \-/.']*(\d{4}|\d{2})$/i.exec(t);
  if (dMon) return settle(year(dMon[3]), monthNumber(dMon[2]), Number(dMon[1]));
  const monD = /^([a-z]{3,9})[ .]+(\d{1,2}) (\d{4}|\d{2})$/i.exec(t);
  if (monD) return settle(year(monD[3]), monthNumber(monD[1]), Number(monD[2]));

  return unread(raw);
}

/* ── Text, and one entry point ───────────────────────────────────────────── */

function readText(raw: unknown): ReadValue {
  if (raw === null || raw === undefined) return BLANK;
  if (typeof raw === "number" || typeof raw === "boolean") return read(String(raw));
  if (Array.isArray(raw) && raw.every((x) => typeof x === "string")) {
    const names = raw.map(tidy).filter((x) => !isPlaceholder(x));
    return names.length ? read(names.join(", ")) : BLANK;
  }
  if (typeof raw !== "string") return unread(raw);
  return isPlaceholder(raw) ? BLANK : read(raw.replace(/\u0000/g, "").trim());
}

/** Read one field the document reader returned. Never throws. */
export function readField(key: string, kind: ReadKind, raw: unknown): ReadValue {
  if (kind === "number") return readNumber(key, raw);
  if (kind === "date") return readDate(raw, MOTOR_DATES.has(key));
  if (kind === "json") return read(raw && typeof raw === "object" && !Array.isArray(raw) ? raw : null);
  return readText(raw);
}

/**
 * The document's own words for a field we could not turn into a value, to show
 * beside its box. Policies read before this module hold no `_unparsed`, but a
 * motor date was stored as printed, and a date box shows "12/03/2026" as empty:
 * that stored text is the document's words too.
 */
export function originalWords(key: string, kind: ReadKind, data: Record<string, any> | null | undefined): string | null {
  const stored = data?.[key];
  if (stored === null || stored === undefined || stored === "") {
    const kept = data?._unparsed?.[key];
    return typeof kept === "string" && kept.trim() ? kept : null;
  }
  return kind === "date" && !parseIsoDate(stored).ok ? String(stored) : null;
}

/**
 * Does reading a document again keep the advisor's corrections? The server half
 * of this change does that. Beta and the live site share one server, so until
 * it is released there, the pages must not promise it. Turn this on in the same
 * release as the server.
 */
export const REREAD_KEEPS_EDITS = false;

/* ── The reader's reply ──────────────────────────────────────────────────── */

/**
 * The reader's reply as an object, or null if there is no object in it.
 *
 * Tried exactly as sent first. If that fails, one bare value is the usual
 * cause: `"policy_number": 00937199103,` or `"premium": Rs. 5,000,` is not JSON,
 * and one such line used to lose the whole policy. Only values that are not
 * valid JSON on their own line are quoted; everything else is left alone.
 *
 * A long policy number sent without quotes would lose its last digits as a
 * JavaScript number, so those are put back from the reply's own text.
 */
export function parseReply(reply: string): Record<string, any> | null {
  const cleaned = reply.replace(/```json|```/g, "").trim();
  const asObject = (s: string): Record<string, any> | null => {
    try {
      const v = JSON.parse(s);
      return v && typeof v === "object" && !Array.isArray(v) ? v : null;
    } catch {
      return null;
    }
  };

  const from = cleaned.indexOf("{");
  const to = cleaned.lastIndexOf("}");
  const body = from >= 0 && to > from ? cleaned.slice(from, to + 1) : cleaned;
  const parsed = asObject(cleaned) ?? asObject(body) ?? asObject(repairReply(body));
  if (!parsed) return null;

  for (const [key, v] of Object.entries(parsed)) {
    if (typeof v !== "number" || Number.isSafeInteger(v) || !Number.isInteger(v)) continue;
    const m = new RegExp(`"${key}"\\s*:\\s*(\\d+)\\s*[,}]`).exec(cleaned);
    if (m) parsed[key] = m[1];
  }
  return parsed;
}

function repairReply(body: string): string {
  const lines = body.split(/\r?\n/).map((line) => {
    const m = /^(\s*"[a-z0-9_]+"\s*:\s*)([^\s"{[].*?)(,?)\s*$/i.exec(line);
    if (!m) return line;
    try {
      JSON.parse(m[2]);
      return line;
    } catch {
      return m[1] + JSON.stringify(m[2]) + m[3];
    }
  });
  return lines.join("\n").replace(/,(\s*[}\]])/g, "$1");
}
