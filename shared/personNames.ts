/**
 * Name helpers shared by the server (auto-attach) and the portal (suggestions, families).
 * One copy, so the two can never disagree about whether two names are the same person.
 */

/** Words that are a title, not part of the name. */
export const HONORIFICS = new Set([
  "mr", "mrs", "ms", "miss", "shri", "sri", "smt", "dr", "kumari", "master", "baby", "late",
]);

/** Lower-case name words, titles and single letters (initials) removed. Latin letters only. */
export function nameTokens(s: string | null | undefined): string[] {
  return (s ?? "")
    .toLowerCase()
    .replace(/[^a-z\s]/g, " ")
    .split(/\s+/)
    .filter((t) => t.length > 1 && !HONORIFICS.has(t));
}

/**
 * Strictly the same name: the same words, in any order ("Shah Vikas" = "Mr. Vikas Shah"), and at
 * least two of them. Strict on purpose: this is what lets the server attach a policy without
 * asking, so "Vikas Shah" is NOT the same as "Vikas Kumar Shah".
 */
export function sameName(a: string | null | undefined, b: string | null | undefined): boolean {
  const x = [...new Set(nameTokens(a))].sort();
  const y = [...new Set(nameTokens(b))].sort();
  return x.length >= 2 && x.length === y.length && x.every((t, i) => t === y[i]);
}

/** Last 10 digits, for comparing numbers already stored (+91 / 0 prefixes). */
export function phoneKey(s: string | null | undefined): string {
  const d = (s ?? "").replace(/\D/g, "");
  return d.length >= 10 ? d.slice(-10) : d;
}
