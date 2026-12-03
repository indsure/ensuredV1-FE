# Life and term rebuild: plan (nothing built)

Tier **T2**: new surface, public copy (`/life`, `/term`, share links), backend routes, a bulk
write to the shared prod+beta database, and a money figure (surrender value) shown to advisors.

Basis: code read at `origin/pr-6` 6579fe2 (beta) and `origin/main` 45fb7cd (prod). The life
files are identical on both, except `lib/home.ts` (Home), which is beta only. Nothing was run,
no Gemini call was made, and no database was read.

## 1. Goal

An advisor opens **Life**, sees every life and term policy with the facts that matter
(cover, premium and when it is due, when it ends, surrender value), and opens a policy to see
what it contains, what it does not, and what could not be found. No score, rating,
recommendation or adequacy number anywhere.

## 2. Principle, made testable

- A fact appears only with a source: a read field, a confirmed document term, or an
  advisor-entered insurer figure. Each one carries its basis label.
- **"Not in this policy"** needs words in the document that say so (for example
  "Maturity Benefit (Rs.) 0", "Non-Linked", "Non-Participating", "Rider: Not opted").
  A null, an empty field or a missing rider is **"Not found in document"**, never absence.
- On a policy read by OCR from a scan, nothing is marked "Not in this policy". This is the
  same rule motor uses (`shared/motorAddOns.ts`: a scan proves nothing absent).
- Something mentioned only in the policy wording (a contents page, a product-wide clause),
  with no line on the schedule, is **"Not found in document"**, with the note "Mentioned in
  the policy wording, not on this schedule". Real case: an HDFC Click2Achieve kit lists four
  optional CI and waiver covers in its contents. That lists what the product offers, not what
  this customer bought.

## 3. Checklist items and their sources

New key `extracted_data.life_feature_findings`. It follows the pattern of `add_on_findings`:
not an EXTRACTION_FIELDS entry, so the review form never flattens it, and it is kept by
`mergeExtractedData` on save. Shape:
`{ version: 1, scannedAt, fromScan, findings: [{ id, state, detail, amount, evidence, page }] }`,
where `state` is `included | not_in_policy | not_found`.

It is produced by a **deterministic** scanner, `shared/lifeFeatures.ts` (no AI, no network).
The scanner runs on the same document text the data-entry lane already holds, plus the fields
already read, plus any confirmed document-rules facts. "Doc rules" below means
`policy_rule_facts` (only the 2 supported products, plus the illustration reader).

**Rider scanning already exists**, but nothing uses it: `shared/termRiders.ts` (`scanTermRiders`,
states present / absent_proven / not_found / check_manually) was built against ABSLI and Bajaj
term schedules, and only `backend/server/tests/termRiders.test.ts` imports it. `lifeFeatures.ts`
builds on it, with `check_manually` mapped to "Not found" plus a note. Its scoring
(`HOLDING_TERM_PLAN_POINTS`, rider `weight`, `MAX_RIDER_POINTS`, `scoreTermPolicy`,
`termScoreCaption`) is deleted, as the display-only rule requires.

The scanner must run **inside `extractStructuredData`** (the motor scan runs there too). A re-read
(`routes.ts` ~6540) replaces `extracted_data` and keeps only `value_evidence` and
`policy_parameters`, so findings written anywhere else are lost on the next re-read.
`fromScan` follows motor's exception: a scan whose schedule pages were read by vision
(`dataExtraction.ts` ~96) is not treated as a scan.

### Both life and term

| Item | Included when | Not in this policy when | Source today |
|---|---|---|---|
| Life cover (death benefit) | `sum_assured` read, with `field_sources.sum_assured` excerpt found in text | never (every policy pays on death) | exists |
| Death benefit paid as | term: `death_benefit_payout` (lump sum / income) | never | exists (term only) |
| Accidental death rider | rider row on schedule with name and premium or sum assured | rider table present and states Nil / Not opted for it | **new** (scanner) |
| Critical illness rider or cover | as above | as above | **new** |
| Waiver of premium | as above, or plan option on schedule names it | as above | **new** |
| Disability (TPD) rider | as above | as above | **new** |
| Terminal illness benefit | schedule or plan-option benefit table names it | never from wording alone | **new**, low reliability |
| Return of premium / maturity amount | `maturity_amount` > 0 with excerpt, or `plan_type` says return of premium | `maturity_amount` = 0 with excerpt (e.g. "Maturity Benefit (Rs.) 0"), or doc rules `benefits.maturity` = not_applicable | partly exists |
| Second life (joint / spouse) | two life assured named on schedule | never | **new** |
| Nominee named | `nominee_name` read | never | exists (internal only, never shared) |

### Life (savings) only

| Item | Included when | Not in this policy when | Source today |
|---|---|---|---|
| Maturity benefit | `maturity_amount`, else `illustrated_maturity_value` (labelled "from illustration"), else doc rules `benefits.maturity` | as row above | exists |
| Regular payouts | `payout_amount` + `payout_frequency` (+ start/end), or doc rules `benefits.income` / `survival_recurring` | doc rules not_applicable | exists |
| Bonus (participating) | `bonus_per_1000` or `vested_bonus`, or doc rules `identity.participating` = yes | "Non-Participating" / "Non Par" printed in plan name or schedule | partly; scanner adds the "Non-Par" text |
| Market-linked fund (ULIP) | `fund_value`, or UIN 4th character `L` | UIN 4th character `N`, or "Non-Linked" printed | `uin` exists; the UIN rule is new and reliable |
| Policy loan | doc rules `loan.*` confirmed | doc rules say no loan | supported products only |
| Surrender value | resolver returns an amount (section 5) | never from silence | partly |

At-a-glance facts (not checklist items): client, insurer, plan, UIN, type, sum assured,
premium and frequency, next due date (with basis), policy term, premium paying term, start
date, maturity or cover end date, cover till age (term), surrender value with basis.

## 4. What we cannot extract reliably today

- **There is no measured accuracy for any life or term field.** `E:/Policiestotest/answer-key.json`
  has 36 policies and none is life or term. Before the checklist ships, build a life answer
  key from the real files in `E:/Policiestotest` (Aniket Term, Deep Term, Vinay Life and others).
- **Riders:** no extracted field. `scanTermRiders` exists, but it was tested on two insurers'
  term schedules only, and never on a savings plan. Schedules print riders in many layouts
  (rider premium lines, separate rider UINs with a `B` product code, built-in plan options).
- **Next premium date:** usually not stated. `fillNextPremiumDate` works it out from the
  schedule **once, at upload**, and writes it into `next_premium_date` with
  `next_premium_date_basis = "schedule"`. Rows from before that change have no basis key, so a
  stale computed date cannot always be told apart from a stated one. Separately,
  `getNextPremiumDate` falls back to `expiry_date` (the maturity date) when it is null, so the
  life "Next premium" column can show the maturity date. That fallback is correct for health
  and motor and must stay for them.
- **Payment status, paid-to date, loan outstanding, vested bonus:** a starting schedule never
  states them (the prompt nulls them on purpose). They come from receipts or insurer statements only.
- **Terminal illness, joint life:** usually live in wording sections that apply product-wide.
- **Life vs term:** `plan_type` is free text from Gemini, and there is no auto-detection.
  Filenames lie: the `LIFETM...` kits in the test folder are Care Health policies (UIN `MCIHLIP...`).
- **Surrender value:** worked out only for HDFC Click2Achieve V02 and ABSLI Nishchit Aayush V01,
  or for a policy whose benefit illustration table is readable. Everything else needs an insurer quote.
- **Scanned PDFs:** OCR text, so the "absence" rule above switches off.
- **Premium:** with or without GST, and with or without rider premium, varies by insurer.
  `premium_excluding_taxes` is read only when stated.

## 5. One surrender value

Today there are three calculations:

1. `PolicySummary` uses `lib/policySnapshot.ts`. It assumes every premium was paid on time, and
   uses the document's GSV rule or the illustration.
2. The value card uses `lib/policyValue.ts` (strict: insurer quote, or full evidence), and
   `docResults` for the GSV.
3. The Surrender Value page uses `lib/policyBook.ts` on top of `policyValue`.

They can disagree on the same policy.

Proposed: one pure module, `lib/lifeSurrender.ts`, synced to the bot. It returns
`{ amount | null, basis, asOf, assumption }` with this order of precedence:

1. Insurer quote entered by the advisor (dated).
2. A calculation from confirmed document terms with payment records (`policyValue`, strict).
3. GSV from document terms **assuming all premiums paid on time** (`policySnapshot`).
4. The illustration row for the current policy year (labelled with that year).
5. "Not found". Term: shown as a pure protection plan, unless it is return of premium, which goes through 1 to 4.

The list and At a glance call it. `PolicySummary`'s own figures and `ValueSummary`'s GSV path
are deleted.

**Bot constraint.** `whatsapp-bot/src/core/bookReplies.ts` calls `buildBook` / `bookTotals` from
the synced `policyBook.ts` and sends rupee surrender totals. So:
- `policyBook.ts` keeps its exports until the bot is moved.
- `lifeSurrender.ts` needs `policySnapshot`, `documentRules`, `exactMath` and `policyDocTypes`
  added to the `SHARED` list in `whatsapp-bot/scripts/sync-shared.mjs`.
- `/api/internal/wa/policy-values` must return the doc facts too.
- One bot serves prod, so the bot moves only when main does.

Whether the bot keeps sending rupee totals is part of D5.

**Decision D3 below:** whether basis 3 is allowed at all.

## 6. Scope by area

### 6.1 Life section and list
- New sidebar parent **Life**, route `/agent/life`, with views **Premium due soon**,
  **Maturing soon** and **All**. A type tag (Life / Term) sits on every row, and there is a type chip filter.
- Remove Life and Term from Policies' children. `/agent/policies?type=life|term` and
  `/agent/values` redirect to `/agent/life`.
- Columns: client, insurer, plan, type tag, sum assured, premium and frequency with the next
  due date, maturity date (term: "Cover ends"), surrender value with its basis.
- Stats count life and term policies **separately**: life count, term count, premium due in
  30 days, maturing in 90 days. No rupee totals (bases differ; see D5).
- "Premium due soon" uses a next due date worked out **at view time**, rolled forward past today:
  - basis `stated`: the stated date;
  - otherwise (basis `schedule` or missing): start + frequency + premium paying term.
  - Labelled "as stated" or "by schedule".
  - Reuse one of the three schedulers that already exist (`lib/home.ts` `dueOf`, `policyValue.ts`
    `scheduledDueDates`, `edits.ts` `lifeDueDates`); do not add a fourth. `home.ts` is beta only.
  "Maturing soon" uses `maturity_date` / `cover_end_date`, the same date as the column.
- Policies list for other types: the Score/Recommendation columns and Switch/Healthy tabs stay
  health only, and its stats count the current filter only.

### 6.2 Type: editable and detected
- `PATCH /api/agent/clients/:id/insurance-type`, body `{ to: "life" | "term" }`. Allowed only
  between life and term (same lane, same document). Scoped to the agent, logged with
  `recordAccess`. Keeps `extracted_data` intact, and re-derives `expiry_date` from
  `maturity_date` or `cover_end_date`. No re-read, no credit, no Gemini call.
  Health or motor to life is out of scope (a different lane needs a re-read).
- **Caveat:** the life and term field lists differ (`extractionFields.ts` ~102 vs ~152). The term
  read never asks for `maturity_amount`, payouts, bonus or `fund_value`. So:
  - Life to term keeps all stored data, but the term form hides the life-only fields.
  - Term to life shows those fields as "Not found". A re-read would fill them, and costs a scan.
  - `deriveSharedColumns` runs with the new type's list.
- Detection, deterministic, after the read:
  - **term** if `plan_type` names pure term, or (life read only) `maturity_amount` = 0 with excerpt.
  - **life** if a maturity, income or bonus benefit is read.
  - Otherwise keep the advisor's pick and show "Type not confirmed".
  - A return-of-premium term plan read in the term lane cannot be detected unless `maturity_amount`
    is added to the term field list. That is a Gemini prompt change and needs paid test runs (D10).
  - UIN warning: only when **no** life base UIN (`^\d{3}[NLG]\d{3}V\d{2}$`) appears anywhere in
    the text. Rider UINs use `B`, and a schedule can print several UINs, so the single stored `uin`
    is not enough.
  - See D2 for whether detection overrides the pick or only suggests.

### 6.3 Policy page (life and term)
Order:
1. At a glance card.
2. Included / Not in this policy / Not found checklist.
3. Document details: `ExtractedDataForm`, collapsed.
4. Terms review: `DocumentTerms`, plus the evidence and rules drawers from today's value card, collapsed.

The insurer-quote entry moves to a small "Add insurer figure" action on the surrender row of
At a glance. Share button shown for life and term when `canShare` (section 6.6).

### 6.4 Client page
New "Life and term" card on `CustomerDetail`, frontend only (it already loads `extracted_data`):
- counts by type;
- total sum assured, split life and term;
- total annual premium (`annualised_premium` if stated, else premium times frequency; unknown
  frequency excluded, with "N policies not counted");
- each checklist item with **Included** state, listed with the policies it is on.

No gaps, no "adequate", no comparison to income.

### 6.5 WhatsApp draft
`DraftTarget` gains `lifeFacts: { plan, sumAssured, nextDue, nextDueBasis, included[] }`.
New life and term templates in `lib/draftMessage.ts` (English, Hinglish, Hindi) use only
Included items and dates, never "not found". The file is synced to the bot (`npm run sync` in `whatsapp-bot`).

### 6.6 Cleanup
- **Port `c3a0703`** onto current pr-6. It touches 19 files and conflicts in 8 of them
  (routes.ts, en/hi json, mock-data, analyze, life, term, vehicle), so this is a re-port, not a
  merge. Among the others: `analysisPipeline.ts` (line 792 still routes life to
  `LIFE_INSURANCE_PROMPT`), `prerender.mjs`, `seo-pages.ts`, `report.tsx`,
  `PolicyCheckerLanding.tsx`, `SampleFactsheetReport.tsx`, `sampleFactsheets.ts` and a new
  `auditHealthOnly.test.ts`. It deletes `lifeInsurancePrompt.ts` and `vehicleInsurancePrompt.ts`.
  Backend files are involved, so it needs an EC2 deploy. See D6.
- Delete `lib/data/term-rider-data.ts`. It is not dead: `mockReportLife` (`mock-data.ts` ~292)
  uses it, and the public `/life` page renders that. So it goes in the same change as the port.
- Share: show the Share button on `PolicyDetail` for data-entry types when `canShare`. The server
  already serves data-entry shares through `shared/dataEntryShare.ts`. Today only the list row offers it.
- Expiring: per 6.1.

## 7. Files to change

**Frontend** (`frontend/client/src`)
- `App.tsx`, `pages/agent/lazyRoutes.ts`: route `/agent/life`, redirects.
- `components/agent/AgentLayout.tsx`, `AgentTabBar.tsx`: Life parent; remove Life/Term children and Surrender Value.
- New `pages/agent/LifePolicies.tsx`, plus `components/agent/LifeMobileList.tsx`.
- `pages/agent/PoliciesNew.tsx`: stats scoped to the filter; life/term rows leave this page.
- `pages/agent/PolicyDetail.tsx`: new order for life/term, Share for data-entry.
- New `components/agent/life/AtAGlance.tsx`, `LifeChecklist.tsx`; `components/agent/PolicyValueChart.tsx`
  and `policyValue/PolicySummary.tsx` / `ValueSummary.tsx` removed or reduced.
- `pages/agent/PolicyValues.tsx`: deleted (redirect).
- New `lib/lifeSurrender.ts`; `lib/insuranceTypes.ts` (`getNextPremiumDate`, see below). The
  next due date reuses an existing scheduler, with no new `nextPremium.ts`. `lib/policyBook.ts`
  keeps its exports until the bot moves.
- `pages/agent/CustomerDetail.tsx`: Life and term card.
- `lib/draftMessage.ts`, `components/agent/DraftMessageDialog.tsx`.
- `lib/exportPolicies.ts`: life columns.
- `lib/advisorGuide.ts`, `/docs` and help pages that point at Policies > Life or Surrender Value.
- `lib/playground/seed.ts`, `policyTermsSeed.ts`: findings for demo policies (otherwise the demo shows "Not found" everywhere).
- `i18n/locales/en.json`, `hi.json` (LF line endings).
- `lib/home.ts`: "Health but no term" (line 267) reports a missing term policy as a gap. See D9.
- `lib/business.ts`, `pages/agent/DashboardNew.tsx` (~202, ~212): life/term money and due lists;
  check them against the new due-date rule.
- `lib/playground/mockClient.ts` (~463 fakes `/api/agent/policy-values`): mocks for the new list,
  type PATCH and re-scan routes, or the demo breaks.
- Free plan: today `limitedFree` hides the value card and terms (`PolicyDetail.tsx` ~620, ~629).
  `/agent/life` needs the same rule for the surrender column (D11).
- Consumer lane: `/api/me/analyze` (`routes.ts` ~5722) runs the same `extractStructuredData`, so
  findings also land in `individual_policies`. `PolicyCard`, `PolicyFactsheet` and
  `pages/app/portfolio.tsx` (~415, ~591) either show them or ignore them, explicitly (D12).
- `shared/termRiders.ts`: scoring removed; scanner reused. `backend/server/tests/termRiders.test.ts` updated.
- `getNextPremiumDate` gains a type argument so the maturity fallback is dropped for life and term only: its callers
  `PoliciesNew.tsx` ~554, `PoliciesMobileList.tsx` ~114, `customers.ts` ~291 and
  `CustomerDetail.tsx` ~410 also serve health and motor.

**Shared / backend**
- New `shared/lifeFeatures.ts` + tests (fixtures from the real test PDFs, anonymised).
- `backend/server/services/dataExtraction.ts`: run the scanner in the life/term lane.
- `backend/server/services/extractionFields.ts`: no change (`mergeExtractedData` is a plain spread, so it already keeps the key).
- `backend/server/routes.ts`: type PATCH; checklist re-scan route; list route returning doc facts.
- `backend/server/services/policyValueStore.ts`: list query plus confirmed `policy_rule_facts` per row, in one batched query.
- `shared/dataEntryShare.ts`: whether findings are published (D7).
- `backend/server/whatsapp/routes.ts` + bot shared libs (sync).

## 8. DB and API

- **No migration expected.** Findings live in `extracted_data`. No migration file adds a CHECK on
  `clients.insurance_type`, but the base table predates `migrations/`, so confirm with a read-only
  catalog query before Phase 3 (in section 11).
- The new list API returns only the columns the list shows, plus doc facts. It must not copy
  `loadPolicyValueRows`, which sends the whole `extracted_data` (including `nominee_name`) to the bot.
- New: `PATCH /api/agent/clients/:id/insurance-type`; `POST /api/agent/clients/:id/life-checklist/scan`
  (re-extracts text locally from the stored PDF with the text layer or Tesseract, **no Gemini**,
  then runs the scanner); `GET /api/agent/life-policies` (rows + doc facts). The old
  `/api/agent/policy-values` stays until the bot moves over.
- Backfill: a script that runs the local re-scan on every existing life/term row. One database
  serves prod and beta, so this is a prod write: R2 backup first, founder go required.
  - One row at a time, temp files deleted per row, and a free-disk check before each row.
  - Tesseract on EC2 filled the 6.7 GB disk once (2026-10-07).
  - Writes only `life_feature_findings`, by `jsonb_set`, with the save revision (`_rev`) check.
- EC2: splice routes, never scp the whole `routes.ts`; deploy the bot with the synced libs.

## 9. Phases

Founder changes, 2026-11-23:
- the answer key moves to Phase 0 (measure first, then show);
- Phase 1 ships to prod first;
- **v1 = Phases 0, 1 and 3**.

**Phase 1 first, to prod: cleanup port (frontend + backend, EC2 deploy).**
- Re-port `c3a0703` onto pr-6: fake `/life`, `/term` and `/vehicle` samples, both mock prompts,
  the health-only guard. Delete `term-rider-data.ts` with it.
- Then cut a prod slice onto main. It is not a merge: main and pr-6 differ, so the slice is checked
  against main's own files (memory: consumer partial-merge recipe).
- Backend files involved: splice `routes.ts` and `analysisPipeline.ts` on EC2, never scp the whole file.
- One backend serves prod and beta, so the pipeline guard goes live for both at once. That is
  intended: life never reaches the audit lane on either today.

**Phase 0: answer key + quick fixes (beta).**
1. **Life answer key**, kept outside the repo like the health one (`E:/Policiestotest`): true values
   per field, plus checklist states, for every life and term PDF there.
   - Writing the key costs nothing.
   - Scoring the **current Gemini read** against it needs that read's output for each PDF. It comes
     either from rows already in the database for those files (read-only), or from new reads,
     which spend Gemini money and need your go first.
   - The deterministic scanner is scored free.
2. Next premium for **life and term only**: no fallback to the maturity date; the date rolls
   forward at view time, reusing an existing scheduler. Health and motor unchanged.
3. Policies list on the Life/Term filters: hide Score/Recommendation and Switch/Healthy; scope stats to the filter.
4. Expiring tab: use the date the column shows.
5. Share button on PolicyDetail for data-entry types (shares fields only; findings come with Phase 4).

**Phase 3: Life section (v1).**
- Route, sidebar, list, views, stats (life and term counts, no rupee totals), mobile, export,
  redirects, type PATCH, type suggestion shown on the row (D2), Free-plan locked column (D11).
- Any field whose answer-key score is poor is shown with a "check against the document" note, or
  left out of the list.
- **Surrender column in v1** uses today's engine (`policyBook`, insurer quotes and verified
  calculations), so it shows the same figures as today's Surrender Value page. `/agent/values`
  redirects only once the column carries everything that page shows. Basis 3 (D3) arrives with Phase 2.

**Phase 2: one surrender value (after v1).** `lifeSurrender.ts` with basis 3 labelled "if all
premiums paid on time", the list API with doc facts, bot sync, and the bot dropping surrender
totals (D5). The bot ships to prod, so this goes to prod together with main.

**Phase 4: checklist.** `shared/lifeFeatures.ts` (reusing `scanTermRiders`, scoring deleted) with
tests scored against the answer key, the lane hook, the free re-scan route, the policy page order,
share allowlist (D7), playground seeds. Backfill only after the scanner passes the key (D4).

**Phase 5: client card and WhatsApp drafts.** Depends on Phase 4 findings. Home card copy (D9)
can ship any time; it is a copy change only.

**Phase 6: detection at upload + `maturity_amount` on the term read (D10).** The test budget cap
is set before it starts.

**Roadmap, not in this plan: more surrender readers.** With 2 product readers and the
illustration reader, most real policies will show "Add insurer figure". Basis 3 does not change
that: it also needs a reader for the policy's product. Next step when you want it: count which
plans (by UIN) are most common across advisors' life rows (a read-only query), and build readers
in that order. Each reader is a reviewed module plus one `register()` call
(`policyDocs/ADDING_A_PRODUCT.md`).

Each phase: typecheck, tests, `npm run guard`, frontend `npm run build` (prerender check),
375px check, EN and HI, then beta. Prod only on the founder's go.

## 10. Founder decisions (2026-11-23)

| # | Decision | Effect on the plan |
|---|---|---|
| D1 | One Life section; Life and Term are tags | As planned. Counts still split by tag. |
| D2 | Suggest only; keep two upload chips | Detection shows "Looks like a term plan. Change?" and never sets the type. Revisit after the answer key. |
| D3 | Allow basis 3, labelled "if all premiums paid on time" | Precedence as in section 5. The label is part of the figure everywhere it is shown. |
| D4 | Backfill yes, after the answer key validates the scanner; re-scan free | The re-scan route charges no credit. Backfill is gated on the scanner's score. |
| D5 | No totals on the list. Totals on the client card. Bot stops sending surrender totals. | The client card totals sum assured and premium only; it adds up no surrender values, for the same reason. Bot change in `bookReplies.ts`. |
| D6 | Port all of `c3a0703` | `/term` and `/vehicle` included. |
| D7 | Share: Included + Not in this policy; Not found stays private | `shared/dataEntryShare.ts` allowlists those two states only. |
| D8 | Drop "premiums paid so far" and "total you receive" | Not carried into At a glance. |
| D9 | Home card reworded "Health from you, no term on file" | Copy change in en/hi only; logic unchanged. |
| D10 | Add `maturity_amount` to the term read in Phase 6, small capped test budget | The cap is set before Phase 6 starts. |
| D11 | Free plan: show the list, lock the surrender column | Locked cell explains it is on paid plans. |
| D12 | Advisors only for now | Consumer lane ignores findings: not shown in `PolicyCard`, `PolicyFactsheet` or `portfolio.tsx`. |

### Original questions (kept for the record)

- **D1. One section for life and term?** Your standing rule (2026-10-16) is that life and term are
  separate lines. The plan keeps them separate everywhere inside the section (tag, counts, items
  that apply to one only). Confirm that one sidebar section is still what you want.
- **D2. Detection:** set the type automatically, or only suggest it? Should the upload chips
  become one "Life or term" chip?
- **D3. Surrender basis 3** ("assuming all premiums paid on time"): allowed? Your 2026-10-01
  direction said yes; the 2026-10-01 honesty plan only allowed quotes and verified calculations.
  Without basis 3, almost every real policy shows "Not found".
- **D4. Backfill:** run the free local re-scan on all existing life/term rows (prod write)?
  Charge a credit for a manual re-scan, or keep it free?
- **D5. Rupee totals** (sum assured, premium, surrender) on the Life page: none (plan), or
  sum assured and premium only?
- **D6. Port all of c3a0703?** It also changes `/term` and `/vehicle` public copy and deletes the
  vehicle prompt, not just life.
- **D7. Share link:** publish Included and Not-in-this-policy items to customers? "Not found"
  items stay private?
- **D8. "Premiums paid so far" and "total you receive"** from today's summary table are
  arithmetic on assumed payments. Keep them on At a glance, or drop them?
- **D9. Home "Health but no term"** treats "no term policy with you" as a gap. That is inference
  from missing data, against the display-only principle. Keep it, reword it ("Families with
  health from you and no term on file"), or remove it?
- **D10. Return-of-premium term:** add `maturity_amount` to the term read? It changes the Gemini
  prompt, and testing that costs real money.
- **D11. Free plan on `/agent/life`:** show the list with the surrender column locked, or hide the section?
- **D12. Consumer portfolio:** show the life checklist to consumers too, or advisors only for now?

## 11. Critic pass (2026-11-23)

An independent critic checked this plan against the pr-6 code. Fixed here:
- the existing `termRiders.ts` scanner and its score;
- the `getNextPremiumDate` callers for other types;
- the stale "schedule" basis and the three existing schedulers;
- the bot's dependence on `policyBook` and the sync list;
- the different life and term field lists;
- `term-rider-data.ts` still feeding the public `/life` page;
- the true 19-file size of the port and its backend deploy;
- the missing consumer, playground, Free plan and Home surfaces;
- re-reads dropping findings;
- the rider UIN false warning;
- backfill disk limits;
- the vision exception to the scan rule;
- the nominee leak pattern.

Still open: the catalog query for a CHECK on `clients.insurance_type` (read-only, before Phase 3).
