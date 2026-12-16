# Exclusions claim on /policychecker (2026-12-16)

Tier: **T2** (public claims). Target: `pr-6` (beta.indsure.in) only. Not `main`.
Branch `fix/exclusions-claim-2026-12-16`, worktree `E:\Indsurefi\worktrees\_wtexcl`, from `origin/pr-6` 8e3a09f.
Status: **Option 1 picked by the founder on 2026-12-16 and built** (section 11).

## 0. Finding: what the health report really shows about exclusions

Read from the code on 2026-12-16. No model was called and no report was generated. An
independent critic re-checked each point; its corrections are folded in.

1. **No stored report holds a list of policy exclusions.**
   - `coverage.exclusions` is defined only in `backend/server/policyExtractionPrompt.ts:77`. That
     prompt is dead code: `routes.ts:11` imports it and nothing calls it.
   - The prompt behind every health report is `MASTER_AUDIT_PROMPT`
     (`services/analysisPipeline.ts:808`). Its output schema (`promptTemplate.ts:662-758`) has no
     exclusions field.
   - `index.ts:457-459` already records that `coverage_structure.exclusions` does not exist in a
     stored analysis.
   - So nothing in `frontend/client/src` renders a policy's exclusions. There is no data to render.
2. **The report only knows about personal exclusions.** A personal exclusion is a condition the
   schedule names for this insured person. `promptTemplate.ts:266` files a permanent one under
   `waiting_period_analysis.personal_waiting_periods`, with `duration_months: null` and a
   `risk_commentary` that says it is permanent.
   - The same prompt's output schema says `"duration_months": "number"` (`promptTemplate.ts:740`).
     So do `ForensicAuditReport.schema.json:579` and `shared/policy.ts:194`.
   - Nothing checks the audit output against a schema. So the model may write `null`, `0`, or even
     a string.
   - The health sample stores a permanent exclusion as `0` plus "PERMANENTLY EXCLUDED"
     (`lib/mock-data.ts:104-108`, for maternity).
3. **How a permanent personal exclusion shows today, surface by surface:**
   - **Answer 3 risk row** (`PolicyAuditReport.tsx:504-516`):
     - **`null`:** `computeUnlockDateMonths` returns null (`shared/policy.ts:904`), so the row
       falls back to the stored `end_date`, which is null. `active = !!is_active_today`.
       - If `active` is true, the row reads "Condition Exclusion: X / Several months remaining
         before this specific condition is covered / Claims rejected until waiting period ends".
         A permanent exclusion is shown as temporary.
       - If `active` is false, the row is dropped.
     - **`0`:** when `policy_inception_date` is set, the unlock date is the inception date, so
       `active` is false and the row is dropped. Without an inception date, it behaves like
       `null`.
     - When the row is dropped, only a model-written score deduction or failure point can still
       mention the condition (`:612-627`, `:745-749`).
   - **Waiting Periods table** (`:1895-1903`):
     - **`null`:** "⚠ Not stated / Not specified in schedule", with a note telling the reader to
       confirm the duration with the insurer.
     - **`0`:** **"✅ No waiting period / Covered from day one", in green.** `getWaitingPeriodStatus`
       tests `duration <= 0` before `isActive` (`shared/policy.ts:1062-1079`).
   - **PDF** (`PolicyPDFDocument.tsx:662-667`): personal rows are not included, for either value.
     The header can still say "All served" (`:1082`).
   - **`risk_commentary`**, the only field that says "permanent", is never shown on the web
     report.
   - **Wrong quotes and wrong advisor questions.** A personal row has no quote of its own, so it
     takes the verified quote of whichever rule its title happens to match.
     - Titles are matched by `RULE_KEYS` (`:239-249`) and quotes attached by `:729-739`.
     - The advisor questions card and the topics passed to an advisor match titles the same way
       (`shared/advisorPrompt.ts:60-78`, report `:598-610`, `:1480`).
     - So a condition named "pre-existing diabetes" gets the PED waiting-period quote and the
       question "can that wait be shortened?". A condition named "knee ..." gets the sub-limit
       question.
4. **Not proven:** how often this happens. No stored sample or fixture has a personal row
   (`_archive/IndSure-runs/2026-10-15-audit-1.6.0/result.json` has `[]`). The code paths above are
   certain, but their frequency is unknown. Section 9 has a read-only count the founder can run.
5. **The claims that do not match the report:**
   - **`pcl.i5`** "Permanent exclusions", with **`pcl.i5n`** "the ones written into the annexure"
     (`en.json:4396-4397`, `hi.json:4411-4412`). The annexure's list is not extracted at all.
   - **`pcl.faq_a1`** "... permanent exclusions ..." (`en.json:4443`, `hi.json:4458`). This text
     also goes into the FAQPage JSON-LD in the prerendered HTML (`data/page-faqs.ts:26`,
     `scripts/prerender.mjs`).
   - **`pcl.sub`** "reads every clause, exclusion and rider" (`en.json:4419`).
     - When only a schedule is uploaded and no wording matches (`analysisPipeline.ts:804`), there
       may be no exclusions in the text at all.
     - Its Hindi (`hi.json:4434`) uses "छूट", which reads as "discount" or "exemption".

## 1. Goal

A person who reads /policychecker, then opens their report, finds what the page promised. A person
whose schedule names a condition with no cover date is never told "covered from day one", "several
months remaining", or "not stated".

## 2. Options (founder picks one)

Both options include **R**. Without R, honest copy still sits above a report that can show a
permanent exclusion as green or as temporary.

### R. Report fix (in both options, frontend and `shared/` only, no backend change)

- **New pure helper** `personalWaitState(pw)` in `shared/policy.ts`, with unit tests in
  `backend/server/tests/`. It returns:
  - `timed` only when the row carries a real wait: a number `duration_months > 0`, a parseable
    `end_date`, or a number `months_remaining > 0`. These rows behave as today.
  - `no_end_date` for everything else: `null`, `0`, a negative number, a string or a missing
    value. A personal row is a wait imposed on a known condition (`promptTemplate.ts:264`), so a 0
    is far more likely a permanent exclusion squeezed into a number than "no wait". **A personal
    row is never shown in green.**
  - There is **no "never covered" state.** A null cannot tell "permanent" from "not stated", and a
    regex over model prose misfires both ways (section 10, items 1-2). The `no_end_date` wording is
    true in both cases.
- **Answer 3 risk row:**
  - `no_end_date` is always shown, whatever `is_active_today` says. Severity high.
    - en title: "No cover date for {{condition}}". hi: "{{condition}} के कवर की कोई तारीख़ नहीं".
    - en body: "Your policy names {{condition}}, but we could not find when cover for it starts, or
      whether it ever does. It may never be covered. Ask your insurer to confirm in writing before
      you count on this policy for it."
    - hi body: "आपकी पॉलिसी में {{condition}} का नाम है, पर हमें यह नहीं मिला कि इसका कवर कब शुरू
      होगा, या कभी होगा भी या नहीं। हो सकता है यह कभी कवर न हो। इस पॉलिसी पर इसके लिए भरोसा करने
      से पहले बीमा कंपनी से लिखित में पूछ लें।"
    - en red line: "Until the insurer confirms, plan as if a claim for it will be refused."
    - hi red line: "जब तक बीमा कंपनी पक्का न करे, मान कर चलें कि इसका क्लेम ठुकराया जा सकता है।"
  - `timed`: the title "Condition Exclusion: X" becomes "Not covered yet: {{condition}}" (hi:
    "अभी कवर नहीं: {{condition}}"). Its body and red line are unchanged. They are English finding
    text, like the rows around them.
  - A missing or empty condition becomes "A condition named in your schedule" (hi: "आपके शेड्यूल में
    लिखी एक बीमारी").
  - **The key is set on the risk item itself, never matched from the title:**
    - In claim rules the key is `personal`, so no quote is borrowed from another rule.
    - In `advisorQuestions` it is `generic`, via a new optional `key` on `AdvisorFinding`. That
      means: no topic is passed to the advisor (`gapTopics` drops `generic`), and the admin-app
      topic mirror is untouched. The card asks `advq.q_generic` ("My report flags "...". What does
      this mean for my claims...").
    - A test proves that "pre-existing diabetes" and "knee pain" titles no longer file as `ped` or
      `sublimit`.
- **Waiting Periods table row:**
  - `no_end_date`:
    - Label: "⚠ No cover date" (hi "⚠ कवर की तारीख़ नहीं"), in the red tone.
    - Detail: "It may never be covered. Ask the insurer." (hi "हो सकता है यह कभी कवर न हो। बीमा
      कंपनी से पूछें।").
    - The ℹ note is the en/hi body above.
  - `timed`: unchanged, except that the detail no longer prints a blank "{{n}} months" when only
    `end_date` is known.
- `PersonalWaitingPeriod.duration_months` in `shared/policy.ts` becomes `number | null`.
- Every new string goes through `t()`, with en and hi under `rpt.*`.
- `risk_commentary` is neither read nor shown, so no new model prose reaches share pages.
  Condition names are shown today already (`:1903`).

### Option 1 (recommended): the copy says what the report shows

R, plus these copy changes (en and hi):

| Key | Page | New en | New hi |
|---|---|---|---|
| `pcl.i5` | /policychecker | Illnesses named for you | आपके लिए नाम से लिखी बीमारियां |
| `pcl.i5n` | /policychecker | the ones your schedule names, and what it says about each | जो आपके शेड्यूल में नाम से लिखी हैं, और हर एक के बारे में उसमें क्या लिखा है |
| `pcl.faq_a1` | /policychecker + JSON-LD | Room rent caps, co-payments, disease sub-limits, waiting periods, illnesses your schedule names for you, restoration terms, zone limits, and which riders change a claim. | रूम रेंट की सीमा, को-पे, बीमारियों की सब-लिमिट, वेटिंग पीरियड, आपके शेड्यूल में आपके लिए नाम से लिखी बीमारियां, रिस्टोरेशन की शर्तें, ज़ोन की सीमा, और कौन से राइडर क्लेम पर असर डालते हैं। |
| `pcl.sub` | /policychecker hero | Upload the policy you already own. The engine reads every clause and rider in it, and tells you what you are actually covered for, in the words you would use yourself. | जो पॉलिसी आपके पास है उसे अपलोड करें। इंजन उसकी हर शर्त और राइडर पढ़ता है, और बताता है कि असल में आपको किस चीज़ का कवर है, उन्हीं शब्दों में जो आप ख़ुद बोलते हैं। |
| `how.s2_d3` | /how-it-works | Illnesses your schedule names just for you, which most people miss | आपके शेड्यूल में सिर्फ़ आपके लिए लिखी बीमारियां, जिन्हें ज़्यादातर लोग देख नहीं पाते |
| `cflow.an_health_d` | /analyze health card | Upload your health insurance policy. Understand your room limits, co-pays, deductibles and coverage areas. See what a ₹5L or ₹20L hospitalization will really cost you. | unchanged (has no exclusions claim) |
| `cflow.pr_i3` | analysis progress screen | Finding the clauses most claims fail on... | unchanged (already says this) |
| `cauth.benefit_2` | sign-in / sign-up panel | Risk checks on every policy: room-rent caps, waiting periods, illnesses named for you. | हर पॉलिसी की जांच: कमरे के किराए की सीमा, वेटिंग पीरियड, आपके लिए नाम से लिखी बीमारियां। |
| `ccmp.sub` | /compare | unchanged (true: compare shows catalog exclusions) | "छूटें" becomes "और जो कवर नहीं है" |
| `prerender.mjs:269` | "/" server HTML intro | drop "exclusions, " from "...waiting periods, exclusions, and the gaps..." | n/a (en only) |
| `prerender.mjs:686` | /how-it-works HowTo JSON-LD step 3 | "See your coverage, limits, waiting periods and gaps explained simply." | n/a (en only) |

Notes on the table:
- **`pcl.i5n` "what it says about each"** holds for both states. A `timed` row gives its wait, and
  a `no_end_date` row says no date was found. When a report has no personal rows, nothing is
  listed. That is the same as every other "looks for" item here: the section is headed "What the
  engine looks for" (`pcl.chk_h`).
- **`cauth.benefit_2`** drops its unsourced "50+" in the same edit.
- **The Hindi** uses plain words ("नाम से लिखी बीमारियां", "जो कवर नहीं है") rather than "छूट" or
  "एक्सक्लूज़न".

### Option 2: the report lists the policy's exclusions

The briefed version, "render `coverage.exclusions`", has no data behind it (0.1). To list exclusions,
the report must first extract them:

- **Prompt:** add `coverage_structure.notable_exclusions: [{ name, permanent, source_quote }]` to
  `MASTER_AUDIT_PROMPT`.
  - Following `wordingProfile.ts:204`, it would skip the standard IRDAI Excl01-18 and link to
    /learn/permanent-exclusions for those.
  - Bump `PROMPT_VERSION`, and verify the quotes on the server the way `clauseSources.ts` does today.
- **Report:** a new section, with an empty state for every older report.
- **Costs and limits:**
  - It needs an EC2 backend deploy (splice, not overwrite), not just a pr-6 push.
  - It only covers reports made after it ships.
  - It adds output tokens to every audit.
  - The list is often empty when only a schedule was uploaded and no wording matched
    (`analysisPipeline.ts:804`).
  - It **cannot be verified in this session**: the brief forbids Gemini calls and `/api/*/analyze`.
    A paid test run needs the founder's approval.
  - Until it ships the page stays false, so Option 1's copy is needed in the meantime anyway.

**Considered and rejected:** showing the catalog `notable_exclusions` for a report matched by insurer
and product name. A report stores no UIN or catalog id, so the match would be fuzzy. Showing another
plan's exclusions as yours is worse than showing none.

## 3. Claims ledger (Option 1)

| Claim shown | Source of truth | Verified |
|---|---|---|
| "Illnesses named for you" / "what it says about each" | `personal_waiting_periods`, rendered at `PolicyAuditReport.tsx:1895` (table) and `:504` (Answer 3), both states after R | 2026-12-16 (built; section 11) |
| faq_a1, how.s2_d3, cauth.benefit_2 "illnesses ... named for you" | same | 2026-12-16 (built; section 11) |
| `pcl.sub` "reads every clause and rider in it" | the whole upload reaches the model when within budget (`inputBudget.ts` tier 1, `truncateHeadTail` only past budget, and flagged) | 2026-12-16 |
| "Finding the clauses most claims fail on" | the prompt's scoring rules (`promptTemplate.ts` STEP 4 table, `:414-449`) | 2026-12-16 |
| Report "No cover date for X ... It may never be covered" | personal row in `no_end_date` state; `promptTemplate.ts:266` (permanent goes here) | 2026-12-16 (built; section 11) |
| Report "Not covered yet: X" | personal row with a real wait (`timed`) | 2026-12-16 (built; section 11) |

## 4. Blast radius

- FAQPage JSON-LD and the server HTML: rebuild, then check `dist/policychecker/index.html`,
  `dist/index.html` and `dist/how-it-works/index.html` for the old phrases.
- **Held rotating word "The exclusions,"** (`docs/plans/2026-12-15-site-motion-touches.md`, ledger
  row 1) cites `pcl.i5` and `:509`. Both go away, so that word must not ship. Tell the session that
  owns it.
- Advisor questions card: covered by R's key override.
- Score deductions: a model-written "Permanent personal exclusion, 12 pts" may sit beside a "No
  cover date" row. These do not contradict each other ("It may never be covered"). Accepted.
- Left alone, with reasons:
  - `pf.c_scored_on`: true, the score counts consumables and personal exclusions.
  - `cflow.pr_s2` "Parsing exclusions & sub-limits": describes reading. Risky, but it is not a
    promise of output.
  - `ccmp.*` en: true.
  - `rpt.tip_gap` and `rpt.tip_oop`: describe parts of the score.
- Listed as follow-ups (section 8), not fixed here: blog lines, the Terms page, Sach's "I will read
  this straight off your own schedule", and the other "छूट" uses in Hindi.

## 5. Unhappy paths (exercised after build)

- An old report with no `personal_waiting_periods`, or with the legacy `other_waiting_periods`:
  nothing changes.
- A local fixture with six personal rows. It is loaded through the existing `sessionStorage`
  `IndSure_report` read path in `pages/report.tsx`, on the local dev server only:
  1. null + "permanent"
  2. null with no commentary
  3. 0 + "permanently excluded"
  4. the string "Permanent"
  5. 24 months, active
  6. `end_date` only

  Check the Answer 3 rows, the table, and the advisor questions card.
- An empty `condition` string.
- Hindi; 375 px with a long condition name; the print view.
- /policychecker, /how-it-works, /compare and the sign-in panel, in en and hi.
- `npm run build` in `frontend/`, `npm run guard`, and `npm test` (the helper and advisor tests).

## 6. Reversibility

Copy and rendering only. No data is written, and nothing changes in the schema or the backend. One
revert per commit undoes it.

## 7. Founder decisions

1. **Option 1 or Option 2.** The recommendation is Option 1 now. Option 2 would be its own project,
   if the founder wants exclusions listed in the report.
2. Under Option 1, the sibling lines in the table are included unless the founder says otherwise.

## 8. Out of scope (follow-ups, not silent additions)

- **PDF:** it omits personal rows (`PolicyPDFDocument.tsx:662-667`), and "All served" can show
  above a policy with a permanent exclusion (`:1082`).
- **Prompt and schema:**
  - The schema says `"duration_months": "number"` (`promptTemplate.ts:740`), which contradicts
    `:266`. Fixing it is a prompt change, so it needs a `PROMPT_VERSION` bump and an EC2 deploy.
  - `POLICY_EXTRACTION_PROMPT` is dead code (`routes.ts:11`).
- **Copy:**
  - Sach `index.ts:827-828` says "I will read this straight off your own schedule" for clauses
    the audit never extracts.
  - Blog lines: `blog/guides-2026/drafts-a.ts:105`, `blog-narrative-2026b.ts:29, 98`.
  - `TermsOfService.tsx:101-103`, which also uses the word "AI".
  - `pcl.i7`-`i9`, `pcl.every_clause` and `pcl.o2b` were not audited here.
- **Hindi:**
  - "छूट" is still used for "exclusion" at `hi.json:3481, 3780, 4144, 4186, 4310, 5484`, and
    `2218` uses a third word. Pick one plain term and apply it everywhere.
  - The waiting-table status labels are English-only (`shared/policy.ts:1036-1110`).

## 9. Optional evidence query

Read-only. The founder runs it in Supabase. It returns counts only, no names. Not run here.

```sql
with src as (
  select 'clients' as t, report_data as r from clients
  union all select 'individual_policies', report_data from individual_policies
  union all select 'analysis_jobs', result from analysis_jobs
), pw as (
  select t, e from src,
  jsonb_array_elements(
    case when jsonb_typeof(r->'waiting_period_analysis'->'personal_waiting_periods') = 'array'
         then r->'waiting_period_analysis'->'personal_waiting_periods' else '[]'::jsonb end) e
)
select t,
  count(*) as personal_rows,
  count(*) filter (where e->'duration_months' is null or e->'duration_months' = 'null'::jsonb) as no_duration,
  count(*) filter (where e->'duration_months' = '0'::jsonb) as zero_duration,
  count(*) filter (where jsonb_typeof(e->'duration_months') = 'string') as text_duration,
  count(*) filter (where e->>'risk_commentary' ilike '%permanent%') as says_permanent
from pw group by t;

-- Legacy shape, for completeness:
select count(*) from (
  select report_data as r from clients union all select report_data from individual_policies
  union all select result from analysis_jobs
) s where jsonb_typeof(r->'waiting_period_analysis'->'other_waiting_periods') = 'array'
      and jsonb_array_length(r->'waiting_period_analysis'->'other_waiting_periods') > 0;
```

## 10. Critic decision log (independent critic, 2026-12-16)

The critic saw only this file and the code, not the builder's reasoning. Its verdict: "ship after
fixes".

| # | Critic finding | Resolution |
|---|---|---|
| 0.x | Corrections to the finding: 266 only routes permanent rows, it does not "skip" anything; a 0 row is dropped only when an inception date is set; "not mentioned at all" was too strong; the mock stores permanent as 0 | **Fixed** in section 0 |
| 1 | BLOCKER: 0 with no "permanent" still showed green; the regex missed "lifelong", "never be covered"; a string duration went to `timed` | **Fixed**: `timed` only with a real wait, everything else `no_end_date`, never green |
| 2 | BLOCKER: the "permanent" regex fires on "no permanent exclusion", "may be permanent", and similar, so a covered condition could read "Never covered" | **Fixed**: the `never` state is dropped; one honest wording ("It may never be covered") |
| 3 | A stored `end_date` was ignored | **Fixed**: `end_date` or `months_remaining` makes a row `timed` |
| 4 | The advisor card and topics match titles too; the plan did not say how the key is set | **Fixed**: the key is set on the item; advisor key `generic`; test added |
| 5 | "whether they are ever covered" was false for `no_end_date`, for reports with no rows, and for the PDF | **Fixed**: "what it says about each". No rows: **Accepted** (the section is "what the engine looks for"). PDF: **follow-up** (section 8) |
| 6 | Blast radius missed `prerender.mjs:269`, `:686`, `cflow.pr_i3`, blog, Terms, Sach | **Fixed** for the prerender lines and `pr_i3`; the rest is a **follow-up** |
| 7 | New labels had no Hindi; the plan gave no Hindi for the sibling lines | **Fixed**: every string goes through `t()`, and all Hindi is written above |
| 8 | `cauth.benefit_2` kept "50+" | **Fixed**: dropped |
| 9 | The Hindi term fix was partial; "एक्सक्लूज़न" is jargon | **Fixed** for lines touched here (plain Hindi); the rest is a **follow-up** |
| 10 | "for good" and "singles out" are idioms; the body blamed the schedule | **Fixed**: wording rewritten |
| 11 | The query missed `analysis_jobs.result` and `other_waiting_periods` | **Fixed** |
| 12 | Deductions may sit beside the new row | **Accepted** (section 4) |
| 13 | Option 2 costs were missing tokens and the empty-list case; rejecting the catalog idea is correct | **Fixed** |

Scope is locked at the above. Anything found during the build becomes a new item.

## 11. Build log (2026-12-16, Option 1)

Commits on `fix/exclusions-claim-2026-12-16`, rebased onto `origin/pr-6` db46a18:
- `9c0ba49` Report fix R: `personalWaitState`, rows, table, keys, `rpt.pw_*` en + hi, tests.
- `2bb47d1` Copy, en + hi, plus the two `prerender.mjs` strings.

One refinement made during the build, within the plan's rules: a numeric duration decides on its
own. A 0 next to an `end_date` is `no_end_date`, because the model often copies the start date
across. Without this, the "never green" rule broke for that shape: the table showed "No waiting
period". A test covers it.

Checks:
- **Tests:** `npm test`: 1073 tests, 1072 pass, 0 fail (one not run, as before). Six test files
  failed on the first run only because this new worktree had not installed `backend/` packages. The new
  `personalWaitState.test.ts` has 13 tests: the helper states, plus advisor keys ("pre-existing"
  and "knee" titles no longer file as `ped` or `sublimit`, and no topic is passed on).
- **Typecheck:** `tsc --noEmit -p backend` is clean.
- **Guard:** PASS. No budget grew: sub-14px 703/797, low-contrast 306/359, native-dialog 5/5.
- **Build:** `npm run build` in `frontend/` passes; prerender wrote 8/8 real HTML.
  - `dist/policychecker/index.html` has the new text in the page and in the FAQPage JSON-LD.
  - None of the old phrases appear in `dist/policychecker`, `dist/index.html` or
    `dist/how-it-works`.
- **Fixture:** `PolicyAuditReport` was rendered server-side (vite `ssrLoadModule`, no port, no
  network) with the health sample plus six personal rows, in en and hi. Every row showed the
  expected state:
  - null + "permanent", active: "No cover date" (was "Several months remaining").
  - null, not active: shown (was dropped).
  - 0 + end date: "⚠ No cover date" (was a green "No waiting period").
  - The string "Permanent": "No cover date".
  - 36 months: countdown, "Not covered yet".
  - Empty name + end date: countdown under "A condition named in your schedule" (the table used
    to say "Not stated").
- **Not done:** a visual check in a browser at 375 px or in print. The worktree's dev server could
  not be added to the shared launch file, so the render check above is text only. The rows reuse
  existing components with no new layout.
