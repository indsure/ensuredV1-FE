# The advisor gets the report with the request (2026-12-30)

Tier: **T2** (health data shared with a third party, a public privacy claim, a migration).
Status: **BUILT on this PC, 2026-12-30. Not committed, nothing pushed, no live SQL run.** D1 to D3 use the defaults. Critic run, findings in section 11.

## 1. Goal

When a signed-in person asks for an advisor, the advisor we choose can open that one policy report
from the lead, so the first call starts from the real policy.

Founder decisions, 2026-12-30:
- The report goes with the request.
- The button on the form is the consent. No tick boxes. This replaces finding 3 of
  `2026-12-14-consumer-advisor-connect.md` ("topic names only, behind an unticked box").
- The popup right after upload sends the report too, and its form says the advisor may get it before the
  person has read it.
- Design as drawn in the mock-up, including the "Don't send my report" link and the privacy page.

## 2. What each person sees

**Person asking (ConnectAgentDialog).** Name, phone, what they need, optional message. Then one box:

> We'll share your name, phone, account email, city and this policy report with a licensed advisor,
> who will call you. If we change your advisor, the new one can see them too. The report can include the
> names, ages and health details of everyone on the policy.
> [Don't send my report]
>
> **[Share and get a call]**

After "Don't send my report": the box says "Your report will not be sent", the link becomes "Send my
report too", and the button says "Get a call". Both old tick boxes go.

| Where they started | What the box offers |
|---|---|
| A health report page | That report |
| A motor, life or other policy page | "a summary of this policy", without the health sentence |
| The popup right after upload | "this policy report, as soon as it is ready. It may reach the advisor before you have read it" |
| Portfolio, one policy | That policy, named |
| Portfolio, several policies | "Which policy is this about?" list, plus "None of these". Nothing picked in advance |
| "New cover" button, or no policies | No report offered. "Get a call" |

**Advisor, lead card.** Solid "From IndSure" badge, "Report shared" badge, the person's message
(two lines at most), and "Asked for a call on 30 Dec, 11:20 am".

**Advisor, lead page.** "What they asked", then "Their policy report": policy, cover, score, renewal
date, up to four topics worth talking about, and **View report**. The report opens at
`/agent/leads/:id/report`, inside the portal.

| State | What the advisor reads |
|---|---|
| Shared | Summary and View report |
| Still being read | "Their report is being prepared. Refresh in a minute." |
| Could not be read | "We could not read the policy they uploaded. Ask them about it on the call." |
| Chose not to share | "{name} chose not to send their report. You can ask about it on the call." |
| Ended (cancelled, closed, expired, policy deleted) | "This report is no longer available." |
| Everything else: older requests, a lead moved away or un-assigned after it was worked, a deleted account, a lead typed in by hand | No report box at all |

In the last row the lead no longer links to a request, so "What they asked" goes too. The lead's own
note, which has the message, stays.

## 3. How it works

**One rule: read it live, copy nothing.** No report field is written to `agent_leads`. A copy would
reach the advisor's data export, and would survive a cancel.

### 3.1 Database: migration 056 (recheck the number on the day)

New table `advisor_report_shares`, one row per choice, so the record of what was agreed is never overwritten:

| Column | Purpose |
|---|---|
| `id`, `created_at` | |
| `request_id` | `agent_connect_requests`, ON DELETE CASCADE |
| `user_id` | `individual_profiles`, ON DELETE CASCADE |
| `policy_id` | `individual_policies`, ON DELETE SET NULL, or a person could not delete a policy |
| `shared` boolean | Their choice: yes or no |
| `wording_id` text | The exact sentence shown: one id per version, variant and language |
| `expires_at` | Decision D1 |
| `ended_at`, `ended_reason` | Set once, never cleared |

- At most one live row per request (partial unique index where `ended_at` is null).
- **A trigger on `agent_connect_requests` ends the live row whenever status becomes `closed`.** This
  covers a cancel and a close in the admin app alike. The admin app can set a closed request back to
  "new" with one click, and that must never bring a cancelled share back.
- Row security on, no browser access at all.
- `REVOKE INSERT, UPDATE, DELETE ON agent_connect_requests FROM anon, authenticated`. Today a signed-in
  person can edit their own request row straight from the browser. No browser code uses that.

Up, check and down files, plus the `supabase/migrations` copy. The SQL is posted in chat to run.

### 3.2 Server

`POST /api/me/connect-agent` also takes `policyId`, `shareReport` and `wordingId`.
- The policy must belong to the person. If not, 404 and nothing is saved.
- Only wording ids listed in `shared/advisorShare.ts`, next to their full text, are accepted. As built, the
  wording id itself carries the choice, so there is no separate `shareReport` field.
- One transaction, holding a lock on the person's profile row, so pressing send twice cannot make two requests.
- **A request is already open:** today the server returns the old one and changes nothing, so the form
  would claim a report was shared when it was not. New rule: if the form showed a report choice, that
  choice replaces the earlier one (old row ended, new row added) on every open request. If it showed
  none ("New cover", or an old browser tab), the existing share is left alone. Topic and message are
  never changed (see 3.4).
- The reply carries `reportShared`, and the "done" screen uses that, not what the browser hoped for.
- If the table is missing, the request is saved without a report and `reportShared` is false.

`GET /api/agent/lead-requests`: for this advisor's leads, `lead_id`, message, asked-at time, report
state. No report content.

`GET /api/agent/leads/:id/shared-report`: the report. Every check runs in one query, every time:
1. the lead belongs to this advisor;
2. the request's `pushed_lead_id` is this lead and `assigned_agent_id` is this advisor;
3. the request is not closed, and it has a live row with `shared` true that has not expired;
4. the policy belongs to the person who made the request.

Anything else is a plain 404. A team owner fails check 1.
- Named columns only. Never `pdf_url`, `filename` or the raw row.
- Health goes through `shareSafeReport`. Other types go through `shareDetails` and `shareSafeAddOns`,
  which leave out policy, engine, chassis and registration numbers and nominees.
- Logged as `lead_report_read` with the policy id. The lead page needs the report to list its topics, so
  opening the lead counts as reading it. The log is best effort, as everywhere else in the app.
- `Cache-Control: no-store`.

`advisor_report_shares` joins the person's data export and account deletion, before policies.

### 3.3 Website

- `ConnectAgentDialog`: new box, button, policy picker; tick boxes and `gapTopics` removed.
- `policy-detail.tsx` and `portfolio.tsx`: pass the policy. The upload popup passes the new policy's id.
- `LeadsNew.tsx`, `LeadDetail.tsx`: as in section 2. If the extra call fails, leads load as they do now.
- New `LeadReport.tsx`: `PolicyAuditReport` with `hideNav`, `hideLeadCTA`, a new `hideDownload`, and no
  `advisorConnect`; `SharedPolicySummary` for other types; `ScanNotice` when it was read from a scan.
  Without `hideLeadCTA` the advisor would see IndSure's own "get a call" form.
- The report's topic step (`getRiskItems`, plus red flags, plus the `seriousFindings` filter) moves to
  `lib/advisorFindings.ts`, with the translate function passed in. The report and the lead page both use
  it, so they cannot disagree. Topic names only on the lead page, never finding text.
- Session recording is off on `/agent/leads/:id/report` and the lead page, and resumes on leaving.
  Today only the LIC client page is excluded, and only when the site first loads.
- Lead page Source box: show the saved value when it is not in the list. "IndSure" looks empty today.
- Playground: one sample IndSure lead with the sample report. No server call.
- Hindi for every new string in the same commit. 14px minimum, 44px tap targets (the mock-up used
  smaller text in places).

### 3.4 Must not change

The note the admin app writes on a lead (`connectLeadNotes`). "Has the advisor started on this lead?"
is decided by comparing the note exactly. A changed format would make untouched leads look started, and
cancel and account deletion would stop removing them.

The admin app needs no change for this to work. One small addition: closing a request asks first,
"The advisor will no longer be able to open the report."

### 3.5 When access ends

| What happens | Result |
|---|---|
| The person cancels | Report closed at once, even if the advisor keeps the lead |
| The person deletes the policy or account | Report gone |
| You move the lead to another advisor | The first advisor loses the report; the new one gets it. The form says so |
| You mark the request closed | Report closed. Reopening the request does not bring it back |
| The person asks again and chooses no report | Report closed, request stays |
| The advisor saves the lead as a customer | Not copied. Still opens from the lead while the request is open |

Cancel message adds: "They can no longer open your report." It must not say the advisor has no
information: they may have read it, taken notes or a screenshot.

## 4. Privacy page and other wording

**Section 2.8, second paragraph, replaced with:**

> If you ask for an advisor, the form tells you what will be shared, and pressing its button is your
> consent. We then share your name, phone number, account email, city (if your policy shows it), what
> you need help with and any message you write, with one advisor at a time, chosen by us. If we change
> your advisor, the new one can see them too. The report for the policy you asked about is shared as well,
> unless you choose "Don't send my report". If you ask while your policy is still being read, the report
> is shared as soon as it is ready, which may be before you have read it. A health report can include the names and ages of the people insured
> and health conditions the policy mentions. For other policies the advisor sees a summary, without the
> policy number, vehicle numbers or nominee. We do not share your original document or your other
> policies. Requests made with the earlier form, which had a tick box, did not share a report.

**Third paragraph, added after "we take it off their list":**

> Cancelling also stops the advisor opening your report, as does deleting the policy. An advisor who
> has already read it may remember or have noted what it said.

Also on that page: a row in section 3 (purpose, data, basis: consent), a line in section 4 naming the
advisor as someone we share with, a row in section 5 for how long access lasts, and the "last updated" date.

| Other text made false (English and Hindi) | Fix |
|---|---|
| FAQ `a4`: "tick the box that lets us share them" | "press the button that lets us share them. The form shows what is shared" |
| `pf.pd_private` "Private to your account", shown on the report itself | "Shared with your advisor" while a share is live |
| `pf.private_footer`, `pf.first_private` "stay private to you" | "Private unless you choose to share" |
| `connect.consent`, `err_consent`, `share_topics`, `topics_prefix` | Replace or remove |
| Server error "Please tick the consent box" | Reword |
| Comments in `policy-detail.tsx`, `ConnectAgentDialog.tsx`, `routes.ts` about the tick | Reword |
| `2026-12-30-first-upload-guide.md` claim sourced to "consent box" | Point to the button |

## 5. Claims ledger

| Claim shown | Source of truth |
|---|---|
| "licensed advisor" | Founder, 2026-12-30: the advisors are licensed; IndSure does not collect the licence. The system itself holds no proof |
| "one advisor at a time" | One `assigned_agent_id` per request |
| "Report shared" | The access rule in 3.2, checked live |
| "account email" | Already sent today by the admin push; the form and privacy page do not say so |
| "without the policy number, vehicle numbers or nominee" | `shared/dataEntryShare.ts` allow-list |
| "They can no longer open your report" | Check 3 in 3.2, and the trigger in 3.1 |
| "Asked for a call on ..." | `agent_connect_requests.created_at` |

Never claimed: that the advisor cannot save a copy, or how soon they will call.

## 6. Unhappy paths to test

Refresh and Back on the report page; failed send; send pressed twice; an open request already there;
"New cover" while a report is shared; old tab with the old form after the server is updated; server
updated before the SQL; policy still being read, then failing; policy deleted while the advisor has the
report open; cancel, then the advisor refreshes; cancel, then admin sets the request back to "new"; lead
moved after being worked; another advisor's lead id; a made-up id; a team owner; a person sending someone
else's policy id; motor, life and typed-in policies; long message; 375px; Hindi.

Automated: route tests for each access check, the replace rule, the reopen rule, the missing-table
fallback, no `pdf_url`/`filename`/`__` keys in any reply, account deletion with a linked policy, the
report's topics unchanged by the move, and the existing test that the admin note is unchanged. Then
guard, type check, build and CI.

## 7. Undo

End every live row in `advisor_report_shares` and all access stops, with requests and leads untouched.
Removing the feature is a revert; the table can stay. What an advisor has already read cannot be undone.

## 8. Order of work

0. **First-upload guide goes first.** It changes the report page and portfolio and adds the popup that
   opens this form, and is not released (`feat/first-upload-guide-2026-12-30`). Build this on top of it.
1. Migration and server, with tests.
2. The form, picker and popup.
3. Lead card, lead page, report page, playground, session recording.
4. Privacy page, FAQ, Hindi.
5. Browser check at 1280 and 375, with made-up people.

**Gate before beta, not just production:** a lawyer checks the form sentence and section 2.8. The release
steps treat beta as using the live database, so real people's reports could be shared from there.

Release, each with its own yes: SQL, then EC2 (spliced, never overwritten), then beta, then the admin
app on the PC, then production. The privacy page and the form ship in the same website release.

## 9. Decisions for the founder

| # | Question | Default in this plan |
|---|---|---|
| D1 | How long can the advisor open the report if nobody cancels or closes? | 90 days from sharing |
| D2 | Can an advisor on the Free plan open it? | Yes. It uses none of their policy checks |
| D3 | Download button for the advisor? | No. A saved file cannot be taken back |
| D4 | Popup right after upload: send a report the person has not read yet? | **DECIDED by the founder, 2026-12-30: yes, and the form says so.** The lawyer check covers this sentence too |
| D5 | Is every advisor licensed? | **ANSWERED by the founder, 2026-12-30: yes. The licence itself is not collected.** The word stays |

## 10. Not in this plan

An alert to the advisor when a lead is assigned (planned in `2026-12-30-advisor-lead-alert.md`); the original
PDF; automatic choice of advisor; the report in the admin app; copying the report to a customer.

## 11. Critique log (independent critic, 2026-12-30)

| # | Finding | Result |
|---|---|---|
| 1 | "One advisor" false after a move; "licensed" has no source | Fixed in wording; licence confirmed by the founder (D5) |
| 2 | Reopening a cancelled request in admin brought the share back | Fixed: `ended_at` and trigger |
| 3 | "New cover" or an old tab could end a share; double send | Fixed: only an explicit choice changes it; lock |
| 4 | Consent record overwritten and too vague | Fixed: one row per choice, one id per wording |
| 5 | Popup asks before the report exists | Escalated as D4; founder decided to send it and say so |
| 6 | Log would record a lead view as a report open | Accepted with an honest name: the report is sent to the lead page, so it counts as read |
| 7 | `getRiskItems` alone is not the report's topic rule | Fixed: the whole step moves |
| 8 | Advisor would see IndSure's lead form | Fixed: required props listed |
| 9 | "Private to your account" text missed | Fixed: section 4 |
| 10 | Some advisor states could not happen | Fixed: table corrected, no box shown |
| 11 | Session recording on the report page | Fixed: 3.3 |
| 12 | Beta would share real reports before the lawyer check | Fixed: gate moved before beta |

The amended plan has not been through a second critic.
