// What an LIC policy pays, worked out from the details the agent saved (migrations 047 + 054).
// Plan: docs/plans/2026-12-21-lic-pension-illustrator.md, sections 4.3 and 14 (rules R1 to R8).
//
// Pure code, no database and no words, so the server's tests, every page and the PDF share it.
// Nothing here is guessed: a missing detail makes the answer null, and `missing` names it. No
// screen should read sumAssured, premium or maturity of a saved policy for a total or a label
// without going through `licView`.
//
// Dates are "YYYY-MM-DD" text. `today` is always India's date, passed in by the caller.

import { licAutoPlan, type LicAutoPlan } from "./licAuto";

export type LicPremiumMode = "Y" | "H" | "Q" | "M" | "S";

export const BENEFIT_KINDS = ["pension", "income", "money_back", "lump_sum", "cover_only"] as const;
export type BenefitKind = (typeof BENEFIT_KINDS)[number];

/** The gaps between payouts an agent can choose, in months. */
export const PAYOUT_GAPS = [1, 3, 6, 12, 24, 36, 48, 60] as const;

export type PolicyState = "paid_up" | "surrendered" | "claimed";

/** The boxes added by migration 054. */
export const BENEFIT_FIELDS = [
  "benefitKind", "annuityOption", "defermentYears", "payoutAmount", "payoutEveryMonths", "payoutStart",
  "payoutUntil", "payoutEnd", "guaranteedYears", "yearlyIncreasePct", "secondName", "secondShare",
  "deathKind", "deathAmount", "maturityKind", "maturityAmount", "accruedKind", "accruedAmount",
  "accruedAsOf", "policyState", "stateDate",
] as const;
export type BenefitField = (typeof BENEFIT_FIELDS)[number];

/** A saved policy's details. Every field may be missing: an older server does not send 054's. */
export interface LicFacts {
  /** Only to know a plan whose income follows from the sum assured (licAuto.ts). */
  planNo?: number | null;
  mode?: LicPremiumMode | null;
  premium?: number | null;
  term?: number | null;
  payingTerm?: number | null;
  sumAssured?: number | null;
  commencement?: string | null;
  maturity?: string | null;
  benefitKind?: BenefitKind | null;
  annuityOption?: string | null;
  defermentYears?: number | null;
  payoutAmount?: number | null;
  payoutEveryMonths?: number | null;
  payoutStart?: string | null;
  payoutUntil?: "life" | "date" | null;
  payoutEnd?: string | null;
  guaranteedYears?: number | null;
  yearlyIncreasePct?: number | null;
  secondName?: string | null;
  secondShare?: number | null;
  deathKind?: "none" | "exact" | "at_least" | null;
  deathAmount?: number | null;
  maturityKind?: "exact" | "at_least" | null;
  maturityAmount?: number | null;
  accruedKind?: "additions" | "bonus" | "income_left" | null;
  accruedAmount?: number | null;
  accruedAsOf?: string | null;
  policyState?: PolicyState | null;
  stateDate?: string | null;
}
export type LicFactKey = keyof LicFacts;

/* ── which boxes belong to which kind ─────────────────────────────────── */

const PREMIUM: LicFactKey[] = ["premium", "mode", "payingTerm", "commencement"];
const PAYOUT: LicFactKey[] = ["payoutAmount", "payoutEveryMonths", "payoutStart", "payoutUntil", "payoutEnd"];
const DEATH: LicFactKey[] = ["deathKind", "deathAmount"];
const ACCRUED: LicFactKey[] = ["accruedKind", "accruedAmount", "accruedAsOf"];
const STATE: LicFactKey[] = ["policyState", "stateDate"];
const COVER: LicFactKey[] = ["sumAssured", "term", "maturity"];
const MATURITY: LicFactKey[] = ["maturityKind", "maturityAmount"];

const FIELDS_OF: Record<BenefitKind, ReadonlySet<LicFactKey>> = {
  pension: new Set<LicFactKey>([
    "benefitKind", ...PREMIUM, "defermentYears", ...PAYOUT, "guaranteedYears", "yearlyIncreasePct",
    "secondName", "secondShare", "annuityOption", ...DEATH, ...ACCRUED, ...STATE,
  ]),
  income: new Set<LicFactKey>(["benefitKind", ...PREMIUM, ...COVER, ...PAYOUT, "annuityOption", ...DEATH, ...MATURITY, ...ACCRUED, ...STATE]),
  money_back: new Set<LicFactKey>(["benefitKind", ...PREMIUM, ...COVER, ...PAYOUT, ...DEATH, ...MATURITY, ...ACCRUED, ...STATE]),
  lump_sum: new Set<LicFactKey>(["benefitKind", ...PREMIUM, ...COVER, ...DEATH, ...MATURITY, ...ACCRUED, ...STATE]),
  cover_only: new Set<LicFactKey>(["benefitKind", ...PREMIUM, ...COVER, ...DEATH, ...STATE]),
};
/** "What does this policy pay?" not answered: only the details that existed before 054. */
const FIELDS_UNANSWERED: ReadonlySet<LicFactKey> = new Set<LicFactKey>([...PREMIUM, ...COVER]);

/** Does this box belong to this kind of policy? */
export function fieldApplies(kind: BenefitKind | null | undefined, key: LicFactKey): boolean {
  return (kind ? FIELDS_OF[kind] : FIELDS_UNANSWERED).has(key);
}

/**
 * The details with every box that does not belong to the chosen kind emptied. Changing the answer
 * from Pension to Lump sum hides the pension boxes but keeps what was typed in them, so every rule
 * below starts here and an old value can never count, whichever way the answer was changed.
 */
export function relevant(raw: LicFacts): LicFacts {
  const out: LicFacts = {};
  for (const k of Object.keys(raw) as LicFactKey[]) {
    if (fieldApplies(raw.benefitKind, k)) (out as Record<string, unknown>)[k] = raw[k];
  }
  if (out.mode === "S") out.payingTerm = null;
  if (out.payoutUntil !== "date") out.payoutEnd = null;
  if (out.deathKind == null || out.deathKind === "none") out.deathAmount = null;
  if (out.policyState == null) out.stateDate = null;
  return out;
}

/* ── dates ────────────────────────────────────────────────────────────── */

const pad = (n: number) => String(n).padStart(2, "0");

/** The same day `months` later, or that month's last day: 31 Jan + 1 is 28 Feb, + 2 is 31 Mar. */
export function addMonths(iso: string, months: number): string {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  const i = y * 12 + (m - 1) + months;
  const yy = Math.floor(i / 12);
  const mm = i - yy * 12;
  const last = new Date(Date.UTC(yy, mm + 1, 0)).getUTCDate();
  return `${yy}-${pad(mm + 1)}-${pad(Math.min(d, last))}`;
}

const day = (s: string | null | undefined): string | null => (s ? s.slice(0, 10) : null);
const earliest = (...ds: (string | null)[]): string | null =>
  ds.reduce<string | null>((a, b) => (b && (!a || b < a) ? b : a), null);
/** Monthly for a hundred years is 1,200 dates: a stop for bad data, never reached by real data. */
const MAX_DATES = 2000;

/* ── plans whose income follows from the sum assured ───────────────────── */

/** The plan's rules, when this policy is one they fit: yearly income, premiums over a term it was sold with. */
export function autoRules(raw: LicFacts): LicAutoPlan | null {
  const plan = licAutoPlan(raw.planNo);
  if (!plan || raw.benefitKind !== "income" || !raw.mode || raw.mode === "S") return null;
  return raw.payingTerm != null && plan.payingTerms.includes(raw.payingTerm) && raw.term != null && raw.term > raw.payingTerm ? plan : null;
}

/**
 * Fills the EMPTY boxes that follow from the sum assured. What the agent typed always wins, and what
 * is filled is never saved, so changing the sum assured later cannot leave an old income behind.
 */
export function fillAuto<T extends LicFacts>(raw: T): T {
  const plan = autoRules(raw);
  if (!plan || !raw.sumAssured || !raw.commencement) return raw;
  const out: T = { ...raw };
  if (out.payoutAmount == null) out.payoutAmount = Math.round(raw.sumAssured * plan.ratePct) / 100;
  if (out.payoutEveryMonths == null) out.payoutEveryMonths = 12;
  if (out.payoutStart == null) out.payoutStart = addMonths(raw.commencement, raw.payingTerm! * 12 + plan.firstAfterMonths);
  if (out.payoutUntil == null) out.payoutUntil = "life";
  if (out.maturity == null) out.maturity = addMonths(raw.commencement, raw.term! * 12);
  // Bonuses come on top, so the sum assured is the least that is paid.
  if (out.deathKind == null) { out.deathKind = "at_least"; out.deathAmount = raw.sumAssured; }
  if (out.maturityKind == null && out.maturityAmount == null) { out.maturityKind = "at_least"; out.maturityAmount = raw.sumAssured; }
  return out;
}

/* ── premiums ─────────────────────────────────────────────────────────── */

const PER_YEAR: Record<LicPremiumMode, number> = { Y: 1, H: 2, Q: 4, M: 12, S: 0 };

export type HowPaid = "single" | "limited" | "regular";

/** How it was paid for, worked out from the frequency and terms: never saved twice. */
export function howPaid(raw: LicFacts): HowPaid | null {
  const b = relevant(raw);
  if (b.mode === "S") return "single";
  if (b.payingTerm == null) return null;
  const whole = b.benefitKind === "pension" ? b.defermentYears : b.term;
  if (whole == null) return "limited";
  return b.payingTerm >= whole ? "regular" : "limited";
}

/** The day the paying term is over: every premium falls due before it. Null when not known. */
function premiumsEnd(b: LicFacts): string | null {
  return b.commencement && b.payingTerm != null ? addMonths(b.commencement, b.payingTerm * 12) : null;
}

/* ── is it still running? ─────────────────────────────────────────────── */

export type LicState = "running" | "paid_up" | "surrendered" | "claimed" | "ended";

export interface LicView {
  kind: BenefitKind | null;
  state: LicState;
  /** No longer in force: surrendered, claim paid, matured, or its last payout date has passed. */
  closed: boolean;
  /** When it closed or became paid-up, if typed; for "ended", its maturity or last payout date. */
  stateDate: string | null;
  /** Life cover that counts in totals. Null for a pension, a closed or paid-up policy, or not typed. */
  cover: number | null;
  /** A pension has no life cover to ask for, so it is never "cover not known". */
  noCoverToShow: boolean;
  /** Premium for a year while premiums are still being paid. */
  yearly: number | null;
  /** A single premium, as paid. Null for a pension's purchase price: that is not yearly business. */
  once: number | null;
  /** Nothing more to pay and nothing to add to a premium total, so it is not "no premium on file". */
  nothingDue: boolean;
}

/** One saved policy as every list, total and report counts it (rules R5 to R7). */
export function licView(raw: LicFacts, today: string): LicView {
  const b = relevant(raw);
  const kind = b.benefitKind ?? null;
  const pension = kind === "pension";
  const endsOn = day(pension ? b.payoutEnd : b.maturity);
  const ended = !!endsOn && endsOn < today;
  const state: LicState =
    b.policyState === "surrendered" || b.policyState === "claimed" ? b.policyState
      : ended ? "ended"
        : b.policyState === "paid_up" ? "paid_up" : "running";
  const closed = state !== "running" && state !== "paid_up";
  const last = premiumsEnd(b);
  const paying = state === "running" && b.mode !== "S" && !(last && last <= today);
  const times = b.mode ? PER_YEAR[b.mode] : 0;
  const yearly = paying && b.premium != null && times ? b.premium * times : null;
  const once = !closed && !pension && b.mode === "S" && b.premium ? b.premium : null;
  return {
    kind, state, closed,
    stateDate: state === "ended" ? endsOn : state === "running" ? null : day(b.stateDate),
    cover: !pension && state === "running" && b.sumAssured ? b.sumAssured : null,
    noCoverToShow: pension,
    yearly, once,
    nothingDue: closed || state === "paid_up" || (b.mode === "S" ? pension : !!last && last <= today),
  };
}

/* ── the statement: paid in, received, next, on death ─────────────────── */

export interface Payout { date: string; amount: number }

const PAYS_OUT: ReadonlySet<BenefitKind> = new Set<BenefitKind>(["pension", "income", "money_back"]);

/** The k-th payout (0 = the first). A rise is simple: the same amount is added every full year. */
function payoutAt(b: LicFacts, k: number): Payout {
  const months = k * b.payoutEveryMonths!;
  const pct = b.benefitKind === "pension" ? b.yearlyIncreasePct ?? 0 : 0;
  const amount = b.payoutAmount! * (1 + (pct / 100) * Math.floor(months / 12));
  return { date: addMonths(b.payoutStart!, months), amount: Math.round(amount * 100) / 100 };
}

const payoutsTyped = (b: LicFacts) =>
  b.payoutAmount != null && !!b.payoutEveryMonths && !!b.payoutStart && !(b.payoutUntil === "date" && !b.payoutEnd);

export interface LicStatement {
  view: LicView;
  /** Single premium: what was paid. Otherwise what fell due so far, if every premium was paid. */
  paidIn: { amount: number; count: number; single: boolean } | null;
  /** Payouts whose date has come, by the schedule. Null when it cannot be worked out. */
  received: { amount: number; count: number } | null;
  next: Payout | null;
  /** Null when not typed, or when the policy is closed or paid-up. */
  death: { kind: "none" | "exact" | "at_least"; amount: number | null } | null;
  /** Joint life: the amount on death is paid after both have died. */
  afterBoth: boolean;
  /** The last guaranteed payout: until then the family gets the pension if the person dies. */
  guaranteedTill: string | null;
  maturity: { date: string | null; kind: "exact" | "at_least" | null; amount: number | null } | null;
  accrued: { kind: "additions" | "bonus" | "income_left"; amount: number; asOf: string | null } | null;
  /** Paid-up: LIC lowers cover and payouts, so the typed amounts are the old ones. */
  askLic: boolean;
  /** Boxes to fill for the figures above that could not be worked out. */
  missing: LicFactKey[];
}

export function licStatement(typed: LicFacts, today: string): LicStatement | null {
  const raw = fillAuto(typed);
  const b = relevant(raw);
  if (!b.benefitKind) return null;
  const kind = b.benefitKind;
  const view = licView(raw, today);
  const missing: LicFactKey[] = [];
  const need = (...ks: LicFactKey[]) => {
    for (const k of ks) if ((b[k] == null || b[k] === "") && !missing.includes(k)) missing.push(k);
  };
  if (b.policyState) need("stateDate");
  // Paid-up or closed with no date: when premiums and payouts stopped is not known.
  const stop = day(b.stateDate);
  const stopKnown = !b.policyState || !!stop;

  // Paid in (R2). A due date on the day the paying term ends is not a premium: 15 yearly premiums are 15.
  let paidIn: LicStatement["paidIn"] = null;
  if (b.mode === "S") {
    need("premium");
    if (b.premium != null) {
      const begun = !b.commencement || b.commencement <= today;
      paidIn = { amount: begun ? b.premium : 0, count: begun ? 1 : 0, single: true };
    }
  } else {
    need("premium", "mode", "commencement", "payingTerm");
    const end = premiumsEnd(b);
    if (b.premium != null && b.mode && end && stopKnown) {
      const step = 12 / PER_YEAR[b.mode];
      const before = earliest(end, stop)!;
      let n = 0;
      while (n < MAX_DATES) {
        const due = addMonths(b.commencement!, n * step);
        if (due > today || due >= before) break;
        n++;
      }
      paidIn = { amount: Math.round(b.premium * n * 100) / 100, count: n, single: false };
    }
  }

  // Payouts (R1, R3). After a policy is paid-up LIC pays less than the typed amount, so none is shown.
  let received: LicStatement["received"] = null;
  let next: Payout | null = null;
  let guaranteedTill: string | null = null;
  if (PAYS_OUT.has(kind)) {
    need("payoutAmount", "payoutEveryMonths", "payoutStart");
    if (b.payoutUntil === "date") need("payoutEnd");
    if (payoutsTyped(b) && stopKnown && b.policyState !== "paid_up") {
      const until = earliest(day(b.payoutEnd), kind === "pension" ? null : day(b.maturity), view.closed ? stop : null);
      let amount = 0;
      let k = 0;
      for (; k < MAX_DATES; k++) {
        const p = payoutAt(b, k);
        if (p.date > today || (until && p.date > until)) break;
        amount += p.amount;
      }
      received = { amount: Math.round(amount * 100) / 100, count: k };
      const after = payoutAt(b, k);
      if (!view.closed && k < MAX_DATES && !(until && after.date > until)) next = after;
      if (b.guaranteedYears && !view.closed) {
        const last = Math.max(0, Math.ceil((b.guaranteedYears * 12) / b.payoutEveryMonths!) - 1);
        guaranteedTill = addMonths(b.payoutStart!, last * b.payoutEveryMonths!);
      }
    }
  }

  const askLic = view.state === "paid_up";
  const live = !view.closed && !askLic;
  if (live) {
    need("deathKind");
    if (b.deathKind && b.deathKind !== "none") need("deathAmount");
    if (kind !== "pension") need("maturity");
    if (kind === "cover_only") need("sumAssured");
  }
  const deathKnown = b.deathKind === "none" || (!!b.deathKind && b.deathAmount != null);
  return {
    view, paidIn, received, next,
    death: live && deathKnown ? { kind: b.deathKind!, amount: b.deathAmount ?? null } : null,
    afterBoth: kind === "pension" && !!(b.secondName || b.secondShare),
    guaranteedTill,
    maturity: kind === "pension" ? null : { date: day(b.maturity), kind: b.maturityKind ?? null, amount: askLic ? null : b.maturityAmount ?? null },
    accrued: b.accruedKind && b.accruedAmount != null ? { kind: b.accruedKind, amount: b.accruedAmount, asOf: day(b.accruedAsOf) } : null,
    askLic, missing,
  };
}

/* ── money coming in, for a customer or a family ──────────────────────── */

export interface LicIncoming {
  /** now = payouts have begun; later = the first is still to come; unknown = first date not typed. */
  starts: "now" | "later" | "unknown";
  /** The next payout, or just the typed amount when its date is not known. */
  amount: number;
  date: string | null;
  everyMonths: number;
  /** A year's money at the next payout's amount. Null when paid less often than once a year. */
  perYear: number | null;
  forLife: boolean;
  /** The last payout date, when the payouts stop on a date. */
  until: string | null;
  death: LicStatement["death"];
  afterBoth: boolean;
  guaranteedTill: string | null;
}

/** What a policy will still pay. Null when nothing more is coming, or not enough is typed. */
export function licIncoming(typed: LicFacts, today: string): LicIncoming | null {
  const raw = fillAuto(typed);
  const s = licStatement(raw, today);
  if (!s || s.view.closed || s.askLic) return null;
  const b = relevant(raw);
  if (!PAYS_OUT.has(b.benefitKind!) || !b.payoutAmount || !b.payoutEveryMonths) return null;
  const common = {
    everyMonths: b.payoutEveryMonths,
    forLife: b.payoutUntil === "life", until: day(b.payoutEnd),
    death: s.death, afterBoth: s.afterBoth, guaranteedTill: s.guaranteedTill,
  };
  if (!payoutsTyped(b)) return { ...common, starts: "unknown", amount: b.payoutAmount, date: null, perYear: null };
  if (!s.next) return null; // the last payout has been paid
  return {
    ...common,
    starts: s.received && s.received.count > 0 ? "now" : "later",
    amount: s.next.amount, date: s.next.date,
    perYear: b.payoutEveryMonths <= 12 ? Math.round(s.next.amount * (12 / b.payoutEveryMonths) * 100) / 100 : null,
  };
}

/** Totals that may be added up: yearly or more often, and the start date is known. */
export function incomingTotals(list: LicIncoming[]): { now: number; later: number } {
  let now = 0;
  let later = 0;
  for (const x of list) {
    if (x.perYear == null) continue;
    if (x.starts === "now") now += x.perYear;
    else if (x.starts === "later") later += x.perYear;
  }
  return { now, later };
}

/* ── help while typing ────────────────────────────────────────────────── */

/** LIC pays a pension at the end of each period: start + waiting years + one gap. Pensions only. */
export function suggestFirstPayout(raw: LicFacts): string | null {
  const b = relevant(raw);
  if (b.benefitKind !== "pension" || !b.commencement || !b.payoutEveryMonths) return null;
  return addMonths(b.commencement, (b.defermentYears ?? 0) * 12 + b.payoutEveryMonths);
}

/** Notes under a box, as codes for `lic_add.check_<code>`. Never a block: the agent may still save. */
export type BenefitCheck =
  | "payout_before_start" | "payout_too_early" | "payout_high" | "payout_end_before_start"
  | "state_future" | "state_before_start";
export const BENEFIT_CHECKS: readonly BenefitCheck[] = [
  "payout_before_start", "payout_too_early", "payout_high", "payout_end_before_start", "state_future", "state_before_start",
];

export function checkBenefits(raw: LicFacts, today: string): Partial<Record<BenefitField, BenefitCheck>> {
  const b = relevant(raw);
  const p: Partial<Record<BenefitField, BenefitCheck>> = {};
  if (b.payoutStart && b.commencement) {
    const usual = suggestFirstPayout(raw);
    if (b.payoutStart <= b.commencement) p.payoutStart = "payout_before_start";
    else if (usual && b.payoutStart < usual) p.payoutStart = "payout_too_early";
  }
  if (b.benefitKind === "pension" && b.mode === "S" && b.premium && b.payoutAmount && b.payoutEveryMonths) {
    if (b.payoutAmount * (12 / b.payoutEveryMonths) > b.premium * 0.25) p.payoutAmount = "payout_high";
  }
  if (b.payoutEnd && b.payoutStart && b.payoutEnd < b.payoutStart) p.payoutEnd = "payout_end_before_start";
  if (b.stateDate) {
    if (b.stateDate > today) p.stateDate = "state_future";
    else if (b.commencement && b.stateDate < b.commencement) p.stateDate = "state_before_start";
  }
  return p;
}
