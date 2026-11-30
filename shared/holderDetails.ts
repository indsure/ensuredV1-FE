/**
 * The customer's own details read off a policy: date of birth, mobile, email, and (health
 * floaters) each insured member's date of birth. Stored in `clients.holder_details`, never in
 * `report_data` or `extracted_data`: the public share link returns report_data wholesale and
 * the Excel export / bot read extracted_data. Plan: docs/plans/2026-11-30-customer-details-and-families.md
 *
 * Every value here was READ, not confirmed. Nothing writes it into `customers` without the
 * advisor tapping Save.
 */

export type HolderMember = { name: string; dob: string | null; relation: string | null };

export type HolderDetails = {
  /** Who the details below belong to, as printed. */
  name: string | null;
  dob: string | null;
  mobile: string | null;
  email: string | null;
  /** Life/term: the life assured when not the proposer. */
  life_assured_dob?: string | null;
  /** Health floaters: one per insured person. */
  members?: HolderMember[];
};

/** Keys the life/term reader is asked for, kept out of extracted_data. */
export const HOLDER_READ_KEYS = ["proposer_dob", "life_assured_dob", "proposer_mobile", "proposer_email"] as const;

/** Prompt rule shared by every reader, worded as tested on 2026-11-30. */
export const HOLDER_CONTACT_RULE =
  `the CUSTOMER's own details only, read from the policy schedule, proposal form or the customer's address block. ` +
  `NEVER the agent's, intermediary's, broker's, branch's, insurer's, TPA's, helpline or toll-free number, and never a ` +
  `nominee's or appointee's. A mobile is the 10-digit number, without +91 or a leading 0. If a label sits next to the ` +
  `wrong kind of value (for example "Mobile No" followed by an address), or you cannot tell whose detail it is, use null. ` +
  `Dates of birth as YYYY-MM-DD.`;

const RELATIONS = new Set(["self", "spouse", "son", "daughter", "father", "mother", "brother", "sister", "other"]);

const digits = (s: string) => s.replace(/\D/g, "");

/**
 * A real Indian mobile, or null. "1800 266 9725" ends in 8002669725, which looks like a mobile
 * if you only keep the last 10 digits, so the WHOLE number is checked: after dropping one
 * leading +91 / 91 / 0 it must be exactly 10 digits starting 6 to 9. When `docText` is given,
 * those 10 digits must also appear in it (spaces and dashes ignored), so a value the model
 * made up or stitched together is dropped.
 */
export function normaliseMobile(raw: unknown, docText?: string): string | null {
  if (typeof raw !== "string" && typeof raw !== "number") return null;
  const s = String(raw).trim();
  if (!s || /[x*•]/i.test(s)) return null; // masked on the document, e.g. 98******10
  let d = digits(s);
  if (d.length === 12 && d.startsWith("91")) d = d.slice(2);
  else if (d.length === 11 && d.startsWith("0")) d = d.slice(1);
  if (!/^[6-9]\d{9}$/.test(d)) return null;
  if (docText !== undefined && !digits(docText).includes(d)) return null;
  return d;
}

export function normaliseEmail(raw: unknown, docText?: string): string | null {
  if (typeof raw !== "string") return null;
  const e = raw.trim().toLowerCase();
  if (!/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(e)) return null;
  if (docText !== undefined && !docText.toLowerCase().includes(e)) return null;
  return e;
}

/** YYYY-MM-DD that is a real calendar date, after 1900 and not in the future, else null. */
export function normaliseDob(raw: unknown, today: Date = new Date()): string | null {
  if (typeof raw !== "string") return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw.trim());
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
  if (y < 1900 || dt.getTime() > today.getTime()) return null;
  return raw.trim();
}

/** Whole years between a DOB and a date. */
export function ageOn(dob: string, on: string | Date): number | null {
  const b = new Date(dob + "T00:00:00Z");
  const t = typeof on === "string" ? new Date(on.slice(0, 10) + "T00:00:00Z") : on;
  if (Number.isNaN(b.getTime()) || Number.isNaN(t.getTime())) return null;
  let a = t.getUTCFullYear() - b.getUTCFullYear();
  const md = (t.getUTCMonth() - b.getUTCMonth()) * 100 + (t.getUTCDate() - b.getUTCDate());
  if (md < 0) a--;
  return a;
}

/**
 * Keep a DOB only if it agrees with an age the same document states. `age` is the printed age
 * on `on` (policy start for life/term, today for a health schedule). Insurers round age to the
 * nearest or the next birthday, so a gap of 1 year is allowed. With no age to compare, keep it.
 */
export function dobAgreesWithAge(dob: string, age: unknown, on: string | Date | null): boolean {
  const n = typeof age === "number" ? age : Number(String(age ?? "").replace(/[^0-9.]/g, ""));
  if (!Number.isFinite(n) || n <= 0 || !on) return true;
  const real = ageOn(dob, on);
  return real === null ? true : Math.abs(real - n) <= 1;
}

/**
 * The day the CURRENT policy year began: expiry minus the term, plus a day. A health schedule
 * prints each member's age for this year. `policy_inception_date` is no use here: on a renewed
 * policy it is the day cover first began, years earlier (a 2022 start with this year's ages
 * failed every correct DOB in testing).
 */
export function currentPeriodStart(expiry: unknown, tenureYears: unknown): string | null {
  if (typeof expiry !== "string" || !/^\d{4}-\d{2}-\d{2}/.test(expiry)) return null;
  const years = Number(tenureYears);
  const n = Number.isFinite(years) && years >= 1 && years <= 5 ? Math.round(years) : 1;
  const d = new Date(expiry.slice(0, 10) + "T00:00:00Z");
  if (Number.isNaN(d.getTime())) return null;
  d.setUTCFullYear(d.getUTCFullYear() - n);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

/** Life / term: pull the four read keys out of the model's object into holder details. */
export function holderFromDataEntry(
  parsed: Record<string, any>,
  docText: string,
  extracted: { policyholder_name?: any; age_at_entry?: any; start_date?: any; life_assured_name?: any },
): HolderDetails | null {
  let dob = normaliseDob(parsed.proposer_dob);
  let laDob = normaliseDob(parsed.life_assured_dob);
  // age_at_entry is the LIFE ASSURED's age, so it checks laDob, and dob only when they are one person.
  const samePerson =
    !extracted.life_assured_name ||
    String(extracted.life_assured_name).toLowerCase().replace(/\W/g, "") ===
      String(extracted.policyholder_name ?? "").toLowerCase().replace(/\W/g, "");
  if (laDob && !dobAgreesWithAge(laDob, extracted.age_at_entry, extracted.start_date ?? null)) laDob = null;
  if (dob && samePerson && !dobAgreesWithAge(dob, extracted.age_at_entry, extracted.start_date ?? null)) dob = null;
  const out: HolderDetails = {
    name: typeof extracted.policyholder_name === "string" ? extracted.policyholder_name.trim() || null : null,
    dob,
    mobile: normaliseMobile(parsed.proposer_mobile, docText),
    email: normaliseEmail(parsed.proposer_email, docText),
    life_assured_dob: laDob,
  };
  return out.dob || out.mobile || out.email || out.life_assured_dob ? out : null;
}

/**
 * Health: pull the details out of `identity` and DELETE them from it, so the report object
 * that gets stored and shared never carries them. Mutates `identity`.
 */
export function takeHolderFromHealthIdentity(
  identity: any,
  docText: string,
  /** The date the schedule's ages are stated on: currentPeriodStart(), else today. */
  agesOn: string | Date | null,
  today: Date = new Date(),
): HolderDetails | null {
  if (!identity || typeof identity !== "object") return null;
  const ages: unknown[] = Array.isArray(identity.ages) ? identity.ages : [];
  const names: unknown[] = Array.isArray(identity.insured_names) ? identity.insured_names : [];
  const members: HolderMember[] = [];
  if (Array.isArray(identity.members)) {
    for (const m of identity.members) {
      const name = typeof m?.name === "string" ? m.name.trim() : "";
      if (!name) continue;
      let dob = normaliseDob(m?.dob, today);
      // The schedule's printed age for the same person, matched by position in insured_names.
      const i = names.findIndex((n) => String(n).toLowerCase().trim() === name.toLowerCase());
      if (dob && i >= 0 && !dobAgreesWithAge(dob, ages[i], agesOn ?? today)) dob = null;
      const rel = typeof m?.relation === "string" ? m.relation.toLowerCase().trim() : "";
      members.push({ name, dob, relation: RELATIONS.has(rel) ? rel : null });
    }
  }
  const proposerName = typeof identity.proposer_name === "string" ? identity.proposer_name.trim() || null : null;
  let dob = normaliseDob(identity.proposer_dob, today);
  const self = proposerName ? members.find((m) => m.name.toLowerCase() === proposerName.toLowerCase()) : undefined;
  if (dob && self && self.dob === null) dob = null; // the same date failed the age check above
  const out: HolderDetails = {
    name: proposerName,
    dob,
    mobile: normaliseMobile(identity.proposer_mobile, docText),
    email: normaliseEmail(identity.proposer_email, docText),
    members: members.length ? members : undefined,
  };
  for (const k of ["members", "proposer_name", "proposer_dob", "proposer_mobile", "proposer_email"]) delete identity[k];
  return out.dob || out.mobile || out.email || members.some((m) => m.dob) ? out : null;
}

/** A floater member with a birthday, for the Home reminder. The wish goes to the holder's phone. */
export type MemberBirthday = {
  id: string;
  name: string;
  dob: string;
  relation: string | null;
  /** The customer (or policyholder) whose policy lists this member. */
  holder: string | null;
  phone: string | null;
};

/**
 * Floater members whose DOB passed the age check, minus anyone who is the holder themself or
 * already a customer in their own right (they get their own reminder from customers.dob).
 * A floater stays ONE customer (founder, 2026-11-30), so members are never customers here.
 */
export function floaterBirthdays(
  policies: { id: string; customer_id: string | null; client_phone: string | null; holder_details: HolderDetails | null }[],
  customers: Map<string, { name: string | null; phone: string | null }>,
  sameName: (a: string | null | undefined, b: string | null | undefined) => boolean,
): MemberBirthday[] {
  const out: MemberBirthday[] = [];
  const seen = new Set<string>();
  const allCustomers = [...customers.values()];
  for (const p of policies) {
    const members = p.holder_details?.members;
    if (!Array.isArray(members)) continue;
    const owner = p.customer_id ? customers.get(p.customer_id) : undefined;
    const holder = owner?.name ?? p.holder_details?.name ?? null;
    const phone = owner?.phone || p.client_phone || p.holder_details?.mobile || null;
    members.forEach((m, i) => {
      if (!m?.dob || !m.name) return;
      if (m.relation === "self" || sameName(m.name, holder)) return;
      if (allCustomers.some((c) => sameName(c.name, m.name))) return;
      const key = `${m.name.toLowerCase().replace(/\s+/g, " ").trim()}|${m.dob}`;
      if (seen.has(key)) return; // the same person on two policies (renewal, top-up)
      seen.add(key);
      out.push({ id: `${p.id}:${i}`, name: m.name, dob: m.dob, relation: m.relation, holder, phone });
    });
  }
  return out;
}
