/** The Custom date filter (My Policies, Life, Renewals, Earnings): any From and To, both days included. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { dayRange, inDays, toDay } from "../../../frontend/client/src/lib/dateRange";

test("both days are included and there is no longest period", () => {
  const r = dayRange("2020-01-01", "2035-12-31");
  assert.ok(r.ready);
  for (const d of ["2020-01-01", "2026-12-22", "2035-12-31"]) assert.ok(inDays(d, r), d);
  for (const d of ["2019-12-31", "2036-01-01"]) assert.ok(!inDays(d, r), d);
  assert.ok(inDays("2026-12-22", dayRange("2026-12-22", "2026-12-22")));
});

test("either side can stay open", () => {
  assert.ok(inDays("2099-01-01", dayRange("2026-01-01", "")));
  assert.ok(inDays("1999-01-01", dayRange("", "2026-01-01")));
  assert.equal(dayRange("", "").ready, false);
});

test("From after To does not filter, and says so", () => {
  const r = dayRange("2027-01-01", "2026-01-01");
  assert.ok(r.wrong && !r.ready);
});

test("a half-typed year stays in the box but does not filter", () => {
  const r = dayRange("0202-01-01", "2026-01-01");
  assert.equal(r.rawFrom, "0202-01-01");
  assert.equal(r.from, null);
  assert.ok(!r.wrong);
});

test("junk from the address is ignored", () => {
  for (const v of ["abc", "2026-13-45", "2026-1-1", null]) assert.equal(dayRange(v, null).ready, false, String(v));
});

test("a missing or unreadable date is never inside a period", () => {
  const r = dayRange("1900-01-01", "");
  for (const v of [null, undefined, "", "not printed"]) assert.ok(!inDays(v, r), String(v));
  assert.equal(toDay("2026-12-22T18:30:00Z"), "2026-12-22");
  assert.equal(toDay("22 Dec 2026"), "2026-12-22");
});
