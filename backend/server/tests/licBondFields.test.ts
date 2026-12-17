/**
 * LIC bond photo: field reading from OCR words, policy-number matching, and save checks.
 *
 * Run:
 *   npx tsx --test backend/server/tests/licBondFields.test.ts
 *
 * Synthetic words only. Real bond photos hold real customer data and this repo is public, so the
 * accuracy run on them is a local script outside the repo (plan section 8).
 */
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  readBondFields, matchPolicyNumber, checkBond, parseDate, parseAmount, parseMode, digitsOf,
  type Word,
} from "../services/lic/bondFields";

/** Lay out "label: value" rows like a modern printed schedule. */
function row(y: number, label: string, value: string, x = 50, valueX = 600): Word[] {
  const out: Word[] = [];
  let cx = x;
  for (const s of label.split(" ")) {
    const w = s.length * 14;
    out.push({ s, x0: cx, y0: y, x1: cx + w, y1: y + 24, conf: 90 });
    cx += w + 10;
  }
  let vx = valueX;
  for (const s of value.split(" ")) {
    const w = s.length * 14;
    out.push({ s, x0: vx, y0: y, x1: vx + w, y1: y + 24, conf: 80 });
    vx += w + 20;
  }
  return out;
}

const modern: Word[] = [
  ...row(100, "Policy Number", "800200512"),
  ...row(150, "Date of Commencement of Policy", "14-03-2022"),
  ...row(200, "Date of Commencement of Risk", "02-11-2022"),
  ...row(250, "Plan & Policy Term", "945 73"),
  ...row(300, "Basic Sum Assured (Rs)", "500000"),
  ...row(350, "Instalment Premium for Base Policy", "41250.5"),
  ...row(400, "Mode of payment of premium", "Yly"),
  ...row(450, "Premium Paying Term", "15"),
  ...row(500, "Date of Maturity", "14-03-2095"),
  ...row(550, "Date of Birth of Life Assured", "05-03-1995"),
  ...row(600, "Name of Life Assured", "KIRAN TESTKAR VERMA"),
];

test("modern schedule: every field read from the value beside its label", () => {
  const r = readBondFields(modern, 1200);
  assert.equal(r.looksLikeSchedule, true);
  assert.equal(r.policyNo?.value, "800200512");
  assert.equal(r.commencement?.value, "2022-03-14", "commencement of POLICY, not of risk");
  assert.equal(r.planNo?.value, 945);
  assert.equal(r.term?.value, 73);
  assert.equal(r.sumAssured?.value, 500000);
  assert.equal(r.premium?.value, 41250.5);
  assert.equal(r.mode?.value, "Y");
  assert.equal(r.payingTerm?.value, 15);
  assert.equal(r.maturity?.value, "2095-03-14");
  assert.equal(r.dob?.value, "1995-03-05");
});

test("old schedule: values under a header row", () => {
  // Header cells on one line, values one line below each.
  const hdr = (x: number, label: string): Word[] => row(100, label, "", x).filter((w) => w.s);
  const val = (x: number, s: string): Word => ({ s, x0: x, y0: 150, x1: x + s.length * 14, y1: 174, conf: 70 });
  const words: Word[] = [
    ...hdr(40, "Sum Assured"),
    ...hdr(400, "Instalment Premium"),
    ...hdr(800, "Table and Premium Paying Terms"),
    val(50, "100000"),
    val(410, "7236.00"),
    val(810, "149"),
    val(880, "17"),
    ...row(300, "Date of Birth", "30/03/1967"),
    ...row(350, "Date of Commencement", "15/11/2004"),
  ];
  const r = readBondFields(words, 1400);
  assert.equal(r.sumAssured?.value, 100000);
  assert.equal(r.premium?.value, 7236);
  assert.equal(r.planNo?.value, 149);
  assert.equal(r.term?.value, 17);
  assert.equal(r.dob?.value, "1967-03-30");
});

test("a page with no schedule labels is not taken for a schedule, and nothing is guessed", () => {
  const letter: Word[] = row(100, "Dear Policyholder, we are pleased to send", "") .concat(row(150, "Call Center", "022 68276827"));
  const r = readBondFields(letter, 1200);
  assert.equal(r.looksLikeSchedule, false);
  assert.equal(r.sumAssured, undefined);
  assert.equal(r.maturity, undefined);
});

test("token parsers: dates, money, mode, digit look-alikes", () => {
  assert.equal(parseDate("15/11/2004"), "2004-11-15");
  assert.equal(parseDate("14-03-2095"), "2095-03-14");
  assert.equal(parseDate("31/02/2020"), null, "no 31 February");
  assert.equal(parseDate("15/11/2O04"), "2004-11-15");
  assert.equal(parseAmount("7236.00"), 7236);
  assert.equal(parseAmount("1,30,000"), 130000);
  assert.equal(parseAmount("Rs."), null);
  assert.equal(parseMode("Yly"), "Y");
  assert.equal(parseMode("Y1y"), "Y");
  assert.equal(parseMode("Hly."), "H");
  assert.equal(parseMode("Yes"), null);
  assert.equal(parseMode("SSS"), "M", "Salary Savings Scheme is paid monthly, not single");
  assert.equal(parseMode("Sgl"), "S");
  assert.equal(digitsOf("80010036O"), "800100360");
  assert.equal(digitsOf("8001003%"), null, "a symbol inside is not a digit");
  assert.equal(digitsOf("WHITE"), null);
});

/* ── policy number matching ────────────────────────────────────────────── */

const withName = (n: string, name: string): Word[] => [...row(100, "Policy No.", n), ...row(200, "Name", name)];

test("exact: a number on the photo is one of the agent's own", () => {
  const w = withName("800100365", "ASHA TESTKAR");
  const m = matchPolicyNumber(readBondFields(w, 1200), [{ policyNo: "800100365", holderName: "ASHA TESTKAR" }], w);
  assert.deepEqual(m, { kind: "exact", policyNo: "800100365" });
});

test("near: one digit off AND the holder's name is on the page -> suggested", () => {
  const w = withName("800100385", "ASHA TESTKAR");
  const m = matchPolicyNumber(readBondFields(w, 1200), [{ policyNo: "800100365", holderName: "ASHA TESTKAR" }], w);
  assert.deepEqual(m, { kind: "near", policyNo: "800100365", read: "800100385" });
});

test("critic finding 1: neighbour policy of a relative is NOT suggested when the true one is absent", () => {
  // Photo is of ..366 (not on the agent's sheets). The sheet has the husband's ..365.
  const w = withName("800100366", "ASHA TESTKAR");
  const known = [{ policyNo: "800100365", holderName: "MOHAN TESTKAR" }];
  assert.deepEqual(matchPolicyNumber(readBondFields(w, 1200), known, w), { kind: "none" });
});

test("two known numbers one digit away -> no suggestion (ambiguous)", () => {
  const w = withName("800100360", "ASHA TESTKAR");
  const known = [
    { policyNo: "800100365", holderName: "ASHA TESTKAR" },
    { policyNo: "800100366", holderName: "ASHA TESTKAR" },
  ];
  assert.deepEqual(matchPolicyNumber(readBondFields(w, 1200), known, w), { kind: "none" });
});

test("a number of a different length never counts as one digit off", () => {
  const w = withName("80010036", "ASHA TESTKAR");
  assert.deepEqual(matchPolicyNumber(readBondFields(w, 1200), [{ policyNo: "800100365", holderName: "ASHA TESTKAR" }], w), { kind: "none" });
});

/* ── checks before save ────────────────────────────────────────────────── */

test("checks flag, never fix", () => {
  assert.deepEqual(checkBond({ policyNo: "800100365", commencement: "2022-03-14", maturity: "2095-03-14", term: 73, dob: "1995-03-05", planNo: 945, sumAssured: 500000, mode: "Y", payingTerm: 15 }), {});
  const p = checkBond({ policyNo: "80010036", maturity: "2020-01-01", commencement: "2022-03-14", sumAssured: 650123, payingTerm: 80, term: 20, planNo: 1 });
  assert.deepEqual(p, {
    policyNo: "not_9_digits", planNo: "unknown_plan", sumAssured: "odd_sum",
    maturity: "maturity_before_start", payingTerm: "paying_term_too_long",
  });
});
