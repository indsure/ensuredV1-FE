/**
 * What a policy's commission is worked out from: its premium and its start date.
 * Plan: docs/plans/2026-12-16-broker-commission-earnings.md, sections 18.2 and 18.11 (findings 2, 4).
 *
 * Time-free on purpose: the answer for a policy never changes with today's date, so an old life
 * policy that is now paid up keeps the commission it earned. (Home's "premium on book",
 * frontend lib/business.ts, is a different question, "what is in force today", and stays there.)
 *
 * - The premium is the one PRINTED on the policy (founder, D17), for one policy period:
 *   yearly products their yearly figure, one-time products and single premiums the printed
 *   amount, life and term their yearly premium (first-year commission only, D7).
 * - Nothing is guessed: a premium or a date that is not on record gives null, and the policy is
 *   listed as "needs a premium" / "needs a date", never counted as zero.
 * - Money in whole paise. Dates as "YYYY-MM-DD".
 *
 * Zero imports: the server, the portal and the playground all use this file.
 */

export type PerYear = 1 | 2 | 4 | 12 | "single";

/** Same reading as frontend lib/policyValue.ts readFrequency. */
export function readFrequency(raw: unknown): PerYear | null {
  const s = String(raw ?? "").toLowerCase().trim();
  if (!s) return null;
  if (/single|one.?time|lump/.test(s)) return "single";
  if (/month/.test(s)) return 12;
  if (/quarter/.test(s)) return 4;
  if (/half|semi|six/.test(s)) return 2;
  if (/annual|year/.test(s)) return 1;
  return null;
}

/** Rupees from a number or printed text ("23,456", "₹ 18,000.00"); null unless above zero. */
export function parseRupees(raw: unknown): number | null {
  if (raw == null || raw === "") return null;
  const n = typeof raw === "number" ? raw : Number(String(raw).replace(/[^\d.]/g, ""));
  return Number.isFinite(n) && n > 0 ? n : null;
}

export const ONE_TIME_TYPES = new Set(["travel", "marine", "contractor_all_risk"]);
const LIFE_TYPES = new Set(["life", "term"]);

/** The few fields this needs, selected by path: never the whole report. */
export interface BaseRow {
  insurance_type: string | null;
  expiry_date?: string | null;
  x_premium?: unknown;
  x_annual?: unknown;
  x_freq?: string | null;
  h_premium?: { amount?: unknown; frequency?: unknown } | null;
  /** Life and term: commencement date. */
  x_start?: string | null;
  /** Motor, property, fire, marine, other (and some hand-typed health). */
  x_policy_start?: string | null;
  x_trip_start?: string | null;
  x_project_start?: string | null;
  /** Health report: policy_timeline.policy_expiry_date and policy_tenure_years. */
  h_expiry?: string | null;
  h_tenure?: unknown;
}

const toPaise = (rupees: number) => Math.round(rupees * 100);

/** The premium the advisor's rate applies to, in paise, or null when it is not on record. */
export function printedPremiumPaise(r: BaseRow): number | null {
  const type = r.insurance_type || "health";
  if (ONE_TIME_TYPES.has(type)) {
    const amount = parseRupees(r.x_premium);
    return amount == null ? null : toPaise(amount);
  }
  if (LIFE_TYPES.has(type)) {
    const amount = parseRupees(r.x_premium);
    const annual = parseRupees(r.x_annual);
    const freq = readFrequency(r.x_freq);
    if (freq === "single") {
      const v = amount ?? annual;
      return v == null ? null : toPaise(v);
    }
    if (annual != null) return toPaise(annual);
    // An instalment with no readable frequency is not turned into a yearly figure.
    if (amount != null && freq != null) return toPaise(amount * freq);
    return null;
  }
  const health = type === "health";
  const amount = health ? parseRupees(r.h_premium?.amount) ?? parseRupees(r.x_premium) : parseRupees(r.x_premium);
  if (amount == null) return null;
  const freq = readFrequency(health ? r.h_premium?.frequency ?? r.x_freq : r.x_freq);
  if (freq === "single") return toPaise(amount);
  return toPaise(amount * (freq ?? 1));
}

/* ── Dates ── */

const ISO = /^(\d{4})-(\d{2})-(\d{2})/;

/** "YYYY-MM-DD" from a stored date, or null. Accepts "2026-04-01T00:00:00Z" too. */
export function isoDate(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const m = ISO.exec(raw.trim());
  if (!m) return null;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return Number.isNaN(d.getTime()) || d.getUTCDate() !== +m[3] ? null : `${m[1]}-${m[2]}-${m[3]}`;
}

export function addDays(iso: string, days: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

export function addYears(iso: string, years: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  // 29 February plus a year lands on 28 February, not 1 March.
  const last = new Date(Date.UTC(y + years, m, 0)).getUTCDate();
  return new Date(Date.UTC(y + years, m - 1, Math.min(d, last))).toISOString().slice(0, 10);
}

/** Whole days from a to b ("2026-01-01" to "2026-01-31" is 30). */
export function daysBetween(a: string, b: string): number {
  const t = (s: string) => { const [y, m, d] = s.split("-").map(Number); return Date.UTC(y, m - 1, d); };
  return Math.round((t(b) - t(a)) / 86_400_000);
}

/** Today in India, "YYYY-MM-DD". */
export function todayInIndia(now: Date = new Date()): string {
  return new Date(now.getTime() + 330 * 60_000).toISOString().slice(0, 10);
}

/** 1 April of the financial year that holds `iso`. */
export function financialYearStart(iso: string): string {
  const [y, m] = iso.split("-").map(Number);
  return `${m >= 4 ? y : y - 1}-04-01`;
}

/**
 * The day this policy's current period started: what puts its commission in a month and from
 * which money is expected. Per type, from the field that type actually stores
 * (backend/server/services/extractionFields.ts). Health reports keep only the cover end and the
 * number of years: start = end minus the years plus one day, one year when the years are not
 * stated (the policy page shows the date used, and it can be changed there).
 * Null when nothing is on record: "needs a date".
 */
export function periodStart(r: BaseRow): string | null {
  const type = r.insurance_type || "health";
  if (LIFE_TYPES.has(type)) return isoDate(r.x_start);
  if (type === "travel") return isoDate(r.x_trip_start);
  if (type === "contractor_all_risk") return isoDate(r.x_project_start);
  const stated = isoDate(r.x_policy_start);
  if (stated) return stated;
  if (type === "health") {
    const end = isoDate(r.h_expiry) ?? isoDate(r.expiry_date);
    if (!end) return null;
    const years = Number(r.h_tenure);
    const n = Number.isInteger(years) && years >= 1 && years <= 5 ? years : 1;
    return addDays(addYears(end, -n), 1);
  }
  return null;
}
