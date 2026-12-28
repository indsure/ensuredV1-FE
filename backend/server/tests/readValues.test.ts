/**
 * Values the document reader returns for motor, term and life: read in full or
 * left blank with the original words kept, never guessed and never stripped.
 *
 * Run:  npx tsx --test backend/server/tests/readValues.test.ts
 */

import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { originalWords, parseReply, readDate, readField, readNumber } from "../../../shared/readValues";

const num = (raw: unknown, key = "premium") => readNumber(key, raw);
const ok = (value: unknown) => ({ value, unparsed: null });
const blank = { value: null, unparsed: null };
const kept = (words: string) => ({ value: null, unparsed: words });

describe("amounts", () => {
  test("rupee amounts as insurers print them", () => {
    for (const s of [
      "Rs. 5,00,000", "Rs 5,00,000/-", "₹5,00,000", "₹ 5,00,000.00", "INR 500000", "5 lakh", "5 Lakhs", "Rs. 5 lac",
      "500000", "5,00,000", "500,000", "Rupees 5,00,000 only", "Rs. 5,00,000/- (Rupees Five Lakh Only)", "` 5,00,000",
    ]) assert.deepEqual(num(s, "idv"), ok(500000), s);
    assert.deepEqual(num("Rs.12,345.50"), ok(12345.5));
    assert.deepEqual(num("1.5 crore", "sum_assured"), ok(15000000));
    assert.deepEqual(num(18250), ok(18250));
    assert.deepEqual(num(0), ok(0));
  });

  test("a rupee sign the PDF turned into a stray letter or box", () => {
    for (const s of ["n 85,000", "s85,000", "\u25a0 85,000", "n 85,000.00"]) assert.deepEqual(num(s, "idv"), ok(85000), s);
    for (const s of ["n 85000", "x5", "< 85,000", "- 85,000", "ab 85,000"]) assert.deepEqual(num(s, "idv"), kept(s), s);
  });

  test("not applicable is blank, never 0", () => {
    for (const s of ["N/A", "NA", "n.a.", "N. A.", "Not Applicable", "not available", "-", "--", "—", "", "  ", "None", "null", null, undefined]) {
      assert.deepEqual(num(s, "idv"), blank, String(s));
    }
  });

  test("what cannot be read is blank with its own words", () => {
    for (const s of ["approx 50k", "1-2", "5,00,000 + GST", "as per schedule", "Nil", "12,34", "-500", "Rs."]) {
      assert.deepEqual(num(s), kept(s), s);
    }
    assert.deepEqual(num(-500), kept("-500"));
    assert.deepEqual(num({ amount: 5 }), kept('{"amount":5}'));
  });

  test("the original words are kept short", () => {
    assert.equal(num("x".repeat(500)).unparsed!.length, 120);
  });
});

describe("years, ages and percentages", () => {
  test("years", () => {
    for (const s of ["20", "20 years", "20 Years", "20 Yrs", "20 yrs.", "20 Year(s)", "20 (Twenty) Years", "240 months", "20 years 0 months", 20]) {
      assert.deepEqual(num(s, "policy_term_years"), ok(20), String(s));
    }
  });

  test("a term that is not a whole number of years, or not a number, is left blank with its words", () => {
    for (const s of ["18 months", "Single", "Single Pay", "Whole Life", "till age 75", "10/20 years", "5 lakh", "500"]) {
      assert.deepEqual(num(s, "premium_paying_term_years"), kept(s), s);
    }
  });

  test("ages", () => {
    for (const s of ["75", "75 years", "till age 75", "up to age 75 years", "Age 75"]) assert.deepEqual(num(s, "cover_till_age"), ok(75), s);
    assert.deepEqual(num("35 years old", "age_at_entry"), ok(35));
  });

  test("no-claim bonus", () => {
    for (const s of ["20%", "20 %", "20 percent", "20", 20]) assert.deepEqual(num(s, "ncb_percent"), ok(20), String(s));
    assert.deepEqual(num("Nil", "ncb_percent"), ok(0));
    assert.deepEqual(num("N/A", "ncb_percent"), blank);
    assert.deepEqual(num("150", "ncb_percent"), kept("150"));
  });
});

describe("dates", () => {
  test("slash, dash and dot dates are day first", () => {
    for (const s of ["12/03/2026", "12-03-2026", "12.03.2026", "12/3/2026", "12 / 03 / 2026"]) assert.deepEqual(readDate(s), ok("2026-03-12"), s);
    assert.deepEqual(readDate("25/03/2026"), ok("2026-03-25"));
    assert.deepEqual(readDate("2026-03-12"), ok("2026-03-12"));
  });

  test("written months, and the clock times schedules print", () => {
    for (const s of [
      "12-Mar-2026", "12 March 2026", "12th March, 2026", "March 12, 2026", "12MAR2026", "12-MAR-2026 00:00 Hrs",
      "12/03/2026 23:59", "Midnight of 12/03/2026", "00:01 hrs on 12/03/2026", "12/03/2026 (Midnight)", "2026-03-12T00:00:00",
    ]) assert.deepEqual(readDate(s), ok("2026-03-12"), s);
    assert.deepEqual(readDate("5 Sept 2030"), ok("2030-09-05"));
  });

  test("two-digit years are read on motor dates and left alone on life dates", () => {
    for (const s of ["07 Aug 25", "7th Aug 25", "07 Aug 25 12:00 AM", "07/08/25", "07-Aug-25", "07 Aug '25"]) {
      assert.deepEqual(readField("policy_start_date", "date", s), ok("2025-08-07"), s);
      assert.deepEqual(readField("start_date", "date", s), kept(s), s);
    }
  });

  test("impossible or unclear dates are blank with their words", () => {
    for (const s of ["31/02/2026", "03/25/2026", "12/03/26", "2026", "March 2026", "12 Foo 2026", "12/03/2026 to 11/03/2027", "as per schedule"]) {
      assert.deepEqual(readDate(s), kept(s), s);
    }
    assert.deepEqual(readDate("N/A"), blank);
    assert.deepEqual(readDate(20260312), kept("20260312"));
  });
});

describe("text", () => {
  test("placeholders are blank, everything else is kept", () => {
    assert.deepEqual(readField("plan_name", "text", "N/A"), blank);
    assert.deepEqual(readField("plan_name", "text", "  Smart Plan  "), ok("Smart Plan"));
    assert.deepEqual(readField("manufacturing_year", "text", 2022), ok("2022"));
    assert.deepEqual(readField("nominee_name", "text", ["First Name", "Second Name"]), ok("First Name, Second Name"));
    assert.deepEqual(readField("plan_name", "text", "a\u0000b"), ok("ab"));
    assert.equal(readField("plan_name", "text", { a: 1 }).value, null);
  });
});

describe("the reply itself", () => {
  test("one bare value does not lose the policy", () => {
    const reply = '```json\n{\n  "policy_number": 00937199103,\n  "premium": Rs. 5,000,\n  "idv": N/A,\n  "insurer": "Some General",\n}\n```';
    assert.deepEqual(parseReply(reply), {
      policy_number: "00937199103", premium: "Rs. 5,000", idv: "N/A", insurer: "Some General",
    });
  });

  test("a long policy number keeps every digit", () => {
    assert.equal(parseReply('{"policy_number": 312345678901234567890, "premium": 100}')!.policy_number, "312345678901234567890");
  });

  test("good replies are untouched, and words around the object are ignored", () => {
    assert.deepEqual(parseReply('{"a":"x: 5, y","b":null,"c":{"d":1}}'), { a: "x: 5, y", b: null, c: { d: 1 } });
    assert.deepEqual(parseReply('Here it is:\n{"a":1}\nDone.'), { a: 1 });
  });

  test("no object at all is a failed read", () => {
    for (const s of ["", "I could not read this file.", "[1,2]", "null", "{"]) assert.equal(parseReply(s), null, s);
  });
});

describe("the original words beside a field", () => {
  test("shown while the field is blank, gone once it holds a value", () => {
    const data = { premium: null, idv: 500000, _unparsed: { premium: "approx 50k", idv: "old words" } };
    assert.equal(originalWords("premium", "number", data), "approx 50k");
    assert.equal(originalWords("idv", "number", data), null);
    assert.equal(originalWords("premium", "number", { premium: null }), null);
    assert.equal(originalWords("premium", "number", null), null);
  });

  test("a motor date stored as printed before this change is shown, not hidden by the date box", () => {
    assert.equal(originalWords("policy_expiry_date", "date", { policy_expiry_date: "12/03/2026" }), "12/03/2026");
    assert.equal(originalWords("policy_expiry_date", "date", { policy_expiry_date: "2026-03-12" }), null);
  });
});
