import { test } from "node:test";
import assert from "node:assert/strict";
import { rerunAllowed } from "../whatsapp/routes";
import { nextBirthday } from "../whatsapp/more";

const row = (status: string, insurance_type: string | null, has_report = false) => ({ status, insurance_type, has_report });

test("rerun guard: a failed row with no report may be retried or read as another non-health type", () => {
  assert.equal(rerunAllowed(row("error", "health"), "health"), true);
  assert.equal(rerunAllowed(row("error", "motor"), "motor"), true);
  assert.equal(rerunAllowed(row("error", "health"), "other"), true);
  assert.equal(rerunAllowed(row("error", "motor"), "travel"), true);
});

test("rerun guard: nothing that can lose a report or the advisor's records", () => {
  // A failed row that still carries an old report (a failed re-check): never touched.
  assert.equal(rerunAllowed(row("error", "health", true), "health"), false);
  assert.equal(rerunAllowed(row("error", "health", true), "other"), false);
  // A failed data-entry row read as health would clear extracted_data (payments, loans).
  assert.equal(rerunAllowed(row("error", "life"), "health"), false);
  // Done health: a re-check overwrites, a retype drops the report.
  assert.equal(rerunAllowed(row("done", "health", true), "health"), false);
  assert.equal(rerunAllowed(row("done", "health", true), "motor"), false);
  // Done data entry: never to health, never the same type, never life <-> term (that is the free PATCH).
  assert.equal(rerunAllowed(row("done", "motor"), "health"), false);
  assert.equal(rerunAllowed(row("done", "motor"), "motor"), false);
  assert.equal(rerunAllowed(row("done", "life"), "term"), false);
  assert.equal(rerunAllowed(row("done", null), "motor"), false); // null type = health
  // Busy rows, missing rows, missing or odd types.
  assert.equal(rerunAllowed(row("processing", "motor"), "travel"), false);
  assert.equal(rerunAllowed(null, "travel"), false);
  assert.equal(rerunAllowed(row("done", "motor"), undefined), false);
  assert.equal(rerunAllowed(row("done", "motor"), "DROP TABLE"), false);
});

test("rerun guard: a done data-entry row may be read as another data-entry type", () => {
  assert.equal(rerunAllowed(row("done", "motor"), "other"), true);
  assert.equal(rerunAllowed(row("done", "other"), "travel"), true);
  assert.equal(rerunAllowed(row("done", "life"), "motor"), true);
});

test("next birthday: this year, next year, and the same day", () => {
  const today = { y: 2026, m: 11, d: 30 };
  assert.deepEqual(nextBirthday("1980-12-03", today), { days: 3, date: "2026-12-03" });
  assert.deepEqual(nextBirthday("1980-11-30", today), { days: 0, date: "2026-11-30" });
  assert.deepEqual(nextBirthday("1980-01-02", today), { days: 33, date: "2027-01-02" });
  assert.equal(nextBirthday(null, today), null);
  assert.equal(nextBirthday("not a date", today), null);
});
