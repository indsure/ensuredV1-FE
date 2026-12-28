# Report facts, wording sources, insurer metrics (plan, 2026-10-15)

Tier: **T2** (new public claims, a prompt change, insurer data shown to customers).
Target: **beta (pr-6)**. Base every worktree on `origin/pr-6` (1075dab), not the main
checkout, which carries unrelated WIP.

## The four asks, and what the code says today

| # | Ask | State on origin/pr-6 | Cost to ship |
|---|---|---|---|
| 1 | Premium, dates, coverage term in the health PDF | **Dates and term already exist** in every report (`policy_timeline.policy_inception_date / policy_expiry_date / policy_tenure_years`, `shared/policy.ts:56`). The PDF facts block (`PolicyPDFDocument.tsx:590`) prints only "Policy age". **Premium is not extracted at all** by the health audit prompt (`promptTemplate.ts`, PROMPT_VERSION 1.5.0). | Dates/term: frontend only, zero Gemini. Premium: prompt + schema change, new audits only. |
| 2 | Policy wording line in a tooltip, "where we fetched it from" | Not built. A full spec exists from 2026-09-11 (artifact 563fb677), with 4 founder questions still open. The policy text is NOT stored after analysis, so quotes must be captured and verified inside `runAnalysisPipeline`. `Tooltip` is already imported in `PolicyAuditReport.tsx:29`. | Backend pipeline + frontend. New audits only; old reports need a paid re-run to get quotes. |
| 3 | CSR, ICR, grievances by insurer | Nothing exists. No dataset, no table. Warning: `lifeInsurancePrompt.ts:101` already emits a "Claim Settlement Ratio (Simulated)" remark, which is a fabricated-proof risk on its own. | A static, sourced JSON file. No migration needed (beta and prod share one Supabase, so avoiding the DB is a plus). |
| 4 | Use policycheck.online/insurers data on our compare | Their table covers **15 insurers**, FY 2023-24, and says it is "sourced from IRDAI Annual Reports". It also shows two metrics of their own (Claim Payout Ratio, Cashless Compliance Score) that IRDAI does not publish in that form. | See recommendation below. |

### Recommendation on #4
**Do not copy PolicyCheck's table.** It is a direct competitor's compiled work, it is
second-hand (our own past third-party SEO copy had wrong prices, and our catalogue seeds
were wrong 3 times), and it only covers 15 insurers while our catalogue has 29+. Go to the
same primary source they cite (IRDAI Annual Report, IRDAI Handbook of Indian Insurance
Statistics, Bima Bharosa grievance data), record the source URL, page and FY on every
number, and we will cover every insurer we list. Their page is still useful as a
**cross-check**: where our figure and theirs disagree, that row gets a second look.

## Founder decisions, ANSWERED 2026-10-15

| # | Decision |
|---|---|
| 1 | IRDAI primary sources only. PolicyCheck is a cross-check, never a source. |
| 2 | Grievances shown **per 10,000 policies**. Raw count kept in the data file, not shown. CSR + ICR shown with FY. |
| 3 | Insurer numbers appear on the **compare page only**. Not the report screen, not the PDF, not public pages (for now). |
| 4 | Premium: yes, bump the audit prompt. **Claude may run ONE paid Gemini audit** to verify, shared with the wording-quote change (founder chose "Yes, Claude may run it"). |
| 5a | Quotes on the six clause fields only (room rent, co-pay, sub-limits, deductibles, waiting periods, restoration). |
| 5b | **Founder: "if we dont find, how are we quoting it? we have to be sure about it."** So: only a server-verified quote is ever shown. An unverified quote is dropped and the finding shows with no quote. No "could not confirm" note. |
| 5c | Quotes DO appear on the public share link (personal-data gate still mandatory). |
| 5d | No manual sample review; ship on beta on the automated checks. |

## Original decision list (kept for the record)

1. **PolicyCheck data:** confirm we build from IRDAI primary sources, not their table.
2. **Which metrics, and how:** CSR (by number of claims), ICR, grievances. Grievances as a
   raw count punishes big insurers (Star shows 16,603). Show raw, or per 10,000 policies?
   Show the FY on every number?
3. **Where they appear:** compare page, on-screen health report, PDF, public
   `/insurance/<insurer>` pages. Public pages make these SEO-visible public claims.
4. **Premium:** OK to bump the audit prompt so new reports read the premium? Old reports
   will show no premium unless re-run (paid).
5. **Wording quotes:** the 4 open questions from the 2026-09-11 citations spec.
6. **Paid verification:** each prompt change needs one real Gemini run to prove it. Who
   runs it, and is the spend approved? (Standing rule: we never use the Gemini key unasked.)

## Workstreams (one agent each, separate worktrees off origin/pr-6)

File ownership is split so no two agents edit the same file. Integration happens last.

### WS-A1. Dates and term in the PDF and report header (no founder dependency, start now)
- Files: `frontend/client/src/components/PolicyPDFDocument.tsx` (facts block only).
- Add "Policy start", "Renews on / ends", "Policy term" rows from `policy_timeline`.
  Keep the existing rule: a row with no source value is omitted, never printed as a dash.
- Format dates `en-IN` ("12 March 2026"), same as `generatedLabel`.
- Done when: a PDF from a playground/mock report shows the three rows; a report with null
  dates shows none of them; `npm run guard` passes.

### WS-A2. Premium in the health audit (waits on decision 4)
- Files: `backend/server/promptTemplate.ts`, `backend/server/schemas/ForensicAuditReport.schema.json`,
  `shared/policy.ts` (`PolicyTimeline` or a new `premium` block: amount, frequency, incl/excl GST, evidence),
  `backend/server/tests/fixtures/valid_output.json`, then the PDF row (hand to WS-A1's file
  after A1 merges, or do it in the same branch after A1).
- Bump `PROMPT_VERSION`. Do NOT touch `SCORING_VERSION` (premium does not change the score).
- Verify with a mocked model response and the schema validator. One paid run only after
  founder OK.
- EC2 deploy needed (backend), via the usual splice, not a whole-file scp.

### WS-B. Wording source tooltip (waits on decision 5)
- Build the 2026-09-11 spec as written: `source { quote, origin, verified }` on room rent,
  co-pay, sub-limits, deductibles, waiting periods, restoration. Verified server-side with
  `appearsInDocument` and `containsPersonalData`, fail closed (drop the quote, keep the finding).
- Files: `backend/server/services/analysisPipeline.ts`, `promptTemplate.ts` (coordinate the
  PROMPT_VERSION bump with WS-A2: one bump, one paid test run for both),
  `shared/policy.ts` (types), `PolicyAuditReport.tsx` (tooltip UI).
- Tooltip text: the quoted line plus "From: your policy document" or "From: the insurer's
  official wording". Must work on tap (phones), not hover only. Hindi label in `hi.json`.
- Known trap: shadcn `popover`/`muted`/`accent` tokens paint nothing here; style explicitly.
- Tests: pure string verification tests, zero Gemini spend.

### WS-C. Insurer metrics dataset (research agent + independent verifier agent)
- Output: `shared/data/insurerMetrics.json` (static, versioned in git, no DB).
  Per insurer: `slug` (matching `frontend/client/src/data/insurance-pages.ts`), `csr`, `icr`,
  `grievances`, `fy`, and for EACH number `source_url`, `source_doc`, `page`.
- Agent C1 extracts from IRDAI primary PDFs. Agent C2, which has not seen C1's work, re-reads
  the source pages and checks every number. Any row they disagree on stays empty
  (`TODO(claim)`), not guessed. Cross-check against policycheck.online; flag differences.
- Note definitions in the file: CSR for general insurers is health-segment, by count; ICR
  basis; grievance basis.
- Also: remove or replace the "Claim Settlement Ratio (Simulated)" remark in
  `lifeInsurancePrompt.ts:101` (fabricated proof).

### WS-D. Insurer metrics UI (can start on the JSON shape before C finishes)
- New component `frontend/client/src/components/InsurerScorecard.tsx`: CSR, ICR, grievances,
  FY, a "Source: IRDAI Annual Report FY__" line, and plain-English one-liners
  ("Out of 100 claims, 97 were paid"). Empty state when an insurer has no row.
- Insurer name to slug matching: compare returns a free-text `insurer`; reuse the existing
  insurer list in `insurance-pages.ts` for the mapping, and show nothing on no match.
- Mount points, in this order: `pages/agent/Compare.tsx` (side by side), then the health
  report screen, then the PDF, then public insurer pages (only if decision 3 says so).
- Big text, 14px floor, Hindi strings in `hi.json`.

### Data contract between WS-C and WS-D: `shared/data/insurerMetrics.json`
```json
{
  "dataset_version": "2026-10-15",
  "definitions": { "csr": "...", "icr": "...", "grievances_per_10k": "..." },
  "insurers": [
    {
      "slug": "hdfc-ergo",
      "name": "HDFC ERGO General Insurance Co. Ltd.",
      "aliases": ["HDFC ERGO", "HDFC Ergo General"],
      "csr":                { "value": 98.6, "fy": "2023-24", "source_doc": "IRDAI Annual Report 2023-24", "source_url": "https://...", "page": 123 },
      "icr":                { "value": 85.7, "fy": "2023-24", "source_doc": "...", "source_url": "...", "page": 0 },
      "grievances_per_10k": { "value": 0.0,  "fy": "2023-24", "source_doc": "...", "source_url": "...", "page": 0 },
      "grievances_raw":     { "value": 0,    "fy": "2023-24", "source_doc": "...", "source_url": "...", "page": 0 },
      "verified_by_second_reader": true
    }
  ]
}
```
Any metric not confirmed by both readers is `null`. Slugs follow the insurer slugs in
`frontend/client/src/data/insurance-pages.ts`; `aliases` are for matching compare's free-text insurer name.

### Sessions (decided 2026-10-15)
Because WS-A1, A2 and B all touch `PolicyPDFDocument.tsx`, `promptTemplate.ts` and
`shared/policy.ts`, they run as ONE session, in order A1 then A2+B, with a single PROMPT_VERSION bump.
1. **Health report**: A1 + A2 + B.
2. **Insurer data**: WS-C (with an independent verifier subagent).
3. **Compare insurer card**: WS-D, compare page only, built against the contract above.
Each commits to its own branch off origin/pr-6. Nothing is pushed to pr-6 without the founder's go-ahead.

### Order (original)
- Start now in parallel: **WS-A1, WS-C, WS-D**.
- After founder answers: **WS-A2 + WS-B** share one prompt bump and one paid test run.
- Then: integration branch, independent critic agent (T2), `npm run guard`, deploy to beta.

## Claims ledger (each must have a source before it ships)

| Claim shown | Source of truth |
|---|---|
| Policy start / end / term | `policy_timeline` from the uploaded PDF |
| Premium | new `premium` block, with the evidence line from the PDF |
| "This is the line from your policy" | quote verified in `runAnalysisPipeline` against the document text |
| CSR / ICR / grievances | `insurerMetrics.json`, per-number IRDAI URL + page + FY |

## Blast radius
- `LifeInsuranceComparer.tsx:88` SEO copy promises "claim settlement ratios"; check it is
  true after WS-C, or change the copy.
- Docs (`/docs`) and help pages that describe the report contents need a line each.
- Playground mock reports have no premium or quotes; make sure the UI empty states hold.

## Unhappy paths
Null dates, premium missing or unreadable, quote dropped by the verifier, insurer not in
the dataset, insurer name spelled differently, old reports with none of the new fields,
375px screen, tooltip on touch, Hindi on.
