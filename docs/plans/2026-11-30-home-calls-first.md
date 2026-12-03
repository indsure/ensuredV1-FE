# Advisor Home "Calls first" + renewal outcome flow (2026-11-30)

Tier **T2**: new database tables, free-text notes about customers (personal data), writes from
the browser, money figures, goes to beta. Founder picked mockup **A** on 2026-11-30 and said
"Nothing, write the plan". Mockups: https://claude.ai/artifact/MYUtUmEW62ty8XM9w8n68E, source in
`E:\Indsurefi\_mockups\home-declutter-2026-11-30\`.

Status: DRAFT, before critique. Nothing built.

## Goal
1. An advisor opens Home and sees, in this order, what needs them, who to call, and three
   numbers. Everything else is one tap away, not on screen.
2. After a call, the advisor records what happened in one or two taps, and the app brings that
   person back on the right day with what they said.

## Scope

### Part 1: Home layout (mock A)
Rewrites the layout of `frontend/client/src/pages/agent/DashboardNew.tsx`. Data loading and the
due-date rules in `lib/home.ts` stay as they are.

| Block | Today | After |
|---|---|---|
| Header | Greeting, date, Refresh button, Check a policy | Same; Refresh becomes a 44px icon button with an aria-label |
| Free plan banner | Box | Unchanged component (`FreePlanBanner`), kept as is |
| Low checks banner | Red/amber box | One item in a new "Needs you" strip |
| Failed checks | Inside Recent checks, paid layout only at the bottom | Strip item: newest failed check with Retry, "+N more" links to My Queue (paid) or lists them (Free) |
| LIC premium due | `LicDueCard` | Strip item from the same `fetchLicOverview()`; hidden when there is no due list, as today |
| Upload reminders | none | Strip item: "Upload Rekha Iyer's new policy" (Part 2) |
| 5 tiles | Premium, policies, families, due 30, cover | 3 tiles: Due in next 30 days, Yearly premium, Families. Policies in force and cover move into My book |
| Type filter | Pills | Same pills, above the list |
| Two tables, 8 columns | This week + This month | One "Who to call" list, 4 columns: When, Person (name, type chip, insurer, "Weak cover" tag when score < 70), Premium, Actions (Call, WhatsApp, Outcome). Score column and insurer column go |
| 4 opportunity cards | Tall cards | One "Also worth a call" card, 4 rows, same counts and links |
| Chart, book mix, families, recent checks | Always open | Inside one "My book" section, closed by default. Open/closed remembered per browser (localStorage, wrapped in try/catch) |
| Footnote | Paragraph | "How we count these numbers" link that opens the same text |

Phone: same order, rows are cards (as today under `xl`).

### Part 2: Outcome flow
- **Spoken** asks "When should you call back?" (Tomorrow, In 3 days, Next week, Pick a date,
  No call-back needed) and "What did they say?" (4 quick-note chips that fill the note box, plus
  free text, optional, 500 characters max).
- **Renewed** asks "Renewed with" (same insurer / a different insurer) and "New yearly premium"
  (optional), then "Save and upload new policy" (goes to `/agent/uploads`) or "Save, remind me to
  upload in 7 days".
- **Lost** asks one reason (Price too high, Went to another agent, Bought online, Sold the car /
  no longer needed, Could not reach, Other), an optional note, and "Try to win back next year"
  (ticked by default, reminder 30 days before the next due date, computed as due date + 1 year
  minus 30 days).
- Phone: bottom sheet (`components/ui/sheet.tsx`). Desktop: the panel opens under the row.
- One shared `OutcomePanel` component used by Home **and** the Renewals page
  (`components/agent/OwnRenewals.tsx`), which today has its own select. Two pickers would drift.

#### Where people go on Home after an outcome
| State | Shown in |
|---|---|
| No outcome | Late / This week / Later this month, by due date (today's rule) |
| Spoken, call-back today or earlier | **Call back today** group at the top, with the note and "You spoke on 30 Nov" |
| Spoken, call-back later | Folded **Waiting for a call-back: N**, "next on 5 Dec" |
| Spoken, no call-back | Stays in its due-date group, purple "Spoken" tag |
| Renewed | Folded **Done this month**; plus a strip item on the upload-reminder day until a renewed copy is uploaded (today's renewed-copy guard detects it) |
| Lost | Folded **Done this month**; on the win-back date the person shows in Call back today with "Lost last year: Bought online" |

The "Due in next 30 days" tile keeps counting every due row in the window. The sum of the
groups shown plus the two folded sections equals the tile. A test asserts that.

Call-back and win-back rows are read by their own date, not the 30-day due window, so a call-back
set 40 days after the due date still comes back.

### Part 3: Customer page history
`pages/agent/CustomerDetail.tsx` gets a **Renewal history** section under the policies table
(the mock showed a History tab; a section is a smaller change on a page that has no tabs today,
same content). Newest first: date, Spoken / Renewed / Lost / Cleared, the policy, the note,
call-back date, reason, new premium. Last year's events show too.

**Not in this plan:** logging Call or WhatsApp taps ("WhatsApp reminder opened" in the mock).
It would only prove a button was tapped, never that a message was sent, and it adds a write on
every tap. Left out; can be a later item.

## Data (migration 044)
Number check: last on pr-6 is `043_lic_sheets`. Files: `044_renewal_outcomes.sql`,
`044_renewal_outcomes_check.sql`, `044_renewal_outcomes_down.sql`. SQL is posted in chat for
the founder to run, as with 039.

1. `policy_renewals` (current state, one row per policy per due date) gains nullable columns:
   `call_back_on date`, `note text` (check length <= 500), `lost_reason text` (check in the
   six values), `renewed_with text` (check in 'same', 'other'), `new_premium numeric`
   (check >= 0), `upload_remind_on date`, `win_back_on date`. Index on
   `(agent_id, call_back_on)` and `(agent_id, win_back_on)`.
2. New table `policy_renewal_events` (history, append-only): `id, agent_id, client_id,
   due_date, status (spoken|renewed|lost|cleared), note, call_back_on, lost_reason,
   renewed_with, new_premium, created_at`. FKs `ON DELETE CASCADE` to agents and clients,
   same as `policy_renewals`. RLS: agent can SELECT and INSERT own rows only; no UPDATE or
   DELETE policy.
3. Function `record_renewal_outcome(...)` (SECURITY INVOKER, so RLS still applies) that upserts
   `policy_renewals` and inserts the event in one transaction. Clearing to "Not yet" deletes the
   current row and inserts a `cleared` event. The browser calls it with `supabase.rpc`, so the
   two writes can never half-happen.
4. Feature detection: if 044 is not run, Home falls back to today's 3-choice picker (the same
   way it hides the column when 039 is missing).

`lib/renewals.ts` gains `recordOutcome`, `fetchCallBacks(agentId, today)`,
`fetchHistory(agentId, customerId)`. `lib/home.ts` gains a pure `groupForHome(due, statuses,
callBacks, today)` that returns the groups above, unit-tested.

### Account data (blast radius, also fixes an existing gap)
`backend/server/services/accountData.ts` `AGENT_TABLES` does not list `policy_renewals` today,
so "Download my data" leaves out renewal outcomes. Add both `policy_renewal_events` and
`policy_renewals` (exportable, before `clients` in deletion order). Notes are personal data
about customers: they must leave with the export and go with account deletion.

## Claims Ledger
| Shown | Source of truth |
|---|---|
| "Due in next 30 days ₹X, N policies, M late" | `dueList` in `lib/home.ts`, same rows as the list groups (asserted by test) |
| Yearly premium, Families | `summarise()` in `lib/home.ts` (unchanged) |
| "Who to call 25 people" | count of rows across all groups including folded ones |
| "Call back today" | `policy_renewals.call_back_on <= today` and status spoken, or `win_back_on <= today` and status lost |
| "You spoke on 30 Nov" | latest `spoken` event `created_at` |
| Note text | `policy_renewals.note`, typed by the advisor |
| "Waiting for a call-back: 3, next on 5 Dec" | spoken rows with `call_back_on > today`, min date |
| "Done this month: 4 (3 renewed, 1 lost)" | renewed/lost rows with due date in the current window |
| "Upload X's new policy" | status renewed, `upload_remind_on <= today`, renewed-copy guard has not found the new policy |
| New premium | `policy_renewals.new_premium`. Shown on the history only. **Not added to any premium total** until the new policy is uploaded and read |
| Renewal history lines | `policy_renewal_events` |
| Strip: checks left, failed checks, LIC due | `creditsRemaining`, `clients status=error`, `fetchLicOverview()` (unchanged sources) |

## Blast radius
- Renewals page (`OwnRenewals.tsx`) switches to the shared `OutcomePanel`.
- Playground: `lib/playground/seed.ts` has `policy_renewals: []`; add seed rows and events so the
  demo shows a call-back, a renewed and a lost person. The demo store has no RPC, so
  `recordOutcome` needs a playground branch (as `setRenewalStatus` already has).
- Playground tour step `dashboard` and advisor docs (`docs/content.ts`, the dashboard pages)
  describe the old layout; update the copy, re-capture screenshots (already flagged stale on
  2026-11-19).
- i18n: every new string under `ahome` (and a new `renewal` block) in `en.json` and `hi.json`
  in the same commit. Both files are LF; write LF or git shows a 10k-line diff.
- `accountData.ts` export/delete list (above), plus its test.
- Prod (`main`) is not touched by this plan.

## Unhappy paths
- Save fails (network, RLS, 044 missing): panel stays open, typed note kept, toast says what
  failed. Nothing shows as saved until the RPC returns.
- Double tap on Save: button locked while saving (today's `saving` set pattern).
- Two devices change the same renewal: last write wins on current state; both are in history.
- Pick a date in the past: date picker min = today.
- Policy deleted: rows cascade away; history goes with it (same as claims).
- New policy uploaded after Renewed: renewed-copy guard hides the old row; upload reminder stops.
- Free plan: today outcomes are read-only for Free (`assertCrmWritable`). Panel opens read-only
  with the upgrade link, unless the founder decides otherwise (below).
- 375px width, Hindi strings (longer), 3G: sheet must scroll inside itself, Save always visible.
- My book closed state when localStorage throws: defaults to closed.

## Reversibility
Every outcome can be changed or cleared from the same panel. History is append-only: a cleared
or changed outcome stays as a line in history. Notes cannot be edited or deleted after saving
in this plan (see founder decision 2).

## Founder decisions (escalated, not guessed)
1. **Free plan**: may Free advisors record Spoken/Renewed/Lost and call-backs? Today: no.
2. **Notes**: once saved, can an advisor edit or delete a note? Proposed: edit the current note
   yes, history keeps the old text; no delete except deleting the policy or account.
3. **Win-back** ticked by default? Proposed: yes.
4. **New premium**: confirm it stays out of all totals until the new policy is uploaded.
5. **Rollout**: beta (pr-6 + EC2 not needed, browser-only) first; prod later as its own merge.

## Build order (each step reviewable on its own)
1. Migration 044 + check + down; run on the local dev DB (`npm run db:start`) first.
2. `lib/renewals.ts`, `lib/home.ts` grouping + unit tests; `accountData.ts` + test.
3. Home layout (Part 1) with today's picker.
4. `OutcomePanel` (sheet + inline) on Home and Renewals; call-back, waiting and done groups.
5. Customer page history.
6. Playground seed, tour, docs copy, `en.json` + `hi.json`.
7. Verify: `npm run guard` (report output), `npm run build`, unit tests, Playwright at 375 and
   1280 in English and Hindi against the local dev DB, then beta.
