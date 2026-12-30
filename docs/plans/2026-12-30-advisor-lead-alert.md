# Tell the advisor when they get a lead (2026-12-30)

Status: **BUILT on the founder's PC, 2026-12-30. Not committed, nothing pushed, no live SQL run.** Tier T2 (database change, personal data,
messages nobody asked for from our WhatsApp number). Email **and WhatsApp**: founder, 2026-12-30.
Follows `2026-12-30-advisor-gets-report.md`, but can be released without it. For that it needs its own
branch and worktree from pr-6: this worktree holds the report work, uncommitted, and both change
`LeadsClient.tsx`.

**Section 12 lists what the independent review changed. Where an earlier section disagrees with it,
section 12 is right.**

## 1. Goal

When the founder gives a lead to an advisor in the admin app, the advisor gets an email within a few
minutes, and a WhatsApp message too if they use the IndSure bot. Today nothing tells them: the lead waits until they happen to open Leads.

## 2. What the advisor gets

### 2.1 Email: every advisor

One email, English first and Hindi below it. The advisor's language is kept only in their browser, so
the server cannot know which one to send.

> **Subject:** You have a new lead from IndSure
>
> Hello Ravi,
>
> Someone on IndSure asked to talk to an advisor, and we have given the lead to you.
>
> See their number and what they need help with:
> https://indsure.in/agent/leads
>
> Please call them soon.
>
> Team IndSure
>
> ---
>
> नमस्ते Ravi,
>
> IndSure पर किसी ने सलाहकार से बात करने के लिए कहा है, और हमने यह लीड आपको दी है।
>
> उनका नंबर और उन्हें किस बात में मदद चाहिए, यहाँ देखें:
> https://indsure.in/agent/leads
>
> कृपया उन्हें जल्दी कॉल करें।
>
> टीम IndSure

- **Nothing about the person is in the email:** no name, number, message or report. An email cannot be
  taken back if they cancel. The consent sentence and privacy section 2.8 therefore stay as they are.
- The link opens the list, not the one lead: a lead that was taken back would open an error page.
- A signed-out advisor signs in and lands on Leads (`ProtectedRoute.tsx:72` keeps the page).
- Every plan gets it, Free included, because Free advisors can be given leads too.

### 2.2 WhatsApp: advisors who use the bot

> 🔔 You have a new lead from IndSure. Someone asked to talk to an advisor. Please call them soon.
>
> See their number and what they need: https://indsure.in/agent/leads

> 🔔 IndSure से आपको नई लीड मिली है। किसी ने सलाहकार से बात करने के लिए कहा है। कृपया उन्हें जल्दी कॉल करें।
>
> उनका नंबर और ज़रूरत यहाँ देखें: https://indsure.in/agent/leads

> 🔔 IndSure se aapko nayi lead mili hai. Kisi ne advisor se baat karne ke liye kaha hai. Unhe jaldi call
> kijiye.
>
> Unka number aur zaroorat yahan dekhiye: https://indsure.in/agent/leads

- One language only: the bot knows which one the advisor writes in (English, Hinglish or Hindi).
- Two or more leads waiting make **one** message: "You have 2 new leads from IndSure. Please call them soon."
- **No "reply 1 to see it".** The bot's leads reply prints names and phone numbers into the chat, and those
  would stay there after a cancel. An advisor can still ask the bot for their leads, as today.
- **Who gets it:** the advisors who get the 9 AM message: paid plan, WhatsApp linked, not MORNING OFF.
  Everyone else has the email.
- **When:** Monday to Saturday, 9:30 AM to 8 PM, the bot's existing hours. A lead given out at night or on
  Sunday is emailed at once, and the WhatsApp message follows the next working morning if the advisor has
  not started on the lead by then.

## 3. How it works

The server looks once a minute for leads that were given out and not yet announced, and sends the email.
The admin app does not send anything: it has no mail settings, and it stays on the founder's PC.

### 3.1 Database: migration 057 (recheck the number on the day)

Five new empty-by-default columns (the fifth, `advisor_alert_claimed_at`, is in section 12) on `agent_connect_requests`:

| Column | Holds |
|---|---|
| `advisor_alerted_for` | the exact `assigned_at` that was announced |
| `advisor_alerted_at` | when the email was handed to the mail service |
| `advisor_wa_alerted_for` | the same as the first, for WhatsApp |
| `advisor_wa_alerted_at` | when WhatsApp took the message |

The two channels are marked apart, so one failing never stops or repeats the other.
057 also sets both `..._for` columns to `assigned_at` on rows already assigned, so old leads stay quiet.
It is separate from 056, so neither waits for the other. Comes with a check file, an undo file and the
copy in `supabase/migrations/`.

Why a copy of `assigned_at` and not a yes/no: the admin app writes a new `assigned_at` on every
assignment, so a lead moved to someone else is due again without any change there. Comparing for
"different" also avoids trouble when the founder's PC clock and the server clock disagree.

### 3.2 Email, in the server: one new file, two lines in `index.ts`

New `backend/server/services/leadAlerts.ts`. A lead is due when all of these hold:

- `assigned_at` is set, differs from `advisor_alerted_for`, and is between 2 minutes and 24 hours old
- the request is not closed
- the lead still exists, belongs to the assigned advisor, and they have not started on it (the existing
  `pushedLeadWorked` rule, not a new one)
- the advisor has an email address

Two details that would break it silently:

- "Differs" must be `IS DISTINCT FROM`. A new lead has nothing in `advisor_alerted_for`, and `<>` against
  an empty value never matches, so no email would ever go.
- The `assigned_at` that was read is carried as text (`assigned_at::text`) and written back as is. A
  JavaScript date drops the last digits, so the row would never match and the email would repeat.

The rules:

1. **Two minutes' wait.** A wrong pick that is fixed at once tells nobody.
2. **One at a time.** Each lead gets its own short transaction with `pg_try_advisory_xact_lock`, so two
   server processes cannot both send. The request row itself is not locked while the email goes out, so
   a person pressing "cancel" never waits on the mail service.
3. **Checked again just before sending,** then marked only if `sendMail` says it was handed over.
4. **If it fails,** try again after 10 minutes, for up to 24 hours. Then stop and write one error line
   to the server log. The time of the last try is kept in memory, not in the database: a restart means
   one early retry, which does no harm.
5. **If 057 has not been run,** do nothing and stay quiet. Server and database can go in either order.
6. Logs carry the request id only, never a name, number or email address.
   `sendMail` logs the address when mail is not set up, so the job asks `isMailConfigured()` first and
   skips the run if it is not.
7. The job never throws, and does not start a second run while one is going.

`sendMail` returning true means Amazon accepted the email, not that the advisor saw it. No screen may
say "delivered" or "read".

### 3.3 WhatsApp: two server routes and one bot timer

The bot does the sending, as it does for "someone just opened the report".

**Server**, new file `backend/server/whatsapp/leadAlerts.ts`, joined on by an import and one line beside
`registerWaNudges` in `whatsapp/routes.ts`:

- `GET /api/internal/wa/lead-alerts`: advisors with a lead waiting. The same "due" test as the email, kept
  in one shared piece of SQL, except: it reads the WhatsApp columns, needs no email address, uses
  `ELIGIBLE_SQL` from `nudges.ts`, and looks back **72 hours**, so a lead given on Saturday night still goes
  out on Monday. Returns the advisor, their WhatsApp number, and for each lead the request id and
  `assigned_at` as text. No name or phone of the person.
- `POST /api/internal/wa/lead-alerts/sent`: marks those leads. It changes a row only if `assigned_at` is
  still the one that was announced and the advisor is still the same.

Both sit behind the bot's existing key.

**Bot**, a new `leadTick`, every 2 minutes in the hours above:

1. Never while the 9 AM messages or a report note are going out, and never two at once. `nudgeTick` gets a
   one-line guard so a report note does not start during a lead message either.
2. Asks for the list, sends one message per advisor, 20 to 40 seconds apart. After each pause it asks
   again and skips anyone no longer listed, so a lead cancelled in between is not announced.
3. Sent under the bot's per-advisor lock, with plain `say()`, not `offer()`: it leaves an open question and the 9 AM numbers alone.
4. If WhatsApp refuses the message, stop. The lead is still unmarked, so the next run tries again.
5. After sending, mark it. If marking fails, the bot remembers what it sent and tries only the marking
   again, so nobody gets it twice. A bot restart at that exact moment could repeat one message.
6. At most one lead message per advisor every 30 minutes. Leads given out in between go together. The list
   route decides this from `wa_message` (outgoing, intent `lead_alert`), as the 2-hour report limit does;
   the bot's own memory is the second guard.
7. It does not count towards the "one report note in 2 hours" limit, and it goes even to advisors who have
   not written to the bot for 14 days: a person is waiting, unlike a report note.
8. `WA_LEAD_ALERTS=off` stops it without stopping the 9 AM message.

**MORNING OFF stops this too.** Its reply says today "no more morning briefs or report alerts", so both
replies change in all three languages: OFF adds that new leads still come by email, ON adds lead alerts.

New wording goes in the bot's `i18n.ts`. The website's bot demo needs an empty stand-in for the two new
calls, or the website type check fails.

### 3.4 Admin app: one line for each channel

Under "In Ravi's leads". Without it, a failed email is invisible to the founder.

| Shown | When |
|---|---|
| "Emailed 30 Dec, 1:15 PM" | `advisor_alerted_for` equals `assigned_at`, and `advisor_alerted_at` is set |
| "Email not sent yet" | not announced, still open, given out less than 24 hours ago |
| "No email sent" | not announced, and closed or older than 24 hours |
| nothing | given out before this release (`advisor_alerted_at` is empty but the row is marked) |

A second line for WhatsApp: **"WhatsApp sent 31 Dec, 9:32 AM"**, by the same first check on its own
columns, or **"No WhatsApp message"**. It does not guess why: Free plan, not linked, switched off and
"waiting for morning" all look the same from there.

The first check matters: after a move, `advisor_alerted_at` still holds the first advisor's time.
Goes in after 057, because the page would come up empty if it asked for a column that is not there.

### 3.5 Must not change

`connectLeadNotes` and the admin app's copy of it; topic and message on an open request; how leads are
assigned, moved or taken back; the 9 AM message and the report notes, apart from the MORNING ON and OFF
replies and the one-line guard in `nudgeTick`.

## 4. Other wording to update

- Privacy page 4.3 lists the emails sent through Amazon ("account and renewal-reminder emails"): add
  "new-lead emails to advisors".
- `whatsapp-bot/README.md` and `UNPLUG.md`: the new switch and what MORNING OFF covers. Any help page that describes
  MORNING OFF.
- Advisor help and `/docs` page on leads: one sentence that an email comes when IndSure gives you a lead,
  and a WhatsApp message if you use the bot.
  Hindi in the same commit where the page has Hindi.
- Section 10 of the report plan points here.

## 5. Claims ledger

| Claim | Source of truth | Checked |
|---|---|---|
| "Someone on IndSure asked to talk to an advisor" | an `agent_connect_requests` row, not closed | rechecked before each send |
| "we have given the lead to you" | `agent_leads.agent_id` equals the assigned advisor | rechecked before each send |
| "Emailed 30 Dec, 1:15 PM" | `advisor_alerted_at`, only while `advisor_alerted_for` equals `assigned_at` | set only after a successful hand-over |

| "You have 2 new leads" | the number of leads listed for that advisor | asked again just before each send |
| "WhatsApp sent 31 Dec, 9:32 AM" | `advisor_wa_alerted_at`, only while its `_for` equals `assigned_at` | set only after WhatsApp took it |

| "New leads still come by email" (MORNING OFF reply) | section 3.2: the email ignores MORNING OFF | true from step 3, before the bot says it in step 5 |

The messages promise the person nothing about when the advisor will call.

## 6. Tests

### Email

In-memory database and a fake mailer. No real email is sent.

| Case | Expected |
|---|---|
| Lead given out, 2 minutes pass | one email, to that advisor |
| Job runs again | nothing |
| Moved to another advisor after the first email | the new advisor gets one, the first gets nothing more |
| Taken back, or moved, inside 2 minutes | the wrong advisor gets nothing |
| Taken back, then given to the same advisor again | one new email |
| Person cancels, or request closed, before sending | nothing |
| Advisor already started on the lead | nothing |
| Mail service down, then back | marked only after it works; tries are 10 minutes apart |
| Given out over 24 hours ago, or before 057 | nothing |
| Two runs at the same moment, one server | one email |
| The email repeats when `assigned_at` has six decimal places | no, one email only |
| Moved after the first email, before the second | the admin line does not show the first advisor's time |
| 057 not run | no email, no error, server starts |
| The email text | has no name, number, message or email of the person |

The in-memory database has a single connection, so it **cannot prove** the lock between two servers.
That needs the local Docker database with two connections. If that cannot run on this PC, the release
note says the lock was not tested; the check for how many server processes run is then done on EC2.

### WhatsApp

No real message is sent. Who is listed, the 30-minute and 72-hour limits, moved and cancelled leads, and
"mark only if unchanged" are decided by the server's SQL, so they are tested there on the in-memory
database, like `whatsappNudges.test.ts`. Hours, pauses, failed sends, repeated marking, open questions and
the three languages are tested with the bot's stand-ins.

| Case | Expected |
|---|---|
| Paid, linked advisor gets a lead at 2 PM | one message |
| Free plan, not linked, or MORNING OFF | no WhatsApp; the email still goes |
| Given out at 10 PM, or on Sunday | nothing until 9:30 the next working morning |
| Given out Saturday 9 PM | goes out on Monday |
| Advisor starts on it before morning, or person cancels | nothing |
| Two leads together | one message saying 2 |
| Another lead 10 minutes later | waits until 30 minutes have passed |
| Moved to another advisor | the new one gets it, the first gets nothing more |
| WhatsApp down | nothing marked, sent once it is back |
| Sent, but marking fails | marking tried again, message not repeated |
| Advisor is in the middle of a question, or has the 9 AM numbers open | their next reply still works |
| Email down, WhatsApp fine, and the other way round | each goes on its own |
| Server released but bot not, or 057 not run | the bot and server carry on as before |
| The text in all three languages | has no name or number of the person |

The website type check already fails on the bot demo today (missing members, not from this work), so it
will not catch a missing stand-in there: check that by reading, and count the errors before and after.
This worktree has no `whatsapp-bot/node_modules`; the build worktree needs one for the bot tests.

Then by hand on this PC: both languages in the email, and the link when signed out.

## 7. Undo

- **WhatsApp:** `WA_LEAD_ALERTS=off` and restart the bot.
- **Email:** remove `LEAD_ALERT_EMAILS` from the server's settings and restart it.
- If either stays off, change the MORNING ON / OFF replies, which mention both.
- The columns can stay. `057_..._down.sql` drops them.

## 8. Order of work

1. Independent review, build and test on this PC. **Done 2026-12-30.**
2. **SQL 057** on the live database, posted in chat first, then the check file (3 rows, all ok).
3. **Server** (EC2), email still off. New: `services/leadAlerts.ts`, `whatsapp/leadAlerts.ts`. Splice, never
   overwrite: `index.ts` (2 lines), `whatsapp/routes.ts` (2 lines), `lib/mailer.ts` (time limits and the
   two log lines).
4. **Switch email on:** `LEAD_ALERT_EMAILS=on` in the server's settings, restart. **Real emails start here.**
   Give one test lead to an advisor account the founder owns, and see it arrive.
5. **Bot** (EC2), with its own deploy script. **Real WhatsApp messages start here**, also for leads given out
   in the 72 hours before and still untouched. Same test, in daytime hours.
6. **Admin app** on the founder's PC, and the wording changes on beta, then production.

Each of steps 2 to 6 needs its own yes. Beta and production share one server, one bot and one database.
The messages carry nothing about the person, so this does not wait for the lawyer.

## 9. Decisions for the founder

| # | Question | Default if no answer |
|---|---|---|
| A1 | WhatsApp as well as email? | **DECIDED by the founder, 2026-12-30: yes** |
| A2 | Put the person's first name in the messages? | No. It cannot be taken back after a cancel |
| A3 | Send at night too? | Email yes, at once. WhatsApp no, it waits for 9:30 AM |
| A4 | Does MORNING OFF stop lead messages on WhatsApp? | Yes. They asked for quiet, and the email still comes |
| A5 | WhatsApp for Free-plan advisors? | No. The bot's unasked messages are part of the paid plan today |
| A6 | WhatsApp advisors who have not written to the bot for 14 days? | Yes, a person is waiting. It adds a little to the risk in section 10; report notes skip these advisors |

## 10. Risk, and what is left out

**The number can be blocked.** The bot runs on an ordinary WhatsApp number, and unasked messages are what
gets such numbers reported. What keeps this small: only linked advisors, one message per 30 minutes at
most, daytime only, and only when the founder hands out a lead. If the number is ever blocked, the email
still works.

Left out: an on/off switch in the portal, a reminder if the advisor does not call, a count on the Leads
menu, a "New from IndSure" line in the 9 AM message, and phone notifications.

## 11. Critique log

| # | Finding | Result |
|---|---|---|
| 1 | The first run would announce every old lead | **Fixed.** 057 marks them, and the 24-hour limit is a second guard |
| 2 | A wrong pick would email the wrong advisor | **Fixed.** Two-minute wait, then a recheck |
| 3 | Marking with the server's time could miss a move made during sending | **Fixed.** The announced `assigned_at` is stored instead |
| 4 | Locking the request row while mailing could hang a person's "cancel" | **Fixed.** Separate lock |
| 5 | A crash after sending but before marking sends a second email | **Accepted.** Rare, and better than no email |
| 6 | An email address that no longer works looks like a success | **Accepted.** The admin line says "Emailed", never "delivered" |
| 7 | The admin line could show the first advisor's email time after a move | **Fixed.** Section 3.3 |
| 8 | "Every 10 minutes" had nowhere to be remembered | **Fixed.** In memory, and says so |
| 9 | Two SQL details would stop or repeat the email | **Fixed.** Section 3.2, with a test |
| 10 | The two-server test proves nothing in memory | **Fixed.** Section 6 says what is and is not proved |

| 11 | "Reply 1 for your leads" would put names and numbers in the chat | **Fixed.** Link only |
| 12 | A numbered message could take over the 9 AM message's numbers | **Fixed.** Plain message, no numbers |
| 13 | A 24-hour limit would drop Saturday-night leads on WhatsApp | **Fixed.** 72 hours for WhatsApp |
| 14 | Bot stand-ins cannot prove rules that live in server SQL | **Fixed.** Section 6 says which test covers what |
| 15 | The 30-minute limit had nowhere to live | **Fixed.** Read from `wa_message` |
| 16 | A report note could start during a lead message | **Fixed.** Guard in `nudgeTick` |

Findings 7 to 10 and 14 to 16 came from a second reviewer, 2026-12-30.

## 12. Changed after the independent review (2026-12-30), as built

| # | Finding | Result |
|---|---|---|
| I1 | A signed-in person could edit their own request from the browser and make us email an advisor again and again | **Fixed.** 057 takes away browser writes on the table, as 056 does. Safe to run in either order |
| I2 | A transaction held during a slow send could take the server down | **Fixed.** No transaction and no advisory lock. One short UPDATE claims the lead (`advisor_alert_claimed_at`), then the email goes, then a second UPDATE marks it. A claim lapses after 10 minutes, which is also the retry. The mailer gets time limits |
| I3 | Marking that fails would repeat the email | **Fixed.** The server remembers what it sent and retries only the marking |
| I4 | The waits depended on the clock of the founder's PC | **Fixed.** A trigger in 057 sets `assigned_at` from the database clock |
| I5 | "Not started" is a JavaScript rule and cannot sit in shared SQL | **Fixed.** SQL finds candidates, then one function filters them with `pushedLeadWorked`, for both channels |
| I6 | Hindi advisors could get English | **Fixed.** `langOf` before sending, every line in three languages, tested |
| I7 | A failed email could log the advisor's address | **Fixed.** `sendMail` logs codes only, and no address |
| I8 | A lead message could land among the 9 AM messages | **Fixed.** Checked again after every pause |
| I9 | "Email not sent yet" could stay up all day | **Fixed.** After 15 minutes it says "No email sent" |
| I10 | The link shows nothing if the person has cancelled | **Fixed.** Both messages say why a lead may be missing |
| I11 | Nobody would notice 057 missing; the bot would log an error every 2 minutes | **Fixed.** One log line per start; the bot logs a missing route once |
| I12 | No off switch for email | **Fixed, and stricter:** nothing is sent unless `LEAD_ALERT_EMAILS=on`. A developer's PC with real settings therefore cannot email advisors. If either channel is left off, change the MORNING ON / OFF replies |
| I13 | Some tests proved nothing | **Fixed.** The admin wording is a plain function with its own test; cancel happens between two sends; a mailer that never answers, and marking that fails, are tested |
| I14 | A slow WhatsApp send might be repeated | **Fixed.** After a failed send that advisor is left alone for 30 minutes |
| I15 | "Hello ," when no name is saved | **Fixed.** "Hello," |
| I16 | A lead moved from A to B and back alerts A twice | **Accepted.** It is news again |

The admin page reads all columns, so it works before and after 057.
