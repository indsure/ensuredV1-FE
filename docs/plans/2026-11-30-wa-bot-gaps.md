# WhatsApp bot: close the gaps (2026-11-30)

Tier T2 (bot serves every advisor; backend on EC2 is also the prod API).
Source list: `E:/Indsurefi/whatsapp-bot-gaps-2026-11-30.md`. Branch `wa-unknown-to-other` in `E:/Indsurefi/_wt-other` (on pr-6 4dfecee).

## 1. Goal

An advisor can do on WhatsApp the advisor-portal jobs the bot cannot do today, except the ones the founder keeps in the portal.

## 2. Scope

### Build

| # | Feature | How | Backend change |
|---|---|---|---|
| A1 | LIC Premium Due / Commission sheet sent as a PDF is saved | Bot spots the sheet header BEFORE policy routing (`Premium Due List For The Agent` / `Agency Commission`), posts it to the portal's own upload route with that kind, replies with the result card numbers | BOT_ROUTES += `POST /api/lic/uploads` |
| A2 | "LIC due" / "LIC pending": totals + who is past grace | Reads the portal's overview route | BOT_ROUTES += `GET /api/lic/overview` |
| A3 | "LIC policy 912345678": details + payments | Portal's policy route | BOT_ROUTES += `GET /api/lic/policies/:policyNo` |
| A4 | "LIC plan 945": plan name + details | Bot-only, synced copy of `shared/licPlans.ts` (drift test, like the other synced files) | none |
| B1 | Change a policy's type ("change type to motor", "this is a term policy") | Confirm YES with the cost, then the portal's re-read route with `insurance_type` (life <-> term uses the portal's no-re-read route), then follow until done | BOT_ROUTES += `POST /api/agent/clients/:id/rerun`, `PATCH /api/agent/clients/:id/insurance-type`, both with a bot-only guard (section 4) |
| B2 | Retry a failed check ("retry", "try again" on a Needs Attention policy) | Same rerun route, same type, only for status `error` | same as B1 |
| C1 | "Birthdays" / "whose birthday this week": customers + floater members, next 30 days | New read route, same rules as the Home tile (`customers.dob`, `clients.holder_details` members via `shared/holderDetails` floaterBirthdays) | new `GET /api/internal/wa/birthdays` |
| C2 | Family shown with a customer ("Sunita's family") | New read route: customers sharing `family_id`, with relation | new `GET /api/internal/wa/customers/:id/family` |
| D1 | A lead's existing policies listed in lead details | New read route on `lead_policies` (scoped to agent) | new `GET /api/internal/wa/leads/:id/policies` |
| E1 | Calculator result also lists the top 3 plans | New route calling the same ranking as `/api/compare/recommend` (planRecommend.ts `rankPlans`, advisor's preferred plans) | new `GET /api/internal/wa/recommend?min_si=&ages=` |
| F1 | Rider search ("critical illness riders", "riders from Care") | Bot-only, synced `rider-data.ts` already in the bot | none |
| G1 | Find by policy number or insurer ("find P/123456/2026", "my Star policies") | Extend the existing lookup route | edit `GET /api/internal/wa/lookup` |
| G2 | "Weakest policies" / "lowest scores" | Existing policies route, sorted by score | edit `GET /api/internal/wa/policies` (sort param) |
| H1 | More how-to answers | Bot-only table, wording taken from the portal's /docs pages | none |

### Not building (decided)

- PDF wording compare (founder 2026-11-30: skip, AI cost). Quote compare is the same feature.
- Payments, whole-book Excel, Hindi policies (founder 2026-11-30: keep out).
- Branded report PDF as a file: drawn in the browser (react-pdf), the bot cannot make it; the report link the bot sends already has the PDF button.
- Scans: keep asking the type (by design, keeps a scanned health policy's score).
- Adding a family link or a lead policy from chat (writes; reads first). Founder can ask later.
- Anything that deletes or overwrites a health report (founder 2026-10-21).

## 3. Claims ledger

| Claim shown | Source of truth |
|---|---|
| LIC totals (due, paid, pending, past grace) | portal upload/overview response (`matchDueList`), never recomputed in the bot |
| "Uses 1 data entry" / "uses 1 policy check" on change type / retry | rerun route meter: data-entry types draw `agent_ocr_credits`, health draws `agent_credits`, refunded on failure (routes.ts rerun `reserveCheck`/`giveBack`) |
| Birthdays | `customers.dob` + `clients.holder_details` members, the Home tile's rules |
| Top 3 plans | planRecommend `rankPlans` (same as /compare) |
| LIC plan names | `shared/licPlans.ts` (founder CSV) |
| Rider facts | `rider-data.ts` (synced) |
| How-to answers | /docs page text |

## 4. Safety (the BOT_ROUTES widening)

`BOT_ROUTES` says: adding widens what a leaked bot key can do. Each addition is listed here.

- LIC routes: advisor-scoped (`requireAgent` + agent_id in every query). Upload is append-only and refuses duplicates (409). DELETE stays OFF the list (WhatsApp never deletes).
- Rerun: a guard in `resolveWaBotAgent` for this route only. Allowed when the row belongs to the agent AND (status = `error`, any type: a retry) OR (status = `done`, body.insurance_type differs from the stored type, AND the stored type is NOT health: a data-entry re-read as another type). Refused: same-type rerun of a done row (re-check = overwrite), any retype of a done health row (would drop its report), missing body type. The bot also checks first, so the guard is the second lock.
- Insurance-type PATCH: only life <-> term (the route's own rule), no re-read.

## 5. Blast radius

- `whatsapp/routes.ts` BOT_ROUTES + guard: affects only bot-key requests.
- New routes in a new plug-in file `whatsapp/more.ts`, registered from routes.ts next to `registerWaEdits`.
- Lookup/policies route edits: the bot is their only caller.
- Bot: new intents must not steal existing phrasings (run the 148-case and holdout evals: no drop allowed).
- PDF routing: LIC sheets currently get "doesn't look like a policy"; after A1 they never reach policy routing.

## 6. Unhappy paths

LIC: wrong kind, totals mismatch (422 message shown as is), duplicate (409: "already saved, here are the totals"), scan (no text), commission before any due list (no totals: say so). Rerun: busy (409), no stored PDF (409 NO_PDF), out of credits (403), read fails (row goes back; say so). Lookup: no match, many matches. Birthdays: none in 30 days, 044 tables missing (route returns empty). Recommend: no plan fits (say so).

## 7. Reversibility

LIC upload: removable in the portal (Policies > LIC), not on WhatsApp. Change type: changeable again (another re-read). Everything else is read-only.

## 8. Deploy order

1. Backend: `whatsapp/routes.ts`, new `whatsapp/more.ts`, (lookup/policies edits live in routes.ts) -> EC2, splice-checked against live, tests + import check on server, restart.
2. Bot -> `deploy-bot-only.sh` with `WA_SRC=/e/Indsurefi/_wt-other`.
Bot features degrade to "not available yet" if the backend route 404s, so order mistakes do not break chat.

## 9. Founder decisions

All answered 2026-11-30 (PDF compare skip; payments/Excel/Hindi out). None open.

## 10. Critique and finalize (2026-11-30, independent critic agent)

Fixed in the build (these win over sections 2 to 8 where they differ):

- **Blocker 1** (retry could overwrite a health report): `rerunAllowed` refuses any failed row that still has `report_data`; a failed row may only be retried as health if it was health.
- **Blocker 2** (re-read as health clears `extracted_data`, the advisor's payment / loan / quote records): health is never a target for a done row, nor for a failed non-health row. Tested in `backend/server/tests/whatsappGaps.test.ts`.
- **Blocker 3** (section 7 was wrong): a data-entry re-read as another type replaces fields the advisor corrected. The YES message says so: "Details you corrected by hand will be read again from the PDF". Section 7 corrected: corrections are NOT restored by changing the type back.
- **Blocker 4** (birthday window): "birthdays" = 7 days, the Home tile's window; "birthdays this month" = 30. India date, not the server's UTC date. Replies show day and month only, never the year or an age (tested).
- Should-fix 6: life <-> term goes through the free PATCH (body `{to}`), never rerun.
- Should-fix 7: the cost line follows the target type (health = 1 policy check, others = 1 data entry), only charged if the reading works.
- Should-fix 8: LIC sheets are spotted by their header; a commission sheet also needs its summary/batch line, so a health wording that mentions "agency commission" stays a policy. A 422 `NOT_LIC_SHEET` / `WRONG_KIND` falls back to policy routing.
- Should-fix 9: the 409 "already saved" reply fetches the overview for totals; portal "Choose ..." wording is never shown in chat.
- Should-fix 10: the calculator picks use the calculator report's Plan Match (not /compare). `planMatchFor` was pulled out of POST /api/agent/plan-match so both call one function.
- Should-fix 11: G2 cut. "Weakest / lowest scores" already exists (bookAsk). Search by insurer is done instead ("my Star policies", "find Star").
- Should-fix 12/13 and nits: no `file_url` in lead policies; family read filters by agent too; translations added for every new fixed line.

Not changed (accepted): a guard refusal still answers 401 to the bot (the bot checks first and only offers what the guard allows, so a 401 there means a race; it tells the advisor to use the portal).

Results: bot 371 tests pass; backend 978 of 981 (the same 3 fail on the base commit: missing tesseract.js locally, and a local DB test). Phrasing evals unchanged from base: 139/148 right, 0 dead ends; holdout 19/25.
