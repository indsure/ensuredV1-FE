/**
 * "Add to family" suggestions.
 *
 * Run:
 *   npx tsx --test backend/server/tests/familyMatch.test.ts
 *
 * Names are made up. Each false-positive case below is one the critic named on 2026-11-30.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { familyReason, familySuggestions, familyNameFor, pairKey, type FamilyPerson } from "../../../shared/familyMatch";

let n = 0;
const p = (name: string, extra: Partial<FamilyPerson> = {}): FamilyPerson => ({
  id: `00000000-0000-0000-0000-${String(++n).padStart(12, "0")}`, name, phone: null, email: null, ...extra,
});

test("the Mehta pattern: father, sons, brothers", () => {
  const haresh = p("Girish Mehta");
  const manan = p("Rohan Girish Mehta");
  const kathan = p("Karan Girish Mehta");
  assert.deepEqual(familyReason(manan, haresh), { key: "middle_is_first", who: "Rohan Girish Mehta", name: "Girish" });
  assert.deepEqual(familyReason(haresh, manan), { key: "middle_is_first", who: "Rohan Girish Mehta", name: "Girish" });
  assert.deepEqual(familyReason(manan, kathan), { key: "same_middle", name: "Girish" });
});

test("surname printed first still matches", () => {
  assert.equal(familyReason(p("MEHTA ROHAN GIRISH"), p("Girish Mehta"))?.key, "middle_is_first");
});

test("no family from a surname alone, a common middle word, or both names flipped", () => {
  assert.equal(familyReason(p("Vikas Shah"), p("Rakesh Shah")), null);
  assert.equal(familyReason(p("Simran Kaur Sandhu"), p("Navneet Kaur Sandhu")), null);
  assert.equal(familyReason(p("Ramesh Bhai Patel"), p("Suresh Bhai Patel")), null);
  assert.equal(familyReason(p("Ravi Kumar Rao"), p("Kumar Rao")), null, "Kumar as a first name is still generic");
  assert.equal(familyReason(p("Amit Raj Patel"), p("Amit Sunil Raj")), null);
  assert.equal(familyReason(p("Asha"), p("Asha Mehta")), null, "single names are skipped");
  assert.equal(familyReason(p("आशा मेहता"), p("राज मेहता")), null, "Devanagari is skipped, not guessed");
});

test("the same person is not their own family", () => {
  assert.equal(familyReason(p("Mr. Vikas Shah"), p("Vikas Shah")), null);
});

test("shared phone or email suggests, whatever the names", () => {
  assert.deepEqual(familyReason(p("Asha Rao", { phone: "+91 98765 43210" }), p("Kiran Iyer", { phone: "9876543210" })), { key: "same_phone" });
  assert.deepEqual(familyReason(p("Asha Rao", { email: "Home@Example.com" }), p("Kiran Iyer", { email: "home@example.com" })), { key: "same_email" });
});

test("suggestions skip my family, dismissed pairs, and add nominees", () => {
  const me = p("Girish Mehta", { family_id: "f1" });
  const son = p("Rohan Girish Mehta");
  const inFamily = p("Karan Girish Mehta", { family_id: "f1" });
  const dismissed = p("Jay Girish Mehta");
  const nominee = p("Bhavna Joshi");
  const out = familySuggestions(me, [me, son, inFamily, dismissed, nominee], new Set([pairKey(me.id, dismissed.id)]), ["BHAVNA JOSHI"]);
  assert.deepEqual(out.map((s) => s.customer.name), ["Rohan Girish Mehta", "Bhavna Joshi"]);
  assert.deepEqual(out[1].reason, { key: "nominee", who: "Girish Mehta" });
});

test("pair keys match the database's (a < b) order either way round", () => {
  assert.equal(pairKey("b", "a"), pairKey("a", "b"));
  assert.equal(familyNameFor(p("Rohan Girish Mehta")), "Mehta family");
});
