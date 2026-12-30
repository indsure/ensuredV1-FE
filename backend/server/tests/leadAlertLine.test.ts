// The founder's Leads page: what it says about telling the advisor (admin-app/src/lib/leadAlert.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { leadAlertLines } from "../../../admin-app/src/lib/leadAlert";

const A = "2026-12-30T07:43:00.123456+00:00";
const now = Date.parse("2026-12-30T07:50:00Z");
const none = { advisor_alerted_for: null, advisor_alerted_at: null, advisor_wa_alerted_for: null, advisor_wa_alerted_at: null };

test("nothing before 057, when not assigned, or for a lead from before the release", () => {
  assert.deepEqual(leadAlertLines({ assigned_at: A }, now), []);
  assert.deepEqual(leadAlertLines({ assigned_at: null, ...none }, now), []);
  assert.deepEqual(leadAlertLines({ assigned_at: A, ...none, advisor_alerted_for: A, advisor_wa_alerted_for: A }, now), []);
});

test("sent times are shown in India time", () => {
  const lines = leadAlertLines({
    assigned_at: A, advisor_alerted_for: A, advisor_alerted_at: "2026-12-30T07:45:00Z",
    advisor_wa_alerted_for: A, advisor_wa_alerted_at: "2026-12-31T04:02:00Z",
  }, now);
  assert.match(lines[0], /^Emailed 30 Dec, 1:15\s?pm$/i);
  assert.match(lines[1], /^WhatsApp sent 31 Dec, 9:32\s?am$/i);
});

test("waiting, then given up on", () => {
  assert.deepEqual(leadAlertLines({ assigned_at: A, ...none }, now), ["Email not sent yet", "No WhatsApp message"]);
  assert.deepEqual(leadAlertLines({ assigned_at: A, ...none }, now + 3600_000), ["No email sent", "No WhatsApp message"]);
});

test("after a move, the first advisor's time is not shown", () => {
  const old = "2026-12-29T07:43:00.123456+00:00";
  assert.deepEqual(leadAlertLines({
    assigned_at: A, advisor_alerted_for: old, advisor_alerted_at: old, advisor_wa_alerted_for: old, advisor_wa_alerted_at: old,
  }, now), ["Email not sent yet", "No WhatsApp message"]);
});
