/** Where a Back link in the advisor portal goes (frontend lib/navHistory.ts). It remembers pages in
 *  module memory, so each test starts by walking somewhere new. */
import test from "node:test";
import assert from "node:assert/strict";
import { previousLocation, recordLocation } from "../../../frontend/client/src/lib/navHistory";

const walk = (...to: string[]) => to.forEach(recordLocation);

test("customer, policy, Back, Back: no bouncing between the two", () => {
  walk("/agent/customers", "/agent/customers/c1", "/agent/policies/p1");
  assert.equal(previousLocation(), "/agent/customers/c1");
  walk("/agent/customers/c1"); // Back
  assert.equal(previousLocation(), "/agent/customers");
});

test("another tab or filter is still the same page: Back leaves it, as it was last seen", () => {
  walk("/agent/dashboard", "/agent/earnings/setup", "/agent/earnings/setup?tab=partners", "/agent/earnings/setup", "/agent/earnings/setup?tab=partners");
  assert.equal(previousLocation(), "/agent/dashboard");
  walk("/agent/earnings/partners/x");
  assert.equal(previousLocation(), "/agent/earnings/setup?tab=partners");
});

test("a render that repeats the page adds nothing", () => {
  walk("/agent/leads", "/agent/leads/l1", "/agent/leads/l1", "/agent/leads/l1");
  assert.equal(previousLocation(), "/agent/leads");
});
