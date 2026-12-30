// The one-page illustrator for a policy a client already owns (plan: section 5 of
// docs/plans/2026-12-21-lic-pension-illustrator.md, with the findings in section 14).
//
// The advisor's page, the PDF and the client's shared page all draw the same `LicSheet`, so they can
// never disagree. The server builds it for the shared page, which is why it carries no date of birth,
// policy number, nominee, second person's name or option text, and why future rows carry a year and
// an age but no date: a row falls on a birthday, so its date would give the date of birth away.
//
// Figures come from licStatement() asked about today or a future day: no second set of rules.
import { AUTO_END_AGE } from "./licAuto";
import { addMonths, autoRules, fillAuto, licStatement, relevant, type LicFactKey, type LicFacts, type Payout } from "./licBenefits";

export const TILL_AGE_MIN = 75;
export const TILL_AGE_MAX = 100;
export const TILL_AGE_START = 85;
/** Without a date of birth the slider counts years from now. */
const TILL_YEARS_MAX = 40;
const TILL_YEARS_START = 15;

/** Why a policy has no page. `missing` comes with the boxes to fill. */
export type NoSheetReason = "kind" | "closed" | "paid_up" | "not_started" | "young" | "missing";

export interface LicSheetRow {
  age: number | null;
  year: number;
  paidIn: number;
  received: number;
  death: number;
  net: number;
}

export interface LicSheet {
  name: string;
  planNo: number | null;
  kind: "pension" | "income";
  /** YYYY-MM: the day is left out. */
  bought: string;
  asOf: string;
  /** Completed years today. Null without a date of birth. */
  age: number | null;
  single: boolean;
  paidIn: number;
  paidCount: number;
  received: number;
  receivedCount: number;
  next: Payout | null;
  pays: { amount: number; everyMonths: number; forLife: boolean; until: string | null };
  risesPct: number | null;
  death: { kind: "none" | "exact" | "at_least"; amount: number };
  /** received + death - paidIn. With "at least" on death it is the least it can be. */
  net: number;
  afterBoth: boolean;
  secondShare: number | null;
  guaranteedTill: string | null;
  maturity: { date: string; kind: "exact" | "at_least" | null; amount: number | null } | null;
  /** For a plan whose income follows from the sum assured (licAuto.ts); absent for every other policy. */
  auto?: {
    /** Year and month the income begins, while it has not. */
    from: string | null;
    /** Ages worked out from LIC's sheet, not a date of birth: they can be out by a year. */
    ageFromSheet: boolean;
    premiumsLeft: boolean;
    /** Bonuses typed so far. `paid`: the month they are paid in one sum, or null when they stay till death. */
    bonus: { amount: number; paid: string | null } | null;
  };
  /** Null when the amount on death is "at least" and not known to be a floor: then nothing is shown for the future. */
  till: { by: "age" | "year"; value: number; min: number; max: number } | null;
  rows: LicSheetRow[];
  /** Ages (or calendar years without a date of birth), whole numbers. */
  bar: { by: "age" | "year"; from: number; paidTill: number; paysFrom: number; now: number; to: number };
}

export type LicSheetResult = { sheet: LicSheet } | { sheet: null; reason: NoSheetReason; missing: LicFactKey[] };

export interface LicSheetInput extends LicFacts {
  planNo?: number | null;
  dob?: string | null;
}

/** Completed years on a day. */
export function ageOn(dob: string, on: string): number {
  return Number(on.slice(0, 4)) - Number(dob.slice(0, 4)) - (on.slice(5, 10) < dob.slice(5, 10) ? 1 : 0);
}

const round2 = (n: number) => Math.round(n * 100) / 100;

export function licSheet(typed: LicSheetInput, today: string, opts: { name: string; till?: number | null }): LicSheetResult {
  const no = (reason: NoSheetReason, missing: LicFactKey[] = []): LicSheetResult => ({ sheet: null, reason, missing });
  const raw = fillAuto(typed);
  const auto = autoRules(raw);
  const b = relevant(raw);
  const kind = b.benefitKind;
  if (kind !== "pension" && kind !== "income") return no("kind");
  const s = licStatement(raw, today)!;
  if (s.view.closed) return no("closed");
  if (s.askLic) return no("paid_up");
  // The end of an income plan is not needed for a figure when the agent has not typed it, but the
  // future table would run past it, so every missing box is asked for.
  const missing: LicFactKey[] = [...s.missing];
  for (const k of ["commencement", "payoutUntil"] as const) if (b[k] == null && !missing.includes(k)) missing.push(k);
  if (missing.length || !s.paidIn || !s.received || !s.death) return no("missing", missing);
  const start = b.commencement!.slice(0, 10);
  // A waiting pension or income: what is paid on death before it starts follows other rules.
  if (!auto && s.received.count === 0 && (kind !== "pension" || (b.defermentYears ?? 0) > 0 || start > today)) return no("not_started");

  // An unlikely date (in the future, or 120 years ago) is treated as not typed.
  const sheetDob = auto && !raw.dob && raw.term! <= AUTO_END_AGE ? addMonths(start, -12 * (AUTO_END_AGE - raw.term!)) : null;
  const dobText = sheetDob ?? (raw.dob ? raw.dob.slice(0, 10) : null);
  const dob = dobText && dobText <= start && ageOn(dobText, today) < TILL_AGE_MAX ? dobText : null;
  const by = dob ? "age" as const : "year" as const;
  const thisYear = Number(today.slice(0, 4));
  const ageNow = dob ? ageOn(dob, today) : null;
  // A child's cover may not have begun, so the sum assured is not yet the least that is paid.
  if (auto && ageNow != null && ageNow < 8) return no("young");
  const unit = (iso: string) => (dob ? ageOn(dob, iso) : Number(iso.slice(0, 4)));
  /** The day the person turns that age, or this day in that year. */
  const dayAt = (v: number) => (dob ? addMonths(dob, v * 12) : addMonths(today, (v - thisYear) * 12));

  const premiumsEnd = b.mode === "S" ? start : addMonths(start, b.payingTerm! * 12);
  // A typed exact amount on death is the whole amount: a bonus is never added to it a second time.
  const bonus = auto && s.death.kind === "at_least" && b.accruedKind === "bonus" && b.accruedAmount ? b.accruedAmount : 0;
  const lump = !!auto?.bonusPaidWhenPremiumsEnd;
  const deathOn = (on: string) => (s.death!.kind === "none" ? 0 : s.death!.amount ?? 0) + (lump && on >= premiumsEnd ? 0 : bonus);
  const receivedOn = (amount: number, on: string) => round2(amount + (lump && on >= premiumsEnd ? bonus : 0));
  const deathAmount = deathOn(today);
  const received = receivedOn(s.received.amount, today);
  const net = (got: number, death: number, paid: number) => round2(got + death - paid);

  // The policy itself may end first: the last payout date, or an income plan's maturity.
  const ends = [b.payoutEnd, kind === "income" && b.maturity ? (auto ? addMonths(b.maturity, -12) : b.maturity) : null].filter((d): d is string => !!d).map((d) => d.slice(0, 10)).sort()[0] ?? null;

  let till: LicSheet["till"] = null;
  const rows: LicSheetRow[] = [];
  if (s.death.kind !== "at_least" || auto) {
    const now = dob ? ageNow! : thisYear;
    let max = dob ? TILL_AGE_MAX : thisYear + TILL_YEARS_MAX;
    // The last birthday (or this day of the year) the policy is still in force.
    while (ends && max > now && dayAt(max) > ends) max--;
    const min = Math.min(Math.max(dob ? TILL_AGE_MIN : now + 1, now + 1), max);
    if (max > now) {
      const wanted = opts.till != null && Number.isInteger(opts.till) && (dob ? opts.till <= TILL_AGE_MAX : opts.till > TILL_AGE_MAX)
        ? opts.till : dob ? TILL_AGE_START : now + TILL_YEARS_START;
      const value = Math.min(Math.max(wanted, min), max);
      till = { by, value, min, max };
      const points: number[] = [];
      // A long life ahead: every ten years, so the PDF stays on one page.
      const step = auto && value - now > 50 ? 10 : 5;
      if (dob) for (let v = (Math.floor(now / step) + 1) * step; v < value; v += step) points.push(v);
      else for (let v = now + 5; v < value; v += 5) points.push(v);
      points.push(value);
      for (const v of points) {
        const on = dayAt(v);
        const f = licStatement(raw, on)!;
        rows.push({
          age: dob ? v : null, year: Number(on.slice(0, 4)),
          paidIn: f.paidIn!.amount, received: receivedOn(f.received!.amount, on), death: deathOn(on), net: net(receivedOn(f.received!.amount, on), deathOn(on), f.paidIn!.amount),
        });
      }
    }
  }

  const paidTill = premiumsEnd;
  const now = unit(today);
  return {
    sheet: {
      name: opts.name, planNo: raw.planNo ?? null, kind, bought: start.slice(0, 7), asOf: today, age: ageNow,
      single: s.paidIn.single, paidIn: s.paidIn.amount, paidCount: s.paidIn.count,
      received, receivedCount: s.received.count, next: s.next,
      pays: {
        amount: s.next?.amount ?? b.payoutAmount!, everyMonths: b.payoutEveryMonths!,
        forLife: b.payoutUntil === "life", until: b.payoutEnd ? b.payoutEnd.slice(0, 10) : null,
      },
      risesPct: kind === "pension" && b.yearlyIncreasePct ? b.yearlyIncreasePct : null,
      death: { kind: s.death.kind, amount: deathAmount }, net: net(received, deathAmount, s.paidIn.amount),
      afterBoth: s.afterBoth, secondShare: s.afterBoth ? b.secondShare ?? null : null, guaranteedTill: s.guaranteedTill && s.guaranteedTill > today ? s.guaranteedTill : null,
      maturity: s.maturity?.date ? { date: s.maturity.date, kind: s.maturity.kind, amount: s.maturity.amount } : null,
      ...(auto ? { auto: {
        from: s.received.count === 0 ? b.payoutStart!.slice(0, 7) : null, ageFromSheet: !!sheetDob, premiumsLeft: premiumsEnd > today,
        bonus: bonus ? { amount: bonus, paid: lump ? premiumsEnd.slice(0, 7) : null } : null,
      } } : {}),
      till, rows,
      bar: { by, from: unit(start), paidTill: unit(paidTill), paysFrom: unit(b.payoutStart!), now, to: till?.value ?? now },
    },
  };
}

/**
 * The name to suggest for the shared page. LIC often prints "S RAMESH KUMAR", so the first word of
 * three letters or more is used, else the whole name. The advisor can change it.
 */
export function firstNameGuess(name: string): string {
  const words = name.replace(/\((LA|PR?)\)/gi, " ").trim().split(/\s+/);
  return (words.find((w) => w.replace(/[^\p{L}\p{M}]/gu, "").length >= 3) ?? words.join(" ")).slice(0, 40);
}
