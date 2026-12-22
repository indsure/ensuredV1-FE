# LIC page shows every policy, once (2026-12-22)

Founder: "Yes show all, except absolute duplicates, if duplicates, use the latest one by date. and
show that it already exists, updated to a newer date".

**Problem.** An advisor uploaded six Premium due lists and one Commission sheet. The page reads only
the newest due list, which had one policy, so sixteen others looked lost.

**Goal.** Every policy on any uploaded sheet shows, once, from its newest sheet.

## Rules
1. Newest = the sheet's own month, then upload time. An old month uploaded late never wins.
2. One row per policy number across due lists, commission sheets and saved (typed / Excel) details.
3. `rows` and `totals` of /api/lic/overview stay newest-list only: Home's due card, the WhatsApp bot
   and the live portal read them. Older policies come in a new field, `older`.
4. An older policy has no paid / unpaid status and is in no total. LIC leaves a policy off a list when
   it is paid, not due, or closed, and the sheets do not say which. So: no "past grace", no reminder.
5. The upload answer says what happened to each policy: new, updated (from which month), or kept
   because a newer list is already here.
6. No migration. Worked out at read time, so removing a sheet falls back to the one before.

## Claims shown
| Claim | Source |
|---|---|
| "Last on the November 2026 Premium due list" | newest lic_due_rows / lic_paid_rows row for the number |
| "Updated from X to Y" | the policy's newest sheet month before this one |
| "{n} LIC policies in all" | distinct numbers in rows + older + saved |

## Critique (own pass + reviewer)
- Matching older rows against today would have shown 16 as "needs revival": not done (rule 4).
- The policy page answered 404 for an older policy with no payment: falls back to its newest row.
- A policy both on an older sheet and saved would show twice: merged by number in one helper.
- Home and My Policies count the older ones too, so the pages agree. Yearly premium uses the last
  sheet's instalment; "last premium" and "matures" flags count as nothing more to pay.
- New portal + old server: `older` is missing, page behaves as before. Old portal + new server: ignored.

## Build log (2026-12-22)
Checked: full test suite (1192 run, 0 failed, 1 skipped: real sample sheets not on this PC), 5 new
tests, scripts/dev-db/check-lic-all.mts 23/23 (real routes, made-up PDFs, in-memory Postgres), guard,
portal build, demo click-through in English and Hindi, desktop and 375 px.
Not checked: a signed-in advisor on the live server. Roll-out: server first (licRoutes.ts and the new
services/lic/allPolicies.ts), then pr-6. No SQL.

Live site (main): the same change without the parts main does not have (policies added by hand or Excel).
There, Home, My Policies and the Excel file read the older-sheet policies through licOlderItems in lib/lic.ts.
scripts/dev-db/check-lic-all.mts needs memory-db.mjs, so it stays on pr-6; run against this version it passed 23/23.
