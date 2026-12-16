# Exclusions claim on /policychecker (2026-12-16)

Tier: **T2** (public claims). Target: `pr-6` (beta.indsure.in) only. Not `main`.
Branch `fix/exclusions-claim-2026-12-16`, worktree `E:\Indsurefi\worktrees\_wtexcl`, from `origin/pr-6` 8e3a09f.

## 0. Finding: what the health report really shows about exclusions

Read from the code on 2026-12-16. No model was called and no report was generated.

1. **There is no exclusions list in any stored report.**
   - `coverage.exclusions` is defined only in `backend/server/policyExtractionPrompt.ts:77`. That
     prompt is dead code: `routes.ts:11` imports it and nothing uses it (repo-wide grep).
   - The prompt that writes every health report is `MASTER_AUDIT_PROMPT`
     (`services/analysisPipeline.ts:808`). Its output schema (`promptTemplate.ts:662-700`,
     `coverage_structure`) has no exclusions field.
   - It tells the model to skip the standard policy exclusions on purpose:
     "(not a standard policy exclusion)" at `promptTemplate.ts:266`.
   - `index.ts:459` already records that `coverage_structure.exclusions` does not exist in a stored
     analysis.
   - So nothing in `frontend/client/src` renders a policy's exclusions. There is nothing to render.
2. **The only exclusion the report knows about is a personal one.** That is a named condition the
   schedule excludes for this insured. `promptTemplate.ts:266` says to file it in
   `waiting_period_analysis.personal_waiting_periods` with `duration_months: null` and a
   `risk_commentary` that says it is permanent.
   - Contradiction: the same prompt's output schema says `"duration_months": "number"`
     (`promptTemplate.ts:740`), and so do `ForensicAuditReport.schema.json:579` and
     `shared/policy.ts:194` (`PersonalWaitingPeriod.duration_months: number`). So the model may
     write `null` or `0`.
3. **What a permanent personal exclusion looks like today, on each surface:**

   | Surface | `duration_months: null` (what the prompt asks for) | `duration_months: 0` (what the schema allows) |
   |---|---|---|
   | Answer 3 risk row, `PolicyAuditReport.tsx:504-516` | `computeUnlockDateMonths` returns null (`shared/policy.ts:904`), so `endDate` falls back to the stored `end_date` (null). `active = !!is_active_today`. **If true:** the row reads "Condition Exclusion: X / Several months remaining before this specific condition is covered / Claims rejected until waiting period ends." A permanent exclusion is shown as temporary. **If false:** the row is dropped, and the exclusion is not mentioned at all. | The unlock date equals the inception date, so `active` is false and the row is dropped. |
   | Waiting Periods table, `PolicyAuditReport.tsx:1895-1903` | `getWaitingPeriodStatus` (`shared/policy.ts:1062`) returns "⚠ Not stated", detail "Not specified in schedule", note "...does not state a duration... Confirm it with the insurer". The schedule did state it: permanent. | `shared/policy.ts:1072` returns **"✅ No waiting period", "Covered from day one"**, in green. This is the most dangerous case. |
   | PDF download, `PolicyPDFDocument.tsx:662-667` | Personal rows are not in the PDF's `waits` list at all. | Same |
   | `risk_commentary` (the only field that says "permanent") | Never rendered on the web report (grep). | Same |

   Also, a personal row has no quote of its own. So `claimRules` (`PolicyAuditReport.tsx:739`)
   gives it the verified quote of whichever rule its title matches. A condition named
   "pre-existing ..." gets the PED waiting-period quote. One named "knee ..." gets the sub-limit
   quote (`RULE_KEYS`, `:239-249`). Either way the quote is from the wrong clause.
4. **What is not proven:** how often this shape happens. No stored sample or fixture in the repo has
   a personal row. The health sample `lib/mock-data.ts` has none, and neither does
   `_archive/IndSure-runs/2026-10-15-audit-1.6.0/result.json`. The code paths above are certain;
   their frequency is unknown. The founder can count it with the read-only query in section 9.
5. **The claims that do not match:**
   - `pcl.i5` "Permanent exclusions", with `pcl.i5n` "the ones written into the annexure"
     (`en.json:4396-4397`, `hi.json:4411-4412`). The annexure is exactly the standard list the
     prompt skips. So this is false both as "what the engine looks for" and as "what the report
     shows".
   - `pcl.faq_a1` "... permanent exclusions ..." (`en.json:4443`, `hi.json:4458`). This line also
     goes into the FAQPage JSON-LD in the prerendered HTML (`data/page-faqs.ts:26`,
     `scripts/prerender.mjs`).
   - `pcl.sub` "reads every clause, exclusion and rider" (`en.json:4419`). As a reading claim it is
     true: the whole document reaches the model for all current traffic
     (`utils/inputBudget.ts:11-13`), and exclusions are read to score
     (`promptTemplate.ts:266, 414, 444`). The Hindi (`hi.json:4434`) uses "छूट", which means a
     discount or exemption, not an exclusion.

## 1. Goal

A person who reads /policychecker and then opens their report finds what the page said they would
find. A person whose schedule excludes a named condition for good is never told that it is
temporary, or that it is covered from day one.

## 2. Options (founder picks one)

Both options include **R**, the report fix. Without R, honest copy still sits above a report that
calls a permanent exclusion "Several months remaining" or "Covered from day one".

### R. Report fix (in both options, frontend only)

- New pure helper in `shared/policy.ts`, `personalExclusionState(pw)`, with unit tests:
  - `never`: the duration is null or 0, **and** `risk_commentary` says permanent
    (`/\bpermanent/i`, not `/\bnot\s+(a\s+)?permanent/i`). That is the prompt's own contract
    (`promptTemplate.ts:266`).
  - `no_end_date`: the duration is null and nothing says permanent. A null duration alone cannot
    tell "permanent" from "duration not stated". So the wording must be true in both cases.
  - `timed`: everything else, including 0 with no "permanent". 0 can be a real case, such as a
    declared condition accepted with no extra wait. Behaviour is unchanged.
- Answer 3 risk row (`PolicyAuditReport.tsx:504-516`):
  - `never`: always shown. "Never covered: {condition}" / "Your policy schedule excludes
    {condition} for good. A claim for it will be refused however long you keep this policy."
  - `no_end_date`: always shown. "{condition}: no end date given" / "Your schedule names
    {condition} but gives no date when cover for it starts, or says it never does. Ask your
    insurer to confirm in writing before you rely on this policy for it."
  - `timed`: title "Condition Exclusion: X" becomes "Not covered yet: X". The rest is unchanged.
  - All three get their own rule key `personal`. No borrowed quote.
- Waiting Periods table row (`:1895-1903`):
  - `never`: "✕ Never covered", tone bad, detail "Excluded for good".
  - `no_end_date`: "⚠ No end date", tone unknown, detail "Ask the insurer when, or if, it is
    covered".
  - `timed`: unchanged.
- `shared/policy.ts` `PersonalWaitingPeriod.duration_months` becomes `number | null`, to match the
  prompt.
- Language: finding text stays in English like the rows around it. The report already says so in
  Hindi (`rpt.english_note`, `hi.json:3742`). Any new heading-type string gets en + hi.
- `risk_commentary` is only tested by the regex, never shown, so no new prose reaches share
  pages. Condition names are already shown today (`:1903`).

### Option 1 (recommended): copy says what the report shows

R, plus a copy change in en + hi:

| Key | Now | New (en) | New (hi) |
|---|---|---|---|
| `pcl.i5` | Permanent exclusions | Illnesses named for you | आपके लिए नाम से लिखी बीमारियां |
| `pcl.i5n` | the ones written into the annexure | ones your schedule singles out, and whether they are ever covered | जिन्हें आपके शेड्यूल में अलग से लिखा गया है, और उनका कवर कभी मिलेगा या नहीं |
| `pcl.faq_a1` | ... waiting periods, permanent exclusions, restoration terms ... | ... waiting periods, illnesses your schedule names for you, restoration terms ... | ... वेटिंग पीरियड, आपके शेड्यूल में नाम से लिखी बीमारियां, रिस्टोरेशन की शर्तें ... |
| `pcl.sub` | (en unchanged: the reading claim is true, see 0.5) | unchanged | "छूट" becomes "एक्सक्लूज़न", the word `hi.json:4458` already uses |

The same claim appears on sibling pages. These are included by default, since each is a one-line
removal of the same overclaim. The founder can drop them.

| Key | Page | Change |
|---|---|---|
| `how.s2_d3` (en) | /how-it-works "Decipher" | "Exclusions buried in annexures most people never open" becomes "Illnesses your schedule singles out for you, which most people never spot". hi already says "शर्तें" (conditions); align it to the new en. |
| `cflow.an_health_d` (en) | /analyze health card | Drop ", and exclusions" from the list. hi already has no exclusions. |
| `cauth.benefit_2` (en + hi) | sign-in / sign-up side panel | "silent exclusions" becomes "illnesses named for you". The "50+ risk checks" number is **not** touched here; it has no source and goes to the follow-up list. |
| `ccmp.sub` (hi only) | /compare | "छूटें" becomes "एक्सक्लूज़न". Compare does show exclusions (catalog `notable_exclusions`), so only the Hindi word was wrong. |

### Option 2: the report lists the policy's exclusions (A-full)

The briefed version, "render `coverage.exclusions`", has no data behind it (0.1). To list exclusions
the report must first extract them:

- Add `coverage_structure.notable_exclusions: [{ name, permanent, source_quote }]` to
  `MASTER_AUDIT_PROMPT`. Following `wordingProfile.ts:204`, it would skip the standard IRDAI
  Excl01-18 and link to /learn/permanent-exclusions for those. Bump `PROMPT_VERSION`. Have the
  server verify the quotes the way `clauseSources.ts` does today.
- Render a section with an empty state for every older report ("This report was made before we
  listed exclusions").
- **Costs and limits:**
  - It needs an EC2 backend deploy (splice, not overwrite), not just a pr-6 push.
  - It only covers reports made after it ships.
  - It cannot be checked in this session: the brief forbids Gemini calls and `/api/*/analyze`.
    Proving it works needs a paid run the founder approves.
  - Until it ships, the page is still false, so Option 1's copy is needed in the meantime anyway.
- Copy after it ships: keep "Permanent exclusions". `i5n` becomes "the ones beyond the standard
  list".

Considered and rejected: showing the catalog `notable_exclusions` for a report matched by insurer
and product name. A report stores no catalog id (`analysisPipeline.ts:749-759` matches wordings by
name at analysis time), so this would be a fuzzy match. Showing another plan's exclusions as yours
is worse than showing none.

## 3. Claims ledger (Option 1)

| Claim shown | Source of truth | Verified |
|---|---|---|
| "Illnesses named for you" / "...whether they are ever covered" | `personal_waiting_periods` rendered at `PolicyAuditReport.tsx:1895` (table) and `:504` (Answer 3), with R's three states | 2026-12-16, after R |
| faq_a1 "illnesses your schedule names for you" | same | same |
| `pcl.sub` "reads every clause, exclusion and rider" (unchanged) | whole document sent for all current traffic, `inputBudget.ts:11-13`; exclusions read for scoring, `promptTemplate.ts:266, 414, 444` | 2026-12-16 |
| Report "Never covered: X" | personal row, duration null/0, `risk_commentary` says permanent, per `promptTemplate.ts:266` | 2026-12-16 |
| Report "X: no end date given" | personal row, duration null, no "permanent" | 2026-12-16 |

## 4. Blast radius

- The FAQPage JSON-LD in `dist/policychecker/index.html` follows `pcl.faq_a1` at build. Check the
  built HTML.
- The held rotating headline word "The exclusions," (`docs/plans/2026-12-15-site-motion-touches.md`,
  ledger row 1) cites `pcl.i5` and `:509` as its source. After this change both citations are gone,
  so that word stays held. Under Option 1 it should not ship at all.
- Other "exclusion" lines checked and left alone:
  - `pf.c_scored_on`: true, the score counts consumables and personal exclusions.
  - `cflow.pr_i3`, `pr_s2`, `pr_p3_b`: progress labels while a policy is being read, describing
    the reading.
  - `ccmp.*` en: true, compare shows catalog exclusions.
  - `rpt.tip_gap`, `rpt.tip_oop`: describe score parts.
- No other surface renders `personal_waiting_periods` (grep: frontend only `PolicyAuditReport.tsx`;
  backend `clauseSources.ts:165` strips quotes; `sachRetrieval` does not include it).

## 5. Unhappy paths (to exercise after build)

- An old report with no `personal_waiting_periods`, or the legacy `other_waiting_periods`: nothing
  changes.
- A fixture with four personal rows (null + "permanent"; null; 0 + "permanently excluded"; 24
  months active). Load it through the existing `sessionStorage` `IndSure_report` read path in
  `pages/report.tsx`, on the local dev server only. Check the Answer 3 rows and the table rows.
- An empty `condition` string falls back to "A condition named in your schedule".
- Hindi locale; 375 px with a long condition name; print view.
- /policychecker in en and hi; the built HTML JSON-LD.
- `npm run build` in `frontend/`; `npm run guard`; the unit tests for the helper.

## 6. Reversibility

Copy and rendering only. No data is written, no schema changes, no backend change. One revert per
commit undoes it.

## 7. Founder decisions

1. **Option 1 or Option 2.** The recommendation is Option 1 now. Option 2 is a separate project if
   the founder wants exclusions listed in the report.
2. Under Option 1, the sibling lines in section 2 are included unless the founder says otherwise.

## 8. Out of scope (follow-ups, not silent additions)

- The PDF omits personal rows entirely (`PolicyPDFDocument.tsx:662-667`). This is an existing gap
  that this change does not make worse.
- The prompt schema `"duration_months": "number"` (`promptTemplate.ts:740`) contradicts line 266.
  Fixing it is a prompt change: `PROMPT_VERSION` bump plus an EC2 deploy.
- `POLICY_EXTRACTION_PROMPT` is dead code (`routes.ts:11`).
- `cauth.benefit_2` "50+ risk checks per policy" has no source.
- `pcl.i7`-`i9` (zone, employer dependency, riders) and `pcl.every_clause` / `pcl.o2b` ("every
  clause") were not audited here.
- The waiting-table status labels are English-only (`shared/policy.ts:1036-1110`).

## 9. Optional evidence query (read-only, founder runs in Supabase; counts only, no names)

```sql
with pw as (
  select 'clients' as src, e
  from clients, jsonb_array_elements(
    case when jsonb_typeof(report_data->'waiting_period_analysis'->'personal_waiting_periods') = 'array'
         then report_data->'waiting_period_analysis'->'personal_waiting_periods' else '[]'::jsonb end) e
  union all
  select 'individual_policies', e
  from individual_policies, jsonb_array_elements(
    case when jsonb_typeof(report_data->'waiting_period_analysis'->'personal_waiting_periods') = 'array'
         then report_data->'waiting_period_analysis'->'personal_waiting_periods' else '[]'::jsonb end) e
)
select src,
  count(*) as personal_rows,
  count(*) filter (where e->'duration_months' is null or e->'duration_months' = 'null'::jsonb) as no_duration,
  count(*) filter (where e->'duration_months' = '0'::jsonb) as zero_duration,
  count(*) filter (where e->>'risk_commentary' ilike '%permanent%') as says_permanent
from pw group by src;
```

## 10. Critic decision log

(filled in after the independent critic pass)
