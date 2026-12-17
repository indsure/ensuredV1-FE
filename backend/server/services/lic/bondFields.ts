// LIC policy bond photo: find the schedule's fields among the words the OCR read.
// Plan: docs/plans/2026-12-07-lic-photo-free-ocr.md (section 3.3, critic log section 11).
//
// No model, no guessing. A field is proposed only when a value of the right shape sits next to
// (right of) or under one of its printed English labels. Anything else is left empty for the
// agent. Every proposal is shown to the agent, who confirms or fixes it before anything is saved.
//
// Words are in pixels, y down, as ../policyDocs/ocr.ts `ocrPhoto` returns them.

import { getLicPlan } from "../../../../shared/licPlans";

export interface Word {
  s: string;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  conf: number;
}

export interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export type BondFieldKey =
  | "policyNo"
  | "commencement"
  | "planNo"
  | "term"
  | "payingTerm"
  | "sumAssured"
  | "mode"
  | "premium"
  | "maturity"
  | "dob";

export interface FieldRead {
  value: string | number;
  /** Where on the photo it was read, for the crop the agent compares against. */
  box: Box;
  /** The printed label it was read next to, so the crop can show label and value together. */
  labelBox?: Box;
  /** Mean OCR confidence of the value's words (display only). */
  conf: number;
}

export type BondRead = Partial<Record<BondFieldKey, FieldRead>> & {
  /** Every 9-digit number on the page, for matching against the agent's own policy numbers. */
  numberCandidates: { value: string; box: Box }[];
  /** At least one LIC schedule label was found on the page. */
  looksLikeSchedule: boolean;
};

/* ── tokens ───────────────────────────────────────────────────────────── */

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9&]/g, "");

/** Digit look-alikes, fixed only inside a token that is already mostly digits. */
export function digitsOf(s: string): string | null {
  const t = s.replace(/[.,:;'"()\[\]|]+$/g, "").replace(/^[.,:;'"()\[\]|]+/g, "");
  const digits = (t.match(/\d/g) || []).length;
  if (digits === 0 || digits / t.length < 0.6) return null;
  const fixed = t.replace(/[Oo]/g, "0").replace(/[lI|!]/g, "1").replace(/S/g, "5").replace(/B/g, "8");
  return /^\d+$/.test(fixed) ? fixed : null;
}

/** dd/mm/yyyy or dd-mm-yyyy (also dots) in one token, to ISO. Null when it is not a real date. */
export function parseDate(s: string): string | null {
  const t = s.replace(/[Oo]/g, "0").replace(/[lI|]/g, "1");
  const m = t.match(/^\D*(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})\D*$/);
  if (!m) return null;
  const d = Number(m[1]), mo = Number(m[2]), y = Number(m[3]);
  if (y < 1900 || y > 2130 || mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCDate() !== d) return null;
  return `${m[3]}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/** Money: 1234 / 1,234 / 1234.00 / 1234.5. */
export function parseAmount(s: string): number | null {
  const t = s.replace(/^[^\dOo]+/, "").replace(/[^\d]+$/, "");
  if (!/^[\dOo,]+(\.\d{1,2})?$/.test(t)) return null;
  const n = Number(t.replace(/[Oo]/g, "0").replace(/,/g, ""));
  return Number.isFinite(n) ? n : null;
}

/**
 * Yly / Hly / Qly / Mly (with OCR's usual misreads of the l) and single premium. To Y/H/Q/M/S.
 * SSS is LIC's Salary Savings Scheme: paid monthly from salary, so M, not single (critic 2026-12-17).
 */
export function parseMode(s: string): "Y" | "H" | "Q" | "M" | "S" | null {
  const t = s.replace(/[^A-Za-z0-9|]/g, "");
  const m = t.match(/^([YHQMyhqm])[l1iI|][yY]$/);
  if (m) return m[1].toUpperCase() as any;
  if (/^SSS$/i.test(t)) return "M";
  if (/^(SSP|Sgl|Single)$/i.test(t)) return "S";
  return null;
}

/* ── layout ───────────────────────────────────────────────────────────── */

const unionBox = (ws: Box[]): Box => ({
  x0: Math.min(...ws.map((w) => w.x0)),
  y0: Math.min(...ws.map((w) => w.y0)),
  x1: Math.max(...ws.map((w) => w.x1)),
  y1: Math.max(...ws.map((w) => w.y1)),
});

/** Median word height: the page's unit of distance. */
function lineHeight(words: Word[]): number {
  const hs = words.map((w) => w.y1 - w.y0).filter((h) => h > 3).sort((a, b) => a - b);
  return hs.length ? hs[Math.floor(hs.length / 2)] : 20;
}

/** Same word, allowing one wrong letter in words of five letters or more (OCR noise). */
function wordIs(a: string, b: string): boolean {
  if (a === b) return true;
  if (b.length < 5 || Math.abs(a.length - b.length) > 1) return false;
  let i = 0, j = 0, edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue; }
    if (++edits > 1) return false;
    if (a.length > b.length) i++;
    else if (a.length < b.length) j++;
    else { i++; j++; }
  }
  return edits + (a.length - i) + (b.length - j) <= 1;
}

/**
 * Every place a label phrase is printed: consecutive words in reading order (same line, left to
 * right, small gaps). `not` lists words that must not follow (e.g. "risk" after "commencement").
 */
function findLabels(words: Word[], phrase: string[], h: number, not: string[] = []): Box[] {
  const out: Box[] = [];
  const ns = words.map((w) => norm(w.s));
  for (let i = 0; i < words.length; i++) {
    if (!wordIs(ns[i], phrase[0])) continue;
    const got: Word[] = [words[i]];
    let last = words[i];
    let k = 1;
    for (let j = i + 1; j < Math.min(words.length, i + phrase.length + 3) && k < phrase.length; j++) {
      const w = words[j];
      if (!ns[j]) continue; // punctuation-only token
      const sameLine = Math.abs((w.y0 + w.y1) / 2 - (last.y0 + last.y1) / 2) < h * 0.8 && w.x0 > last.x0 && w.x0 - last.x1 < h * 3;
      if (!sameLine) break;
      if (wordIs(ns[j], phrase[k])) { got.push(w); last = w; k++; }
      else if (ns[j] === "of" || ns[j] === "the" || ns[j] === "&" || ns[j] === "and") { last = w; }
      else break;
    }
    if (k < phrase.length) continue;
    // Words that would make it a different label ("Date of Commencement of Risk").
    const after = words.slice(words.indexOf(last) + 1, words.indexOf(last) + 4)
      .filter((w) => Math.abs((w.y0 + w.y1) / 2 - (last.y0 + last.y1) / 2) < h * 0.8 && w.x0 - last.x1 < h * 3)
      .map((w) => norm(w.s));
    if (not.some((n) => after.includes(n))) continue;
    out.push(unionBox(got));
  }
  return out;
}

interface Cand<T> {
  value: T;
  box: Box;
  conf: number;
  labelBox?: Box;
}

/**
 * The value closest to any of the label boxes: on the same line to the right, or below in the
 * same column. Right-of wins over below at equal distance (most schedules are label: value).
 */
function nearest<T>(labels: Box[], cands: Cand<T>[], h: number, pageW: number): Cand<T> | null {
  let best: { c: Cand<T>; score: number } | null = null;
  for (const L of labels) {
    const lcy = (L.y0 + L.y1) / 2;
    for (const c of cands) {
      const cy = (c.box.y0 + c.box.y1) / 2;
      const cx = (c.box.x0 + c.box.x1) / 2;
      let score = Infinity;
      // Right, same line (labels wrap onto 2 to 3 lines, so allow a little below as well).
      const dx = c.box.x0 - L.x1;
      if (dx > -h && dx < pageW * 0.45 && cy > L.y0 - h * 0.6 && cy < L.y1 + h * 2.2) {
        score = dx + Math.abs(cy - lcy) * 2;
      }
      // Below, overlapping the label's column.
      const dy = c.box.y0 - L.y1;
      if (dy > -h * 0.3 && dy < h * 7 && cx > L.x0 - h * 2 && cx < L.x1 + h * 2) {
        score = Math.min(score, dy * 1.6 + Math.abs(cx - (L.x0 + L.x1) / 2) * 0.4 + h);
      }
      if (score < (best?.score ?? Infinity)) best = { c: { ...c, labelBox: L }, score };
    }
  }
  return best?.c ?? null;
}

/* ── the fields ───────────────────────────────────────────────────────── */

const LABELS: Record<BondFieldKey, { phrases: string[][]; not?: string[] }> = {
  policyNo: { phrases: [["policy", "no"], ["policy", "number"], ["policyno"]] },
  commencement: { phrases: [["date", "commencement"], ["commencement"]], not: ["risk", "rider"] },
  planNo: { phrases: [["plan", "policy", "term"], ["table", "term"], ["table", "premium"], ["plan", "no"], ["table", "no"]] },
  term: { phrases: [["plan", "policy", "term"], ["table", "term"], ["table", "premium"], ["policy", "term"]] },
  payingTerm: { phrases: [["premium", "paying", "term"]] },
  sumAssured: { phrases: [["basic", "sum", "assured"], ["sum", "assured"]] },
  mode: { phrases: [["mode", "payment"], ["mode"], ["due", "date", "mode"]] },
  premium: { phrases: [["instalment", "premium"], ["installment", "premium"], ["amount", "annuity"]] },
  maturity: { phrases: [["date", "maturity"]] },
  dob: { phrases: [["date", "birth"]] },
};

export function readBondFields(words: Word[], pageWidth: number): BondRead {
  const h = lineHeight(words);
  const labelBoxes = (k: BondFieldKey) =>
    LABELS[k].phrases.flatMap((p) => findLabels(words, p, h, LABELS[k].not ?? []));

  const dates: Cand<string>[] = [];
  const amounts: Cand<number>[] = [];
  const smallInts: Cand<number>[] = [];
  const modes: Cand<string>[] = [];
  const nine: Cand<string>[] = [];
  for (const w of words) {
    const box = { x0: w.x0, y0: w.y0, x1: w.x1, y1: w.y1 };
    const d = parseDate(w.s);
    if (d) { dates.push({ value: d, box, conf: w.conf }); continue; }
    const md = parseMode(w.s);
    if (md) { modes.push({ value: md, box, conf: w.conf }); continue; }
    const dg = digitsOf(w.s);
    if (dg && dg.length === 9) { nine.push({ value: dg, box, conf: w.conf }); continue; }
    const a = parseAmount(w.s);
    if (a !== null && a >= 100 && dg?.length !== 9) amounts.push({ value: a, box, conf: w.conf });
    if (dg && dg.length <= 3) smallInts.push({ value: Number(dg), box, conf: w.conf });
  }

  const out: BondRead = { numberCandidates: nine.map((c) => ({ value: c.value, box: c.box })), looksLikeSchedule: false };
  const put = <T extends string | number>(k: BondFieldKey, c: Cand<T> | null) => {
    if (c) out[k] = { value: c.value, box: c.box, conf: Math.round(c.conf), ...(c.labelBox ? { labelBox: c.labelBox } : {}) };
  };

  const lab = Object.fromEntries((Object.keys(LABELS) as BondFieldKey[]).map((k) => [k, labelBoxes(k)])) as Record<BondFieldKey, Box[]>;
  out.looksLikeSchedule = ["sumAssured", "commencement", "maturity", "dob", "policyNo"].filter((k) => lab[k as BondFieldKey].length > 0).length >= 2;

  put("policyNo", nearest(lab.policyNo, nine, h, pageWidth));
  put("commencement", nearest(lab.commencement, dates, h, pageWidth));
  put("maturity", nearest(lab.maturity, dates, h, pageWidth));
  put("dob", nearest(lab.dob, dates, h, pageWidth));
  put("mode", nearest(lab.mode, modes, h, pageWidth));
  put("sumAssured", nearest(lab.sumAssured, amounts.filter((a) => a.value >= 1000 && a.value % 1000 === 0 && a.value <= 1e9), h, pageWidth));
  put("premium", nearest(lab.premium, amounts.filter((a) => a.value >= 100 && a.value < 5e7), h, pageWidth));
  put("payingTerm", nearest(lab.payingTerm, smallInts.filter((n) => n.value >= 1 && n.value <= 99), h, pageWidth));

  // Plan and term are printed together ("945 73", "149 / 17 17"): the plan is a known LIC plan
  // number, the term the next small number on its right or under it.
  const plan = nearest(lab.planNo, smallInts.filter((n) => n.value >= 10 && getLicPlan(n.value)), h, pageWidth);
  if (plan) {
    put("planNo", plan);
    const ph = plan.box.y1 - plan.box.y0;
    const term = smallInts
      .filter((n) => n !== plan && n.value >= 5 && n.value <= 100)
      .map((n) => ({ n, right: n.box.x0 - plan.box.x1, down: n.box.y0 - plan.box.y1 }))
      .filter(({ n, right, down }) =>
        (right > -2 && right < ph * 6 && Math.abs((n.box.y0 + n.box.y1) / 2 - (plan.box.y0 + plan.box.y1) / 2) < ph * 0.7) ||
        (down > -2 && down < ph * 3 && n.box.x0 < plan.box.x1 + ph && n.box.x1 > plan.box.x0 - ph))
      .sort((a, b) => Math.max(a.right, a.down) - Math.max(b.right, b.down))[0];
    if (term) put("term", { ...term.n, labelBox: plan.labelBox });
  }
  return out;
}

/* ── the agent's own policy numbers ───────────────────────────────────── */

export interface KnownPolicy {
  policyNo: string;
  holderName: string | null;
}

export type NumberMatch =
  | { kind: "exact"; policyNo: string }
  | { kind: "near"; policyNo: string; read: string }
  | { kind: "none" };

const oneDigitOff = (a: string, b: string) => {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i] && ++d > 1) return false;
  return d === 1;
};

/**
 * Match what was read against the agent's own LIC policy numbers.
 *
 * exact: a number on the photo is one of them.
 * near:  a number on the photo is one digit away from exactly ONE of them, AND that policy's
 *        holder name is on the photo too. Families often hold consecutive numbers (..365 and
 *        ..366), so a near number alone could point at a relative's policy (critic finding 1).
 * none:  anything else. The agent types the number.
 */
export function matchPolicyNumber(read: BondRead, known: KnownPolicy[], words: Word[]): NumberMatch {
  const knownSet = new Set(known.map((k) => k.policyNo));
  const ordered = [read.policyNo?.value as string | undefined, ...read.numberCandidates.map((c) => c.value)].filter(Boolean) as string[];
  for (const n of ordered) if (knownSet.has(n)) return { kind: "exact", policyNo: n };

  const pageWords = new Set(words.map((w) => norm(w.s)).filter((s) => s.length >= 3));
  const nameOnPage = (name: string | null) => {
    const parts = (name ?? "").split(/[\s.]+/).map(norm).filter((s) => s.length >= 3);
    if (parts.length === 0) return false;
    const hits = parts.filter((p) => pageWords.has(p)).length;
    return hits >= Math.min(2, parts.length);
  };
  for (const n of ordered) {
    const near = known.filter((k) => oneDigitOff(n, k.policyNo));
    if (near.length !== 1) continue;
    if (!nameOnPage(near[0].holderName)) continue;
    return { kind: "near", policyNo: near[0].policyNo, read: n };
  }
  return { kind: "none" };
}

/* ── checks on what the agent is about to save ─────────────────────────── */

export interface BondValues {
  policyNo?: string | null;
  commencement?: string | null;
  planNo?: number | null;
  term?: number | null;
  payingTerm?: number | null;
  sumAssured?: number | null;
  mode?: string | null;
  premium?: number | null;
  maturity?: string | null;
  dob?: string | null;
}

/**
 * What to flag on a field, as a code the browser turns into words (English or Hindi, key
 * `lic_add.check_<code>`). Flags only: the agent may still save. Never corrects a value.
 */
export type BondCheck =
  | "not_9_digits" | "unknown_plan" | "odd_sum" | "bad_mode"
  | "dob_after_start" | "maturity_before_start" | "maturity_term_mismatch" | "paying_term_too_long";

export const BOND_CHECKS: readonly BondCheck[] = [
  "not_9_digits", "unknown_plan", "odd_sum", "bad_mode",
  "dob_after_start", "maturity_before_start", "maturity_term_mismatch", "paying_term_too_long",
];

/** Problems per field. Empty object = nothing to flag. */
export function checkBond(v: BondValues): Partial<Record<BondFieldKey, BondCheck>> {
  const p: Partial<Record<BondFieldKey, BondCheck>> = {};
  if (v.policyNo && !/^\d{9}$/.test(v.policyNo)) p.policyNo = "not_9_digits";
  if (v.planNo != null && !getLicPlan(v.planNo)) p.planNo = "unknown_plan";
  if (v.sumAssured != null && (v.sumAssured < 1000 || v.sumAssured % 1000 !== 0)) p.sumAssured = "odd_sum";
  if (v.mode && !["Y", "H", "Q", "M", "S"].includes(v.mode)) p.mode = "bad_mode";
  const y = (s?: string | null) => (s ? Number(s.slice(0, 4)) : null);
  if (v.dob && v.commencement && v.dob >= v.commencement) p.dob = "dob_after_start";
  if (v.commencement && v.maturity) {
    if (v.maturity <= v.commencement) p.maturity = "maturity_before_start";
    else if (v.term != null && Math.abs((y(v.maturity)! - y(v.commencement)!) - v.term) > 1) p.maturity = "maturity_term_mismatch";
  }
  if (v.payingTerm != null && v.term != null && v.payingTerm > v.term) p.payingTerm = "paying_term_too_long";
  return p;
}
