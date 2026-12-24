# Delete one LIC policy

Date: 2026-12-24. Tier T2 (deletion). Founder: "LIC policies individually cant be deleted."

## 1. Goal

An advisor can delete one LIC policy from My Policies, the LIC page or the policy's own page.
Today only a whole sheet can be removed, or the details the advisor typed (inside Edit).

## 2. What is deleted

`DELETE /api/lic/policies/:policyNo` in `backend/server/licRoutes.ts` (not `routes.ts`), signed-in
advisor only, every statement scoped to `agent_id`, all in one transaction:

1. `lic_due_rows` and `lic_paid_rows` of that policy number, on every sheet the advisor uploaded.
   All sheets, because a policy left on one old sheet still shows ("Not on the (month) list").
2. `lic_policy_bonds` of that number, saved or draft. The client's shared page goes with it
   (`lic_share_links.bond_id` ON DELETE CASCADE, migration 055).
3. `lic_policy_customers` of that number. The customer is not touched.

`lic_uploads.row_count` stays what the PDF held. Upload history adds "N rows deleted by you",
worked out from the rows still there.

Nothing found: 404, same answer as another advisor's policy. Any failure: rollback, "Nothing was
changed". No SQL to run: migrations 043, 045, 047, 052, 054, 055 are already on the database.

A sheet whose last row is deleted is KEPT, empty. Removing it would make the month before the
newest list, and people LIC has already dropped from the list would show as not paid, with a
reminder button.

## 3. Claims ledger

| Shown to the advisor | Source of truth |
|---|---|
| "removed from all your lists" | the lists read only the tables above |
| "a page you shared with the client stops working" | 055 cascade, tested |
| "If LIC lists it again on a later sheet, it will come back" | upload inserts every row of a sheet |
| "This cannot be undone" | no copy is kept: LIC PDFs are never stored |
| "N rows deleted by you" | `row_count` minus the rows still in the table |

## 4. Blast radius

- An empty newest due list must not say "Everyone on this list has paid" (`lic.all_paid`,
  `lic.home_all_paid`). LIC page: say there are no policies left on this list. Home card: hidden.
- My Policies loads LIC once: remove the row from `licRows` and `licSaved` after the server says ok.
- Demo (`licSeed.ts`): delete works there too, for this visit.
- `/docs/lic`: one short section. Comments that say LIC policies have no delete.
- WhatsApp bot and phone app: no change (they read the same routes; no delete added there).

## 5. Unhappy paths

Double press (button off while deleting) · failed request (row stays, message) · website live
before the server has the route (404: message, row stays) · already deleted in another tab (404) ·
375 px · Hindi · only policy on the newest sheet · policy on several sheets · typed only.

## 6. Reversibility

Confirm dialog names the person and the policy number, lists what goes (payments and commission
records too) and says it cannot be undone. Removing the sheet and uploading it again is not offered
as an undo: it needs the PDF, it must be done for every sheet, and doing only the due list would show
a paid policy as unpaid (critic 1, 2). If the same PDF is sent again after a delete, the "already
here" answer explains that the sheet has rows the advisor deleted.

## 7. Founder question (not blocking)

A deleted policy comes back if LIC's next sheet lists it. Keeping it hidden for good needs a new
table (SQL) and a way to un-hide. Built without it.

## 8. Tests

PGlite over HTTP, invented numbers: other advisor 404 and untouched; policy on two due lists and a
commission sheet goes from all; neighbours stay and totals recompute; deleted counts; link and shared
page gone, customer stays; typed only; draft gone; bad number 400; second delete 404; a failure
midway changes nothing; empty newest list stays the newest.

## 9. Critique log

Independent critic, 2026-12-24: no blocker, 4 major, 6 minor.

| # | Finding | Answer |
|---|---|---|
| 1, 2 | Remove-and-upload-again is not a safe undo | **Fixed.** Dialog says "cannot be undone"; 409 text explains deleted rows |
| 3 | 5xx text is replaced in production, so server words never arrive | **Fixed.** Words come from en/hi strings, never `e.message` |
| 4 | Bot says "send me the sheet", then "already saved" | **Accepted.** Both lines are true, the delete was the advisor's choice, and the bot is a separate deploy |
| 5 | A policy already gone stays on My Policies | **Fixed.** `NOT_FOUND` drops the row; any other failure reads the lists again |
| 6 | Dialog leaves out payments; wrong text for typed-only | **Fixed.** Two texts |
| 7 | A lowered row count looks like a misread sheet | **Fixed.** Count kept as read, deleted rows shown beside it |
| 8 | Lock order against "remove a sheet" | **Accepted.** No shared counter is written any more; at worst one of two simultaneous requests fails whole |
| 9 | Test harness could not see a missing transaction | **Fixed.** Deletes outside `connect()` fail the test |
| 10 | Demo answers DELETE with 200 and does nothing | **Fixed** |
