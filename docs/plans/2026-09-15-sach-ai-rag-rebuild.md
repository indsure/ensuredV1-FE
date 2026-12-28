# Sach AI: RAG rebuild (retrieval first, model last)

Date: 2026-09-15
Tier: T2 (new surface, touches auth and personal data, ships to prod)
Status: BUILT, local and uncommitted. Founder decisions taken 2026-09-15 (section 7).
Not yet deployed to EC2 and not yet exercised against a live signed-in session.

---

## 1. What is actually wrong today (verified, not inferred)

### 1.1 The policy context reads a JSON schema that does not exist

`backend/server/index.ts:455-500` builds the grounding block from these paths:

| Path it reads | Exists in stored `analysis_jobs.result`? |
|---|---|
| `coverage_structure.policy_name` | NO. Coverage keys are restoration, super_top_up, confidence, total_effective_coverage, riders, base_sum_insured, no_claim_bonus, top_up |
| `identity.insurer_name` | Only 7 of 53 rows |
| `coverage_structure.coverage_details` | NO |
| `coverage_structure.exclusions` | NO |
| `policy_timeline.waiting_periods` | NO. Waiting periods live under `waiting_period_analysis` |
| `cost_structure.copay_details` | NO. `cost_structure` is not a top-level key at all |
| `cost_structure.room_rent_capping` | NO. Co-pay and room rent live under `claim_risk_analysis` |
| `coverage_structure.base_sum_insured` | YES (the only one) |

Verified by querying the live table: 53 rows carry a `result`, and the top-level
keys are final_verdict, supplementary_coverage, claim_simulations,
confidence_notes, benefit_evaluation, identity, policy_timeline, audit_score,
data_quality, claim_risk_analysis, network_limitations, waiting_period_analysis,
recommendations, coverage_structure, __internal.

Consequence: the grounding block renders as "Unknown Policy / Unknown Insurer /
Not available / Not available / Not available / Not available / No capping
information available", and then instructs the model "Be specific and reference
their actual policy details when answering". The model is told to be specific
about nothing. It hallucinates or waffles, and roughly 40 lines of empty scaffold
are billed on every single message.

### 1.2 The one question the product advertises is the one it cannot answer

`SachAIChat.tsx:44` ships "Does this policy cover robotic surgery?" as the first
suggested question. The answer is stored in every analysis under
`supplementary_coverage.modern_treatments`, a path the context builder never reads:

```json
{ "covered": true,
  "examples": ["Robotic surgery", "Stem cell therapy", "Oral chemotherapy"],
  "conditions": "Capped at 25% of the Sum Insured.",
  "remarks": "Modern treatments are severely restricted to Rs. 1,25,000 (25% of the Rs. 5 Lakhs SI)." }
```

That is a complete, cited, customer-ready answer sitting one JSON path away, and
today it costs a Gemini call to not get it.

### 1.3 It was locked to the agent portal, and 401 outside a live session

`<SachAIChat />` is mounted unconditionally in `App.tsx:334`, but the component
self-gates on `location.startsWith("/agent")` (`SachAIChat.tsx:267`), so the
bubble does not in fact appear on public pages or in the consumer `/app` portal.
The consumer portal, which is where most uploaded policies actually live, never
had the assistant at all.

The endpoint requires an agent Supabase bearer (`index.ts:431-437`, landed in
`e6b6b6b`, 2026-07-06). Verified live: an unauthenticated POST to
`https://api.indsure.in/api/sach-ai` returns `401 {"message":"Authentication required"}`.
A logged-in agent does get a token attached by `apiFetch`, so 401 is an expired
or missing session rather than the everyday path. The everyday failure is 1.1.

### 1.4 The ledger says it is dead, not expensive

`gemini_usage_log WHERE feature='sach_ai'`: **one row, ever**, status ok,
2026-07-27. For comparison the last 21 days show 26 ok policy_audit calls and 12
data_entry calls on the same model, so the ledger itself is healthy.

Two things follow:

- Sach AI does **not** deduct agent OCR / policy-check credits. There is no credit
  call anywhere in the handler. The founder-visible "takes up credits" is Gemini
  spend, not the in-app counter.
- Sach is not a large line item right now because nobody can successfully use it.
  The cost problem is what it would cost at volume, and that part is real (1.5).

### 1.5 Where the tokens go per message

Every message re-sends the system prompt, the full (empty) policy scaffold, and
the entire prior conversation as `history`, with `maxOutputTokens: 8192`. Cost
grows quadratically across a 20-message session. Per `project-session-handoff`,
thinking tokens bill against that same 8192 ceiling, so a long answer can
silently truncate as well as overspend.

Not a bug, but worth recording: `sourceType: "anonymous"` and
`actorId: hashActor(req.ip)` in the usage meta are now wrong, because the route
requires an authenticated agent and `requesterId` is already in hand.

---

## 2. The retrieval corpus already exists

This is why RAG is the right call here, and why it is cheap.

**Source A, the user's own policy.** `analysis_jobs.result`, 53 stored analyses on
a fixed JSON schema of about 15 sections. Ground truth for "my policy" questions,
already extracted, already paid for.

**Source B, the product catalog.** `policy_catalog` in prod: **69 rows, all
active**, columns `uin, insurer, plan_name, product_type, sum_insured_options,
profile (jsonb), source_file, status, confidence, schema_version, is_active`. Each
`profile` is a `WordingProfile` normalized over the **27 axes** defined in
`backend/server/types/wordingProfile.ts`: room_rent, icu, copayment, sub_limits,
deductible, initial_waiting, ped_waiting, specific_disease_waiting, maternity,
cumulative_bonus, restoration, pre_hosp, post_hosp, day_care, domiciliary, ayush,
organ_donor, ambulance, modern_treatments, consumables, global_cover, moratorium,
grace_period, free_look, portability, notable_exclusions, optional_riders.

Care Health is in there. Live rows:

| Plan | modern_treatments.display |
|---|---|
| Care Supreme | Covered (up to SI) |
| Care Advantage | Covered (advance tech methods) |
| Care Classic | Covered (per schedule limit) |
| Super Mediclaim | Covered (up to SI), note "Advance technology methods incl. robotic surgery" |

**Source C, the calculator.** `frontend/client/src/lib/health-engine-logic.ts`,
`calculateHealthCover(inputs)`, 984 lines, pure and deterministic, zero AI. Its
only import is `./data/rider-data`, so it ports to the backend as-is.

**Source D, compare.** `/api/compare/from-catalog` (`routes.ts:3659`) already does
a deterministic, zero-AI comparison of two catalog profiles. The code comment says
it outright: comparing from the catalog "spends nothing".

Three of the four bases the founder asked for are already built and free. The work
is not building RAG. It is **wiring Sach to retrieval that already exists**, and
stopping it from paying a model to guess at data we already hold.

---

## 3. Target architecture

```
question
   |
   v
[1] INTENT + SLOT PARSE          deterministic, 0 tokens
       clause keyword  -> one of the 27 axes / audit sections
       insurer + plan  -> policy_catalog row
       "my policy"     -> the caller's jobId
   |
   v
[2] RETRIEVE                     SQL, 0 tokens
       A. the caller's own analysis JSON (ownership-checked), else
       B. the matching policy_catalog profile, else
       C. the calculator, for "how much cover do I need"
   |
   v
[3] ANSWER                       templated from the retrieved fact
       verdict + the limit/condition + the source label
   |
   v
[4] MODEL                        ONLY if [1] found no clause and [3] has no fact
       ~300 token call, no history replay, no empty scaffold
```

The design point: **the model stops being the answerer and becomes the fallback.**
A clause question is a lookup, not a generation.

### Worked example: "Am I covered for Robotic in my Care Health policy"

1. Parse: clause = `modern_treatments` (synonyms: robotic, robot-assisted, cyber
   knife, stem cell, advanced technology, modern treatment). Scope = my policy.
2. Retrieve: the caller's latest owned analysis, path
   `supplementary_coverage.modern_treatments`.
3. Answer, assembled from fields, no model:

   > **Yes, with a cap.** Your policy covers modern treatments including robotic
   > surgery, stem cell therapy and oral chemotherapy. The catch: it is capped at
   > 25% of your sum insured, which is Rs. 1,25,000 on your Rs. 5 Lakh cover. A
   > robotic procedure costing more than that is out of pocket.
   >
   > Source: your uploaded policy analysis.

   Cost: **0 tokens.** Today the same question costs a full Gemini call and comes
   back with "Unknown Policy / Not available".

4. If the caller has no uploaded policy, fall back to the catalog row for the named
   Care plan, labelled as the published product wording rather than their own
   schedule. See decision D2.

---

## 4. Token budget

| | Today | After |
|---|---|---|
| Clause question, own policy | full call, roughly 2.5k to 3.5k in | **0** |
| Clause question, named catalog plan | full call | **0** |
| "How much cover do I need" | full call | **0** (calculator) |
| "Compare X and Y" | full call | **0** (from-catalog) |
| General education, e.g. "what is a moratorium" | full call + empty scaffold + full history | 300 to 500 in, 600 cap out |
| 20-message session | grows quadratically, 8192 out cap | flat |

Expected result: the large majority of real questions resolve at zero marginal
cost, and the ones that still reach the model carry a fraction of the payload.

---

## 5. Build order

1. **Retrieval module** `backend/server/services/sachRetrieval.ts`
   - `CLAUSE_MAP`: synonyms mapped to `{ auditPath, catalogAxis, label }` for the
     27 axes. Single source of truth, exported for tests.
   - `parseIntent(question)` returning `{ kind, clauseKey?, insurer?, plan? }`.
   - `retrieveFromAudit(jobId, requesterId, clauseKey)`, preserving the existing
     `agent_id` ownership check.
   - `retrieveFromCatalog(insurer, plan, clauseKey)` over `policy_catalog`.
   - `renderClauseAnswer(fact, source)` returning templated text plus a source label.
2. **Rewrite `/api/sach-ai`** to run the pipeline with the model last.
   - Fix `sourceType` and `actorId` to the real authenticated agent.
   - Drop `maxOutputTokens` to about 600, and size any cap by total-minus-prompt,
     never by `candidatesTokenCount` (per `project-session-handoff`).
   - Send only the last 2 turns as history, not the whole session.
3. **Calculator on the backend**: move `health-engine-logic.ts` into `shared/` and
   import it from both sides, so Sach answers cover-need questions with the same
   numbers the calculator page shows. No duplicated logic.
4. **Compare passthrough**: "compare A and B" calls the existing from-catalog
   builder and renders the top differing axes.
5. **Fix the mount** in `App.tsx` per decision D1.
6. **Tests**: `backend/server/tests/sachRetrieval.test.ts`, with the robotic
   question as a named case plus one case per clause family.
7. `npm run guard` before calling it done.

---

## 6. Claims Ledger

Every user-visible sentence Sach emits carries a source:

| Claim | Source |
|---|---|
| "your policy covers X, capped at Y" | `analysis_jobs.result`, that agent's own row |
| "the published Care Supreme wording covers X" | `policy_catalog.profile`, labelled as product wording, with `status` and `confidence` surfaced |
| "you need about Rs. N cover" | `calculateHealthCover()` output |
| "A beats B on room rent" | `buildComparison()` deterministic winner |
| anything else | the model, labelled as general education |

Catalog rows carry `status: "unverified"` and variant caveats in `note` (the Care
row literally says "VERIFY per variant"). Those caveats must render, not be dropped.

---

## 7. Founder decisions (taken 2026-09-15)

**D1. Who gets Sach? -> agents plus logged-in consumers.**
The component now renders on `/agent/*` and `/app/*`, and only when a Supabase
session exists. The endpoint accepts either an `agents` row or an
`individual_profiles` row, and reads only that caller's own policies: agents from
`analysis_jobs` by `agent_id`, consumers from `individual_policies` by `user_id`.
Both tables store the same analysis JSON, so retrieval is identical and only the
ownership predicate differs.

**D2. Catalog fallback when nothing is uploaded? -> yes, with the caveat shown.**
Every catalog-sourced answer renders "this describes the published wording, not
your own policy schedule", plus the row's `status` and any per-variant note. One
addition the build forced: Care Health alone has **14 plans in the catalog**, so
naming only the insurer cannot identify a clause. When the insurer matches
several plans and the question names none of them, Sach lists the plans and asks
which one rather than answering about the wrong product.

**D3. Model fallback? -> dropped entirely.**
`/api/sach-ai` no longer imports `@google/generative-ai`, `sachAI.prompt.ts` or
the usage ledger. There is no model call on any path. General education
questions are answered from the `/learn` clause library, which already ships in
the frontend bundle, so a definition costs no network call either.

Cost per message is now **Rs. 0 on every path**, and the answers cannot
hallucinate because nothing is generated.

### What D3 cost us

The language selector (Hindi, Marathi, Gujarati, Tamil, Telugu, Kannada, Bengali)
worked by asking the model to reply in that language. With no model there is
nothing to translate, so the control was removed rather than left in place
promising something it could not do. Answers are English only today. Given the
40-plus buyer this product is designed for, that is a real loss and worth a
follow-up: the templates are a small fixed set of sentences, so translating them
properly (and the audit's own prose fields separately) is a contained job, not
another model dependency.

## 8. Out of scope

- Vector embeddings. The corpus is 69 structured rows over 27 fixed axes plus a
  fixed audit schema. Keyword-to-axis mapping is more accurate here than
  similarity search, and costs nothing. Revisit if free-text wording PDFs are ever
  retained (`server/data/policy-wordings/` holds only a README today).
- Retaining raw PDF text for verbatim citation. That is the separate
  `project-clause-citations-spec` work and has its own open questions.
- Motor, life, travel. Health first.
