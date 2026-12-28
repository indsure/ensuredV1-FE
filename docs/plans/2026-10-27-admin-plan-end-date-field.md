# Admin app: set an advisor's plan end date (2026-10-27)

Tier: T2 (plan access + money + shared prod/beta Supabase).
Status 2026-11-02: BUILT, uncommitted. tsc ok, guard PASS. Agency hidden (founder). UI not seen
by Claude (admin login), first real save is the founder's. Correction: admin pages AND /api routes
are behind the admin login (middleware redirects to /login), so the "no auth" note below was wrong.
Admin app runs only on the founder's laptop (`npm run dev`, launch.json "admin"), so no deploy.
No migration: `agents.plan_expires_at` exists since 028.

## Goal
In admin-app Agents > Edit, the founder can set, change or clear an advisor's plan end date,
and see every advisor's end date in the Agents table. No more SQL for this.

## Files (all three are clean in git, no founder WIP in them)
- `admin-app/src/app/agents/page.tsx`: also select `plan_expires_at`.
- `admin-app/src/app/agents/AgentsClient.tsx`: table line + modal field.
- `admin-app/src/app/api/agents/[id]/route.ts`: accept and validate `plan_expires_at`.

## Behaviour
1. **Table:** under the plan badge, "Until 26 Nov 2026" or "No end date" (paid plans only).
2. **Modal:** "Plan ends on" date picker, shown when Plan = Agent, with a "No end date" option.
   Prefilled with the current date (shown in India time).
3. **Saved as end of that day, India time** (`YYYY-MM-DDT23:59:59+05:30`), same as the SQL we ran.
4. **Help text under the field, plain:** "3 days after this date they move to Free. Plans set here
   get no reminder email: message them on WhatsApp." If cycle = Annual and a date is set, add:
   "Annual with an end date adds 12 policy checks every month until this date."
5. **Past dates are refused** in both the form and the API (a date more than 3 days back would drop
   the advisor to Free within the hour, as housekeeping runs hourly).
6. **Plan set to Free clears the date** (a dated Free account means nothing and only confuses the table).
7. **Only changed fields are sent on Save.** Today Save always sends checks, data-entry, plan and
   cycle, so an advisor who buys a top-up or a month while the modal is open gets it overwritten
   by the old numbers. Sending only what the founder changed fixes that for the new date field
   and the existing fields.

## Small fix in the same select
The Plan dropdown says "Agent (₹999 / ₹9,999)". Live prices are ₹1,499 / ₹14,990 (payments.ts SKUS).
Change the label to just "Agent" so it cannot go stale again.

## Verify
- `npx tsc --noEmit` in admin-app.
- Open the admin app in the preview and check the table and the modal render (read-only:
  the admin app talks to the shared PROD database, so I do not click Save).
- API validation checked by reading the code, plus a call with a bad date to confirm the 400
  without a valid id (writes nothing).
- First real save is done by the founder (suggest: re-save Mandeep's 26 Nov date, unchanged,
  and check /agent/plan still shows it).
- `npm run guard` from IndSure, reported as is.

## Critique (inline)
- Stale overwrite: covered by item 7.
- Silent downgrade: help text says it; no automatic reminder is built (founder choice 2026-10-27).
- Agency accounts: housekeeping only drops `agent`, so a date on Agency would show but never
  end. Field hidden for Agency unless the founder wants otherwise (Decision 1).
- Timezone: the date input is a plain day; conversion to IST end of day is done in one place (API).
- Admin route has no auth of its own (relies on the app only running locally). Unchanged, flagged.
- Commit: admin-app is in the main checkout with founder WIP in other files. Commit only these
  three files by path, or leave uncommitted (Decision 2).

## Decisions (founder)
1. Agency accounts: hide the field (recommended) or allow a date that shows but never ends?
2. Commit these three files (by path, to the main checkout's current branch) or leave uncommitted?
