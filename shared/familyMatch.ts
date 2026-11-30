/**
 * Family suggestion rules, shared so they can be tested with the server suite. Pure: no
 * database. The portal's lib/families.ts adds the reads and writes.
 * Plan: docs/plans/2026-11-30-customer-details-and-families.md (section 11 fixes 12, 13).
 *
 * A surname alone is never enough (two Shahs are not a family), and words that many people
 * share as a middle name (Kumar, Kaur, Singh, Devi, Bhai, Ben, Bai) never count as a match.
 */
import { nameTokens, phoneKey, sameName } from "./personNames";

/** The slice of a customer these rules read. */
export type FamilyPerson = { id: string; name: string; phone: string | null; email: string | null; family_id?: string | null };

/** Too common to show a family link on their own. */
export const GENERIC_NAME_WORDS = new Set(["kumar", "kaur", "singh", "devi", "bhai", "ben", "bai"]);

export type FamilyReason =
  | { key: "middle_is_first"; who: string; name: string } // who's middle name is name
  | { key: "same_middle"; name: string }
  | { key: "same_phone" }
  | { key: "same_email" }
  | { key: "nominee"; who: string }; // named as nominee on who's policy

export type FamilySuggestion<P extends FamilyPerson = FamilyPerson> = { customer: P; reason: FamilyReason };

type Parsed = { first: string; middles: string[]; last: string };

/** Surname last: "Rohan Girish Mehta". */
function normal(name: string): Parsed | null {
  const w = nameTokens(name);
  return w.length < 2 ? null : { first: w[0], middles: w.slice(1, -1), last: w[w.length - 1] };
}

/** Surname first, as some schedules print it: "MEHTA ROHAN GIRISH". */
function surnameFirst(name: string): Parsed | null {
  const w = nameTokens(name);
  return w.length < 3 ? null : { first: w[1], middles: w.slice(2), last: w[0] };
}

/** Both names normal, or ONE of them surname first. Never both flipped: "Amit Raj Patel" and
 *  "Amit Sunil Raj" would then share a "surname" (Amit) and look related. */
function readings(a: string, b: string): [Parsed, Parsed][] {
  const [na, nb, fa, fb] = [normal(a), normal(b), surnameFirst(a), surnameFirst(b)];
  const out: [Parsed, Parsed][] = [];
  if (na && nb) out.push([na, nb]);
  if (fa && nb) out.push([fa, nb]);
  if (na && fb) out.push([na, fb]);
  return out;
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Why a and b may be one family, or null. Name rules need the same surname. */
export function familyReason(a: FamilyPerson, b: FamilyPerson): FamilyReason | null {
  if (a.id === b.id || sameName(a.name, b.name)) return null;
  for (const [pa, pb] of readings(a.name, b.name)) {
    if (pa.last !== pb.last || pa.first === pb.first) continue;
    const am = pa.middles.filter((m) => !GENERIC_NAME_WORDS.has(m));
    const bm = pb.middles.filter((m) => !GENERIC_NAME_WORDS.has(m));
    if (!GENERIC_NAME_WORDS.has(pb.first) && am.includes(pb.first)) return { key: "middle_is_first", who: a.name, name: cap(pb.first) };
    if (!GENERIC_NAME_WORDS.has(pa.first) && bm.includes(pa.first)) return { key: "middle_is_first", who: b.name, name: cap(pa.first) };
    const shared = am.find((m) => bm.includes(m));
    if (shared) return { key: "same_middle", name: cap(shared) };
  }
  const pa = phoneKey(a.phone);
  if (pa.length === 10 && pa === phoneKey(b.phone)) return { key: "same_phone" };
  const ea = (a.email ?? "").trim().toLowerCase();
  if (ea && ea === (b.email ?? "").trim().toLowerCase()) return { key: "same_email" };
  return null;
}

/** Canonical pair key, the same order the database stores (customer_a < customer_b). */
export const pairKey = (x: string, y: string) => (x < y ? `${x}|${y}` : `${y}|${x}`);

/**
 * People who may be family with `me`. Skips people already in my family and pairs the advisor
 * said are not family. `nominees` = nominee names on my own policies.
 */
export function familySuggestions<P extends FamilyPerson>(
  me: P,
  all: P[],
  dismissed: Set<string>,
  nominees: string[] = [],
  limit = 5,
): FamilySuggestion<P>[] {
  const out: FamilySuggestion<P>[] = [];
  for (const c of all) {
    if (c.id === me.id) continue;
    if (me.family_id && c.family_id === me.family_id) continue;
    if (dismissed.has(pairKey(me.id, c.id))) continue;
    const nominee = nominees.some((n) => sameName(n, c.name));
    const reason: FamilyReason | null = nominee ? { key: "nominee", who: me.name } : familyReason(me, c);
    if (reason) out.push({ customer: c, reason });
    if (out.length >= limit) break;
  }
  return out;
}

/** "Mehta family", from the shared surname (last word of the first name given). */
export function familyNameFor(c: FamilyPerson): string {
  const w = nameTokens(c.name);
  return `${cap(w[w.length - 1] ?? c.name.trim())} family`;
}

