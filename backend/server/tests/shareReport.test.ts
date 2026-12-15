/**
 * Public share links must not hand out the extra covers' file names or storage links.
 *
 * report_data.__companions holds, for each extra cover sent with a policy, the original
 * file name and a signed link into the private policy-pdfs bucket (the path names the
 * advisor and the policy). Until 2026-12-15 GET /api/shared/report/:shareToken removed
 * only __internal, so all of it went to anyone holding the link.
 *
 * Run:
 *   npx tsx --test backend/server/tests/shareReport.test.ts
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { auditShareBody, publicReportBody, shareSafeReport, SHARE_KEEP } from "../services/shareReport";

const AGENT = "6f1c2a9e-1111-4bbb-8ccc-0123456789ab";
const POLICY = "a7d3e5f1-2222-4ddd-9eee-ba9876543210";
const COMPANION_FILE = "Rahul Mehta super top-up 2026.pdf";
const CORPORATE_FILE = "TCS group mediclaim - Rahul.jpg";
const SIGNED_URL =
  `https://abcdefgh.supabase.co/storage/v1/object/sign/policy-pdfs/${AGENT}/${POLICY}-super_topup.pdf?token=eyJSIGNEDTOKEN`;
const SOURCE_TEXT = "Mobile 9876543210, nominee Sunita Mehta";

/** A health report as the upload route stores it, with every kind of companion record. */
function storedReport() {
  return {
    identity: { insured_names: ["Rahul Mehta"], assumed_zone: "A" },
    audit_score: { score: 70, interpretation: "Fair" },
    other_covers: [{ kind: "super_topup", sum_insured: 1000000 }],
    final_verdict: {
      label: "ADEQUATE",
      // A copy one level down must go too: the strip is not top-level only.
      __companions: [{ filename: COMPANION_FILE, pdf_url: SIGNED_URL }],
    },
    __corrected_on: "2026-12-10",
    __internal: { policyText: SOURCE_TEXT, corrections: [] },
    __companions: [
      { kind: "super_topup", filename: COMPANION_FILE, declaredOnly: false, read: true, pdf_url: SIGNED_URL },
      { kind: "corporate", filename: CORPORATE_FILE, declaredOnly: false, read: false, pdf_url: null },
      { kind: "ayushman", filename: null, declaredOnly: true, read: false },
    ],
  };
}

function shareRow() {
  return {
    report_data: storedReport(),
    score: 70,
    insurer: "Niva Bupa",
    policy_name: "ReAssure 2.0",
    policyholder_name: "Rahul Mehta",
    filename: "policy.pdf",
    created_at: "2026-12-01T10:00:00.000Z",
  };
}

const LEAKS = [
  "__companions",
  "__internal",
  COMPANION_FILE,
  CORPORATE_FILE,
  "supabase.co/storage",
  "policy-pdfs",
  "token=",
  AGENT,
  POLICY,
  SOURCE_TEXT,
];

function assertNoLeak(body: unknown) {
  const json = JSON.stringify(body);
  for (const s of LEAKS) assert.ok(!json.includes(s), `share response leaks ${JSON.stringify(s)}`);
}

test("shared report body carries no companion file name, storage link, ids or source text", () => {
  const body = auditShareBody(shareRow(), { name: "Asha Advisor", photo_url: null });
  assertNoLeak(body);
});

test("shared report body keeps what the shared page shows", () => {
  const body = auditShareBody(shareRow(), { name: "Asha Advisor", photo_url: null });
  // Same keys, same order, as the route sent before the fix: the page reads these.
  assert.deepEqual(Object.keys(body), [
    "kind", "advisor", "report_data", "score", "insurer", "policy_name", "policyholder_name", "filename", "created_at",
  ]);
  assert.equal(body.kind, "audit");
  assert.deepEqual(body.advisor, { name: "Asha Advisor", photo_url: null });
  const r = body.report_data as any;
  assert.equal(r.__corrected_on, "2026-12-10", "the 'corrected by your advisor' line needs this");
  assert.deepEqual(r.audit_score, { score: 70, interpretation: "Fair" });
  assert.deepEqual(r.other_covers, [{ kind: "super_topup", sum_insured: 1000000 }]);
  assert.deepEqual(r.final_verdict, { label: "ADEQUATE" });
  assert.deepEqual(Object.keys(r).sort(), ["__corrected_on", "audit_score", "final_verdict", "identity", "other_covers"]);
});

test("the stored report is not changed: the advisor's own pages still get the files", () => {
  const row = shareRow();
  auditShareBody(row, null);
  assert.equal((row.report_data as any).__companions[0].pdf_url, SIGNED_URL);
  assert.equal((row.report_data as any).__internal.policyText, SOURCE_TEXT);
});

test("only the named '__' notes reach a link holder", () => {
  assert.deepEqual([...SHARE_KEEP], ["__corrected_on"]);
  // A note nobody has listed yet stays private by default.
  assert.deepEqual(shareSafeReport({ a: 1, __future_note: { phone: "9876543210" } }), { a: 1 });
});

test("odd stored values pass through without throwing", () => {
  assert.equal(shareSafeReport(null), null);
  assert.equal(shareSafeReport(undefined), undefined);
  assert.equal(shareSafeReport("text"), "text");
  assert.equal(shareSafeReport(5), 5);
  assert.deepEqual(shareSafeReport([{ __companions: [1], x: 2 }, 3]), [{ x: 2 }, 3]);
  assert.deepEqual(shareSafeReport({ __companions: "not a list" }), {});
});

test("public switch report link drops the same notes at any depth and keeps the rest", () => {
  const row = {
    recommendation_data: {
      recommended_insurer: "HDFC ERGO",
      recommended_plan: "Optima Secure",
      improvements: ["No room rent cap"],
      premium_delta: "+4,000 a year",
      confidence: "high",
      // An advisor's browser could have posted the whole stored report here.
      report: storedReport(),
      __companions: storedReport().__companions,
    },
    is_active: true,
    client_name: "Rahul Mehta",
    current_insurer: "Niva Bupa",
    current_score: 70,
    current_flaws: ["Room rent cap"],
    agent_name: "Asha Advisor",
  };
  const body = publicReportBody(row);
  assertNoLeak(body);
  const rec = body.recommendation_data as any;
  for (const k of ["recommended_insurer", "recommended_plan", "improvements", "premium_delta", "confidence"]) {
    assert.deepEqual(rec[k], (row.recommendation_data as any)[k], `PublicReport page reads ${k}`);
  }
  assert.equal(body.client_name, "Rahul Mehta");
  assert.deepEqual(body.current_flaws, ["Room rent cap"]);
  assert.equal(body.agent_name, "Asha Advisor");
  assert.ok(row.recommendation_data.__companions[0].filename === COMPANION_FILE, "stored row untouched");
});

/* Wiring: the tests above prove the builders are safe; these prove the two public routes
   use them. Each check reads only that route's handler, from its registration to the next
   route, so a stripInternal call elsewhere does not mask or trip it. */
const ROUTES = readFileSync(new URL("../routes.ts", import.meta.url), "utf8");

function handler(path: string): string {
  const start = ROUTES.indexOf(`app.get("${path}"`);
  assert.ok(start >= 0, `route ${path} not found in routes.ts`);
  const next = ROUTES.slice(start + 1).search(/\n\s*app\.(get|post|put|patch|delete|use)\(/);
  return next < 0 ? ROUTES.slice(start) : ROUTES.slice(start, start + 1 + next);
}

test("GET /api/shared/report/:shareToken answers the audit lane with auditShareBody", () => {
  const h = handler("/api/shared/report/:shareToken");
  assert.ok(h.includes("auditShareBody(client,"), "share route must build its audit body with auditShareBody");
  assert.ok(!h.includes("stripInternal("), "stripInternal keeps __companions; not for a public route");
  assert.ok(!/report_data:\s*client\.report_data/.test(h), "raw report_data must not be sent");
});

test("GET /api/public-report/:uuid answers with publicReportBody", () => {
  const h = handler("/api/public-report/:uuid");
  assert.ok(h.includes("publicReportBody("), "public report route must use publicReportBody");
  assert.ok(!h.includes("stripInternal("), "stripInternal keeps __companions; not for a public route");
});
