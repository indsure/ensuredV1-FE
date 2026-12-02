# Family report (one report per customer) - plan

Date: 2026-12-02. Tier: **T2** (new surface, several people's personal data in one PDF, heads to prod).
Base: `origin/pr-6` (local main checkout is behind and dirty; build in a fresh worktree).

## 1. Goal

From a customer page (for example a customer named "<Son> Family" holding the father's, the son's and the brother's policies), the advisor taps
**Family report** and gets one page plus one PDF that answers, for the whole family:
what they hold, what is wrong with it, what is the same problem across policies, what is missing,
and what to do before the next renewal. Today the advisor has to hover three tooltips on the
Policies list and add it up in their head.

## 2. What is on it (top to bottom)

1. **Letterhead**: advisor name + photo from My Page (existing `pdfBrand.ts`), customer name, date.
   IndSure only as the footer "~researched by IndSure" (founder rule 2026-11-28).
2. **At a glance** (4 numbers): people on file, policies (by type chips), yearly premium on file,
   next renewal date. Plus one sentence: "2 of 3 health policies should switch. First renewal 13 Dec 2026."
3. **Do this first**: actions in renewal-date order, one line each:
   "Before 13 Dec 2026: compare better plans for Rajesh, Amit and Rohan (same insurer, same renewal date)."
4. **One card per policy, grouped by person** (holder name; a floater shows all members on one card):
   insurer + plan, cover, score with Keep/Switch, the report's one-line `final_verdict.summary`,
   top 3 `key_failure_points`, top 2 `critical_actions[].action`, "Port? YES/CONSIDER/NO" + reason.
   Same fields, same caps (3 / 2) as the Policies tooltip, so the two never disagree.
5. **Same problem in more than one policy**: computed from STRUCTURED fields, never from the AI text
   (paths fixed after critique, same reads as PolicyAuditReport.tsx:365-367):
   room rent capped (`claim_risk_analysis.room_rent.limit_type` in absolute/percentage/category),
   co-payment (`claim_risk_analysis.co_payment.exists`, saying "seniors only" when `applies_to` says so),
   disease sub-limits (`claim_risk_analysis.sub_limits.exists`), modern treatments NOT covered
   (`supplementary_coverage.modern_treatments.covered === false`; there is no structured "capped" field,
   so "capped" is never claimed here). Shown only when 2+ policies share it. Fixed i18n wording.
6. **Not on file with you**: insurance types with no policy for this customer (health / term life /
   life savings / motor, kept as separate lines per the "life is its own line" rule). Wording is
   "No term life policy on file with you", never "has no cover".
7. **Cover vs the calculator** (only if a calculator report exists for this customer): the
   recommended family cover and its suggested structure, next to each person's own cover.
   See founder decision D1 before any "short by" number appears.
8. **LIC policies** linked to this customer (lic_policy_customers): plan, premium, next due. No score.

## 3. Data (no backend change, no migration)

Revised after critique: reuse what CustomerDetail already loads, add ONE narrow read.

- **Who is in it** (D5): the customer, plus every customer sharing its `family_id` when it has one
  (`families` + `customers.family_id`, FamilyCard). Without a family it is a one-customer report.
- **Rows**: `PORTFOLIO_POLICY_COLUMNS` (already aliases `coverage:` and `h_premium:`, so
  `policyCover()` and the premium rule keep working) for those customer ids, with `.eq("agent_id")`
  as on CustomerDetail, and `status = 'done'` exactly like the customer page (built 2026-12-02: a
  report that counted pending rows would disagree with the customer tiles, so the "check not finished"
  line was dropped).
- **Extra read** (health rows with a report only): `report_data->final_verdict`,
  `report_data->recommendations`, `report_data->claim_risk_analysis`,
  `report_data->supplementary_coverage`, `holder_details->members`. The builder keeps member
  **name + relation only**; DOB, mobile and email never reach the page or PDF (the playground mock
  returns whole rows, so the builder picks fields itself).
- **Numbers** (people, policies, premium "of N", next renewal) come from `buildPortfolioStats` plus the
  LIC merge, exactly as the customer tiles, so the report and the page cannot disagree.
- **LIC**: `fetchLicPolicyIndex()` (server route; `lic_policy_customers` has RLS with no policies),
  best-effort like CustomerDetail.
- **Calculator**: existing calculator_reports read, `.eq("agent_id")` added.

Pure builder `lib/familyReport.ts` turns all of this into one model; page and PDF render that model.
Unit tests on the builder.

**Per type**: Keep/Switch, port, pain points only on health rows with a report (score < 70, the
Policies list rule). Motor shows its motor score with `motorScoreVerdict`. Life / term / savings
(data-entry, no report_data, score null) show insurer, plan, cover, premium, renewal only. One verdict
per card: the Keep/Switch badge; `final_verdict.label` is not shown beside it.

**Grouping**: by policy, labelled with the holder name; floater cards list members. No attempt to
merge "the same person" across policies by name (names vary between insurers).

## 4. Files

- `frontend/client/src/lib/familyReport.ts` (+ test): model builder, shared-problem detector.
- `frontend/client/src/pages/agent/CustomerReport.tsx`: route `/agent/customers/:id/report`.
- `frontend/client/src/components/FamilyReportPDF.tsx`: react-pdf, large-print rules (11pt body, min 9pt, text >= 5:1).
- `CustomerDetail.tsx`: "Family report" button next to Calculate Cover Need (shown when 1+ analysed policy).
- `lazyRoutes.ts`, i18n en + hi, playground seed (a family with reports AND a calculator row with result_data), `pdfBrand.ts` (export the name-as-image helper).

## 5. Claims ledger

| Shown to the advisor | Source | Verified |
|---|---|---|
| Score, Keep/Switch | `clients.score`, rule `< 70` health only (PoliciesNew.tsx:421/481/777 on pr-6) | 2026-12-02 |
| Pain points / critical actions / port | `report_data.final_verdict` + `.recommendations`, caps 3 / 2 (PoliciesNew.tsx:161/171) | 2026-12-02 |
| Cover per policy | `policyCover()` (customers.ts:272 on pr-6), needs the `coverage:` alias | 2026-12-02 |
| Shared problems | `claim_risk_analysis.*` + `supplementary_coverage.modern_treatments.covered` | 2026-12-02 |
| Yearly premium on file | `buildPortfolioStats` (health: `report_data.premium`, fallback `extracted_data.premium`), "of N" = pricedCount | 2026-12-02 |
| "Compare better plans for X before <date>" | switch rule + renewal date; the portability claim was NOT used (built 2026-12-02) | 2026-12-02 |
| Recommended cover | `calculator_reports.result_data.coverageBreakdown.finalOptimal` | 2026-12-02 |
| "Not on file with you" | absence of a row of that type for this customer | by definition |

## 6. Blast radius

- Customer page tile "Total cover ₹42.25 L" vs "₹1 Cr recommended, ₹57.75 L short" adds up
  INDIVIDUAL policies. Each one pays only for its own holder, so the sum is not a family pool.
  The report must not repeat that number; the tile likely needs the same fix (D1).
- `/docs` customer pages and the playground tour: add one line + one step for the new button.

## 7. Unhappy paths

No policy at all (button hidden, direct URL shows empty state) · report_data null or an old report
missing fields (card shows score + "open full report", no blank sections) · policy pending/failed
(left out, same as the customer page) · motor / life / term / savings rows (own simpler card, see section 3)
· a family member who is a separate customer with no policies (listed under "Not on file") · 20+ policies (PDF paginates, cards never split mid-card) · Hindi
(UI strings Hindi, AI text English with the existing "report is in English" note) · 375px ·
playground mock (returns whole rows, ignores json paths) · refresh / Back · failed read (Retry).

## 8. Reversibility

Read-only. Nothing is written, nothing is deleted. Rollback = revert the commit.

## 9. Founder decisions (escalated, not guessed)

- **D1. Cover gap.** The calculator's `finalOptimal` is the FLOATER cover for the people on the
  floater; children past the age cap get their own `separatePolicies[]` targets, keyed by age, not
  name. The family holds individual policies. Options: (a) show the calculator's plan as it is
  (floater total + any separate policies) beside each person's own cover, with the line "each policy
  pays only for its own holder", and NO single "short by" number (recommended; matching a person to a
  separate-policy target would need DOB and is left out of v1); (b) keep the summed gap as today.
- **D2. Sharing.** v1 = PDF download only, no public share link (one link would expose several people's
  details). OK?
- **D3. PDF language.** react-pdf has no Devanagari shaping, so the PDF body stays English. Every
  person name (not only the advisor's) goes through the `pdfBrand.ts` name-as-image helper, which gets
  exported, so a Devanagari name never prints as boxes. OK for v1?
- **D4. Prod.** Beta (pr-6) first; prod only on your word.
- **D5. Whose report.** Customer + everyone linked to it as a family (recommended), or this customer
  record only? For the case that prompted this both give the same 3 policies, since all three are tagged to
  one customer.

## 10. Critic findings (independent agent, 2026-12-02, checked against origin/pr-6)

Accepted and folded in above: shared-problem paths were wrong (`claim_risk_analysis`, not
`coverage_structure`; no "capped" field for modern treatments); an unaliased select would have broken
`policyCover()`; health premium lives in `report_data.premium`; families are separate customers via
`family_id`; data-entry types have no report_data and motor has its own score; `status = 'done'`
contradicted the pending path; Devanagari names beyond the advisor's; holder_details carries DOB;
D1 ignored separate-policy targets; no rule for matching people across policies (now: group by
policy); line refs; one verdict per card; LIC via the server route; calculator `agent_id` filter;
reuse CustomerDetail's loaders instead of a second copy.

Open: the playground seed's calculator rows have no `result_data`, so section 7 needs seed data for
the tour (added to the files list).

## 11. Founder decisions (2026-12-02)

"Yes, build on beta": D1 (a) no single "short by" number, D2 PDF only, D3 English PDF with names as
images, D4 beta (pr-6) first, D5 family-linked customers included.

## 12. Built (2026-12-02)

`shared/familyReport.ts` (+ 12 tests), `lib/familyReportData.ts`, `pages/agent/CustomerReport.tsx`
(route `/agent/customers/:id/report`), `components/FamilyReportPDF.tsx`, `mergeLicStats` moved into
`lib/lic.ts` (customer page uses it too), `nameAsImage` exported from `pdfBrand.ts`, en + hi strings.
Checked on the playground (cust-1, cust-2): page, Hindi, 375px with no sideways scroll, PDF 3 pages.
Not done: playground seed still has no calculator result_data, so the calculator section shows its
empty state in the demo; the customer page's own "short by" tile is unchanged.
