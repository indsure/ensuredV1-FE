/**
 * The "Custom date" filter: From and To, both included, either one may be empty.
 * There is no longest period: a week, five years, past or future all work.
 *
 * Days are compared as YYYY-MM-DD text, never as instants, so a policy due on the
 * To date is in the list at any hour of the day. Relative imports only: tested from
 * backend/server/tests/dateRange.test.ts.
 */
import { isoDay } from "./lifePremium";

export interface DayRange {
  /** What the two boxes hold. Can be a half-typed year (0202-01-01). */
  rawFrom: string;
  rawTo: string;
  /** The days to filter by; null = open on that side. */
  from: string | null;
  to: string | null;
  /** From is after To. */
  wrong: boolean;
  /** At least one usable day and not the wrong way round: filter now. */
  ready: boolean;
}

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const raw = (v: string | null | undefined) => (v && ISO.test(v) && !Number.isNaN(Date.parse(v)) ? v : "");
/** While a year is being typed the box reads 0002, 0020, 0202: not a day to filter by yet. */
const usable = (v: string) => (v >= "1900-01-01" ? v : null);

export function dayRange(from: string | null | undefined, to: string | null | undefined): DayRange {
  const rawFrom = raw(from), rawTo = raw(to);
  const f = usable(rawFrom), t = usable(rawTo);
  const wrong = !!f && !!t && f > t;
  return { rawFrom, rawTo, from: f, to: t, wrong, ready: !wrong && !!(f || t) };
}

/** The calendar day of a stored date, or null when it cannot be read. */
export function toDay(value: unknown): string | null {
  if (!value) return null;
  const s = String(value).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return raw(s.slice(0, 10)) || null;
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : isoDay(d);
}

/** No date on record is never inside a period. */
export function inDays(value: unknown, r: Pick<DayRange, "from" | "to">): boolean {
  const day = toDay(value);
  return !!day && (!r.from || day >= r.from) && (!r.to || day <= r.to);
}

/** A YYYY-MM-DD day as a local Date (never parsed as UTC). */
export function dayDate(day: string): Date {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(y, m - 1, d);
}
