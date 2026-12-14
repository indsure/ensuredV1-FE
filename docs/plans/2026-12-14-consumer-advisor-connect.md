# Consumer to advisor connect (2026-12-14)

Tier: **T2** (personal data shared with a third party, a public privacy claim, a migration).

## 1. Goal

After a signed-in consumer opens a policy report, IndSure asks them once, plainly, whether they
want a free call from a licensed advisor who uses the IndSure portal. Yes creates a consented
request the founder routes to one partner agent (already built). The report also carries a
"Questions to ask your advisor" card when the policy has real gaps. IndSure is the connector,
not the closer: no lead selling, no charge to agents (founder, 2026-12-14).

## What already exists (reused, not rebuilt)

- `POST /api/me/connect-agent` (routes.ts ~5893): consented request into `agent_connect_requests`.
- `ConnectAgentDialog.tsx`: name, phone, topic, message, consent tick.
- Admin app `api/leads/[id]` PATCH: founder assigns an agent, which pushes the lead into that
  agent's `/agent/leads` (`agent_leads`, source "IndSure"). Un-assign/re-assign is safe.
- `/api/me/portfolio` already returns `hasOpenAgentRequest` and the assigned `advisor`.
- Report page `/app/policy/:id` already has a "Talk to an advisor" header button.

Routing stays **manual in the admin app** for v1 (the founder picks the agent). Volume is low
and the assign/push code is built and tested. Automatic routing by city/language with a 24-hour
hand-over is a follow-up once request volume makes manual routing a chore.

## What is new

### Backend
1. Migration `20261214000000_advisor_prompt.sql` (additive only):
   - `individual_profiles.advisor_prompt text NULL CHECK (in 'yes','has_advisor','later')`
   - `individual_profiles.advisor_prompt_at timestamptz NULL`
2. `GET /api/me/advisor-prompt` returns `{ answer, answeredAt, hasOpenRequest, fullName, phone, show }`.
   `show` is computed server-side by a pure function `shouldShowAdvisorPrompt` in
   `shared/advisorPrompt.ts` (unit tested):
   - open request exists: never
   - answer `yes` or `has_advisor`: never
   - answer `later`: again only after 14 days
   - no answer: yes
   If the columns are missing (migration not yet run), `show` is false. Feature stays dark, nothing breaks.
3. `POST /api/me/advisor-prompt { answer }` stores the answer and the time.
4. `POST /api/me/connect-agent` accepts optional `source` (allow-list: `report_prompt`,
   `report_questions`, `report_header`, `portfolio`) and `city`, both existing columns. On
   success it also sets `advisor_prompt = 'yes'`. The message keeps working as before. When the
   request comes from a report, the client prefills the message with the policy name and the
   top gaps, which the user can see and edit before sending.

### Frontend
5. `AdvisorPromptSheet` on `/app/policy/:id`: a bottom sheet, not a blocking modal. It appears
   about 4 seconds after the report renders, only when `show` is true. Copy:
   - with gaps: "This policy has {n} gaps that could cost you at claim time. Want a licensed
     advisor to walk you through fixing them? Free for you, no obligation."
   - without gaps: "Want a licensed advisor to check this cover with you? Free for you, no obligation."
   - Three buttons of equal size: **Yes, call me**, **I already have an advisor**, **Not now**.
     Closing with X counts as Not now.
   - Yes: opens `ConnectAgentDialog` (prefilled name/phone, topic review, message prefilled
     with the gaps, consent unticked). Answer `yes` is stored only on a successful send.
     Cancelling the dialog stores `later`.
   - I already have an advisor: stores `has_advisor`, then the sheet shows "Good. You can download
     this report as a PDF and send it to them." with a small "Want a free second opinion?" link
     and a Close button. No "are you sure?".
6. `AdvisorQuestionsCard` inside `PolicyAuditReport`, only when the new optional prop
   `advisorConnect` is passed (consumer report only). Shown when the report has at least one
   high or medium finding. Up to four questions mapped from `ruleKeyOf` keys (room, copay,
   deductible, ped, specific, sublimit, restoration, maternity, ci, opd), with a generic question
   for anything else. Button: "Talk to a free advisor" (or "Get a free second opinion" when the
   answer was `has_advisor`). Hidden button and a line "Your request is with us" when a request
   is open. Pure mapping lives in `shared/advisorPrompt.ts`, unit tested.
7. `SharedReport` (an advisor's report for their own customer) and the agent portal never get
   `advisorConnect`. That keeps the advisor promise "your customers stay yours".
8. Hindi for every new string (hi.json).
9. Mixpanel events (env-gated, already off unless the token is set): prompt shown, answer, questions card click.

## 2. Claims ledger

| Claim shown to user | Source of truth |
|---|---|
| "{n} gaps" | count of high + medium items from `getRiskItems` on this report |
| "Free for you" | founder 2026-12-14: no charge to the consumer or the agent |
| "licensed advisor" | existing copy in `connect.desc` / `connect.done_*`, already live |
| "no obligation" | existing copy in `connect.done_*`, already live |

Never shown: "unbiased", any response time, any count of advisors.

## 3. Blast radius

- `policy-detail.tsx` comment "signed-in consumers are never lead-captured, that's the promise":
  reworded. It was already only half true (the header button existed); now consumers are asked once.
- `PolicyAuditReport` `hideLeadCTA` comment: still true. The anonymous `LeadCollectionCTA` stays
  off for signed-in consumers; the new card is a different, consented path.
- FAQ "we do not pass your details to an advisor unless you tap 'Talk to an advisor' yourself":
  still true (Yes plus the consent tick).
- "We sell zero leads", "earns no commission": still true.
- Privacy policy: had no paragraph on a consumer asking for an advisor from their account. Add
  one (what is shared, with whom, how to withdraw).

## 4. Unhappy paths

- Migration not run: `show` false, the answer POST fails quietly, the report works.
- Refresh mid-sheet: no answer stored, so the sheet shows again. Acceptable.
- The connect POST fails: the dialog shows its existing error; the answer is not stored as `yes`.
- 375px: the sheet is full width at the bottom, buttons stacked, does not cover the score card for
  more than the bottom third.
- Factsheet (motor/life) policy: the sheet shows the no-gaps copy; no questions card (no findings).
- Report still processing or failed: no sheet.

## 5. Reversibility

Nothing is deleted. Answers can be cleared with one SQL update. A request can be closed in admin.
The feature can be switched off by not passing `advisorConnect` and not mounting the sheet.

## 6. Founder decisions (taken)

- Partner agents from the portal, connector not closer, no money either way (2026-12-14).
- Routing stays manual in admin for v1 (decided from the code, reported to the founder).

## Stage 3: Finalize (after the independent critic, 2026-12-14)

The critic's findings, and what changed:

1. **Nagging.** Answers are now `yes`, `has_advisor`, `no` ("No thanks, don't ask again") and
   `later` (the X). After `later` the sheet comes back once, 14 days on; a second `later` ends it
   (`advisor_prompt_count`). The `has_advisor` confirmation offers no second opinion. The
   questions card keeps one label for everyone.
2. **Duplicate requests and the 500 error.** connect-agent returns the open request when one
   exists instead of inserting another. The `yes` update runs after the insert, in its own
   try/catch, so a missing column can never fail the request.
3. **Health details.** The message is never prefilled with finding text. An unticked box ("Also
   tell the advisor what my report found") appends topic names only, in the user's language
   (for example "room rent limit"). The team notification email no longer carries the message.
   Account deletion now removes an unworked pushed lead (status `new`, no follow-up set).
4. **Withdrawing.** New `POST /api/me/connect-agent/cancel` closes the open request and removes
   the pushed lead if the advisor has not worked it. A "Cancel my request" button appears on the
   portfolio advisor card.
5. **Closing after a send overwrote `yes`.** The sheet tracks `submitted` and stores `later` only
   when the dialog closes without a send.
6. **{n}.** PolicyAuditReport reports its serious rows (high/medium risk items plus non-low red
   flags) through `advisorConnect.onFindings`. The copy is softened to "This report found {n}
   points worth checking with an advisor."
7. **The dialog** gets `source`, `gapTopics` and `onClosedWithoutSend` props.
8. **Migrations:** 046 up/down/check plus the supabase copy. GET catches 42703 and returns `show: false`.
9. **No Mixpanel events** (the privacy policy says no third-party analytics). The
   `agent_connect_requests` export is now on. FAQ a4 is reworded to "unless you ask for one yourself
   and tick the consent box". The admin push now carries `city` to the agent's lead.
   `advisorConnect` is passed only by `/app/policy/:id`.

## Stage 4: Verified (2026-12-14, local dev database, migration 046 applied locally only)

- Unit tests: `advisorPrompt.test.ts` 10/10. Full backend suite 1013 pass; the 2 failures are
  `tesseract.js` missing from the main checkout's install (not this change).
- `npm run guard`: no blocking failures. `npm run build --prefix frontend`: passes, prerender OK.
- In the browser, as a local test consumer on a seeded Star Health report (score 49):
  - the sheet appears after about 4 s: "Your report found 7 points worth checking with an advisor";
  - Yes opens the form prefilled, with the topics box unticked. Sending stores source
    `report_prompt`, city `Ujjain`, topic names only, and answer `yes`. Done does not overwrite it;
  - on reload: no sheet; the questions card shows 4 questions and "Your request is with us";
  - Cancel on the portfolio (after a simulated admin push) closes the request and removes the unworked lead;
  - X stores `later` (count 1); aged 15 days, the sheet returns; "I already have an advisor"
    shows a plain confirmation and is stored;
  - 375 px in Hindi: readable, stacked buttons, and the sheet sits above the Sach button.

Not done: prod migration (SQL to be run by the founder), the admin app's leads list does not show
`source` yet, and routing stays manual.

### Review fixes (same day)

- **Unworked lead.** The test now uses the admin app's own rule: status, follow-up, or edited
  notes (shared `pushedLeadWorked`, plus a test that fails if the admin copy drifts). Cancel
  clears `pushed_lead_id` for a removed lead. Verified on the local DB through the real admin
  PATCH handler: the lead lands in the advisor's list with city `Ujjain`; untouched it counts as
  unworked, and with an edited note it counts as worked.
- **Right after upload.** When an analysis completes, the portfolio now opens the new report, so
  the sheet shows within seconds of the upload. Not exercised in the browser: local runs have
  Gemini off, so no upload completes there. The change is one line in `pollStatus`.
