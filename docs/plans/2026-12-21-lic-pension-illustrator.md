# LIC pension and income plans: entry, family report, illustrator (T2)

Tier T2: schema change, personal data (dates of birth, a second person), money figures shown to
customers, a new public link, and it goes to prod.

Status: critiqued 2026-12-21, Phase 1 scope LOCKED (section 14), being built. Phases 2 and 3 not started. Base: `origin/pr-6` 4f30a26 (LIC hand entry + Excel,
live on beta, not on main). Branch `feat/lic-pension-2026-12-21`, worktree `worktrees/_wtlicpen`.

## 1. Goal

An LIC agent can record what a policy pays (pension, yearly income, money back, lump sum), see it on
the customer's family report, and show the customer one page with what was paid in, what has come
back, what is still to come and what the family gets on death.

## 2. What exists today (checked in code 2026-12-21)

- Hand entry saves 13 fields to `lic_policy_bonds` (047 + 052) through `licBondRoutes.ts`. No payout
  fields at all.
- Linking an LIC policy to a customer exists (`lic_policy_customers`, 045) and linked policies show
  on the customer page and family report. Piece B is an addition, not a new build.
- `mode` is the PREMIUM frequency (Y/H/Q/M/S). Payout frequency needs its own field.
- LIC's Premium Due list only carries policies with a premium due, so a single premium pension
  reaches IndSure by hand entry or Excel only.
- Three places would count a pension wrongly today:
  1. `lib/home.ts:341`: a saved single premium (`mode = S`) is added to Home "Total premium". A
     Rs 10 lakh pension purchase would add Rs 10,00,000.
  2. `lib/lic.ts:360` (`mergeLicStats`) and `licSavedItems`: sum assured counts as cover. A purchase
     price typed there would inflate the family's Total Cover.
  3. `lib/lic.ts:382` (`licWithoutCover`): a pension with no sum assured would be reported as "cover
     not known", when a pension has no life cover to know.

## 3. LIC's words, and where each was read

| Screen word | LIC's word | Read in |
|---|---|---|
| Single / limited / regular pay | Single, Limited, Regular Premium | standard LIC usage; Single Premium read in all four documents below |
| Amount put in (pension) | Purchase Price | A |
| Pension | Annuity (Immediate or Deferred) | A, B, C |
| Waiting time before payouts | Deferment Period, ends on the date of vesting | A, B |
| How often it pays | Mode of Annuity Payment | A |
| Person who gets the pension / second person | Annuitant / Secondary Annuitant | A |
| Principal returned on death | Return of Purchase Price | A |
| Yearly income from a life plan | Survival Benefit (Regular / Flexi Income Benefit) | D |
| Lump sum at the end | Maturity Benefit | D |
| Builds up | Guaranteed Additions | A, D |

- A: LIC's Jeevan Shanti sales brochure, UIN 512N328V01 (old plan 850)
- B: LIC press release, New Jeevan Shanti, 21 Oct 2020
- C: LIC press release, Jeevan Akshay VII (857), 24 Aug 2020
- D: LIC press release, Jeevan Utsav Single Premium (883), 6 Jan 2026

Facts from A used in this plan: pension is paid in arrears (first yearly payment 1 year after the
start, or after vesting if deferred; 6, 3 or 1 month for the other modes); tax is charged on top of
the Purchase Price and does not count towards benefits; Option G rises at a simple 3% a year; on
joint life with return of price, the price is paid on the death of the last survivor; the deferred
death benefit is the HIGHER of (price + additions - pension already paid) or 110% of the price.
The current plan 758 is reported by other sites as 105%; its brochure was not read. So death
benefit is always typed by the agent, never worked out by us.

## 4. Phase 1: entry fields, totals, family report (pieces A and B)

### 4.1 The form (`LicBondCheck.tsx`)

After policy number, name and plan number, two new questions with large buttons:

1. **What does this policy pay?** Pension / Yearly income / Money back / Lump sum at the end / Only
   on death (term plan). Saved as `benefit_kind`.
2. **How was it paid for?** Single / Limited / Regular. NOT a new column (finding 13): Single sets
   `mode = S`; Regular sets the paying term equal to the policy term (or the waiting years on a
   pension); Limited asks for the paying term. The answer shown is always worked out from those.

Then only the fields that fit the answer. Not answered = the form exactly as it is today.

| Field | Pension | Income | Money back | Lump sum | Term |
|---|---|---|---|---|---|
| Purchase Price without tax (saved in `premium`) when single | yes | | | | |
| Premium, frequency, paying term | if not single | yes | yes | yes | yes |
| Policy term, sum assured | hidden | yes | yes | yes | yes |
| Waiting years (Deferment Period) | yes | | | | |
| Payout amount, how often, first payout date | yes | yes | yes | | |
| Pays: for life / until a date | yes | yes | yes | | |
| Guaranteed for N years; rises by N% a year | yes | | | | |
| Second person: name, gets 50% or 100% | yes | | | | |
| Option printed on the bond (free text) | yes | yes | | | |
| On death: nothing / this amount / at least this amount | yes | yes | yes | yes | yes |
| Maturity date and amount (exact / at least) | hidden | yes | yes | yes | "Cover ends on" |
| Built up so far: type, amount, as on date | yes | yes | yes | yes | |
| Policy is: running / paid-up / surrendered / claim paid, since when | yes | yes | yes | yes | yes |

- The plan number SUGGESTS the first answer where we know it ("Suggested from the plan number,
  please check"), from a small map in `shared/licPlans.ts`. Saved only when the agent taps it.
- "First payout date" is suggested for pensions only: start + waiting years + one payout gap.
- On a policy already SAVED, the WHOLE form now waits for one **Save changes** button (finding 10).
  Unsaved changes are kept in memory if the agent leaves the page and come back, and a message says
  they are not saved yet; closing the tab asks first. Drafts keep saving as you type.
- Notes under a box, never blocks: first payout not after the start; first pension payment earlier
  than one gap after start or vesting; yearly payout above 25% of the purchase price ("Check the
  amount and how often it is paid"); last payout before the first; closed date in the future. There
  is no "too low" note: the founder's own example (1% a year) would trip it.
- Every new string in `en.json` and `hi.json` in the same change.

### 4.2 Data: migration 054 (053 is taken by the Earnings redesign and has not been run)

New nullable columns on `lic_policy_bonds`. Same table, not a new one: drafts, replace, delete,
account export and account deletion then work with no new code.

| Column | Type and check |
|---|---|
| `benefit_kind` | text in pension, income, money_back, lump_sum, cover_only |
| `annuity_option` | text, 60 |
| `deferment_years` | int 0 to 40 |
| `payout_amount` | numeric(14,2) >= 0 |
| `payout_every_months` | int in 1, 3, 6, 12, 24, 36, 48, 60 |
| `payout_start` | date |
| `payout_until` / `payout_end` | text in life, date / date |
| `guaranteed_years` | int 0 to 40 |
| `yearly_increase_pct` | numeric(4,2) 0 to 20 (simple, not compound) |
| `second_name` / `second_share` | text 120 / int in 50, 100 |
| `death_kind` / `death_amount` | text in none, exact, at_least / numeric(14,2) |
| `maturity_kind` / `maturity_amount` | text in exact, at_least / numeric(14,2) |
| `accrued_kind` / `accrued_amount` / `accrued_as_of` | text in additions, bonus, income_left / numeric / date |
| `policy_state` / `state_date` | text in paid_up, surrendered, claimed (NULL = running) / date |

Cut after critique: `pay_type` (13) and `second_dob` (14).

- 054, 054_check, 054_down, plus the Supabase copy. Adds only, no data changed.
- The live server must survive a missing 054 (finding 7), in `licRoutes.ts` AND `licBondRoutes.ts`.
  One helper probes for the new columns (remembered for a minute, on the pool and never inside a
  transaction) and every query adds them only when they exist. Typing a new field while they are
  missing answers "not switched on yet"; everything saved today keeps working.
- Each new column has its own CHECK only; nothing compares two columns, because drafts save one box
  at a time. The value rules in `bondValues.ts` are at least as strict as the CHECKs.
- `/api/lic/saved-policies` and `/api/lic/policy-index` send only: start date, paying term, benefit kind, payout amount,
  gap, start, until, end, guaranteed years, yearly rise, second name and share, death kind and
  amount, state and its date (finding 8). Not date of birth, nominee, option text or accrued.

### 4.3 One place for the maths: `shared/licBenefits.ts`

Pure code, no database, used by every reader. No screen reads `sumAssured`, `maturity` or
`premium` of a saved policy for a total or a label without going through it (finding 6).

- R1 payouts so far: dates from `payout_start` every N months, each counted from the first date (31
  Jan gives 28 Feb, then 31 Mar), up to today in India, `payout_end`, or the date it closed.
- R2 paid in: single = `premium`, once the start date is reached. Otherwise premium x due dates on
  or before today and STRICTLY before start + paying term, so 15 yearly premiums are 15, not 16.
  Never read from LIC sheets (finding 1). Shown as "Premiums due so far, if all were paid". Paying
  term not known: "not known".
- R3 rising pension: amount x (1 + pct x completed payout years), simple.
- R4 on death: `death_amount`, "at least" when typed so. Joint life says "after both have died"
  (finding 5). A guaranteed period is its own line, "pays the family till <date>", never added to
  the lump sum.
- R5 closed = surrendered, claim paid, or past its end date: no premium, no cover, no income.
- R6 paid-up (finding 4): premiums stop. Cover, payouts and death amount show "Ask LIC for the
  reduced amount", because LIC lowers them and the typed figures are the old ones.
- R7 a pension is never cover. Its single purchase price is never yearly premium and is left out of
  Home's Total premium. A pension still being paid for DOES have a yearly premium, until the paying
  term ends. Every rule first drops the fields that do not belong to the chosen kind (the table in
  4.1), so values left in hidden boxes after changing the answer never count, in either direction.
- R7b premiums stop at the end of the paying term when it and the start date are saved, for every
  saved policy, and at the closed or paid-up date. Such a policy is not "no premium on file".
- R8 anything missing gives "not known" and the list of fields to add. Never a zero, never a guess.

### 4.4 Where it shows

- **LIC policy page**: card "What this policy pays": paid in, received so far by schedule, next
  payout, on death, built up so far, what is missing. Free.
- **My Policies, LIC page**: "Pension" / "Income" tag; no cover for a pension.
- **Home**: a pension is left out of Total premium AND out of "no premium on file" (finding 12); the
  note under the total says so.
- **Customer page and family report (web + PDF)**: "Money coming in". Per policy: who, how much, how
  often, next date, on death. Totals: "Coming in now: Rs X a year", and separately "Starts later".
  Payouts less often than yearly are listed by date, not in the yearly total. A joint pension shows
  once, with both names.
- **Excel export**: new columns. Import of these columns: not in this release. The export's saved
  LIC columns are empty on beta today because `index.ts:413` strips any answer key called `details`
  in production mode (finding 9); the key becomes `saved`, and the browser accepts both.
- **Docs** `/docs/lic`, privacy policy (typed LIC details and a second person's name), playground
  (one invented pension).

## 5. Phase 2: illustrator for existing clients (piece C, first half)

Only for a running pension or income plan whose death amount is an exact figure (finding 3).

### 5.1 Page `/agent/lic/policy/:policyNo/statement` (paid plan)

Top to bottom, large type, plain words:

1. One sentence: "In June 2021 Ramesh put in Rs 10,00,000. It pays Rs 10,000 every year for life."
2. Four numbers: Paid in / Received so far / Family gets on death / **Net benefit if the claim came
   today**, with the sum written out: 50,000 + 10,00,000 - 10,00,000 = + 50,000.
3. Age bar: paying in, waiting, receiving; a marker for today; a "lives till" slider (75 to 100,
   starts at 85) with the totals for that age.
4. Table every 5 years: age, received by then, family gets on death, net benefit.
5. Notes: "Received is what LIC's schedule says should have come. Check your bank for the actual
   amounts." / "This is not the surrender value." / "All amounts are before tax, and GST paid on top is not included." / "Prepared by
   <advisor> from details they typed. Not issued by LIC."

No date of birth: the bar runs on years instead of ages. Joint life: the bar follows the first
person and the page says the second person keeps getting 50% or 100%, and that the death amount comes
after both.

### 5.2 PDF

One page, react-pdf, advisor name and photo on top, English, built like `FamilyReportPDF.tsx`.

### 5.3 Share link: migration 055 `lic_share_links`

- `id` uuid (random, is the link), `agent_id`, `bond_id` (references `lic_policy_bonds`, ON DELETE
  CASCADE, finding 2), `show_name` (40), `lives_till`, `lang`,
  `created_at`, `expires_at` (90 days), `stopped_at`. Server-only like the other LIC tables. One
  live link per policy.
- Public page `/shared/lic/:id`: `/shared/...` is already in `frontend/vercel.json`, so no hosting
  change. noindex, `Cache-Control: no-store`, its own rate limit, and analytics gets a fixed page
  name with no path (finding 11).
- Reads the policy live, so it updates by itself. Policy removed, link stopped or expired: "This
  link is no longer available. Please ask your advisor."
- The server builds the answer from a fixed list of fields: shown name, age in years, plan name,
  month and year bought, amounts, payout dates, the table. NEVER policy number, date of birth,
  nominee, the second person's name, the option text, or anything from LIC sheets.
- "Name to show" is typed by the agent, filled with a guess: LIC names often start with an initial,
  so "first word" alone would show "S".
- Buttons: Share on WhatsApp, Copy link, Stop sharing.
- Paid gate on the server for creating a link (`isLimitedFree`), and in the portal for the page.
- Routes registered from `registerLicBondRoutes` so `routes.ts`, where EC2 is ahead of pr-6, is not
  touched. `lic_share_links` joins `AGENT_TABLES` (deleted, not exported, like `public_reports`).

### 5.4 Advertising rule

IRDAI's 2021 advertising regulations (Reg 7(1), read on a TaxGuru copy) want the insurer's written
approval for an agent's advertisement. A statement of a policy the customer already owns, with
nothing urging them to buy, is on the safer side, but this is our reading, not legal advice. So the
page carries no "buy", "invest more", "upgrade" or "talk to me about" line, no LIC logo and no
comparison with other products.

## 6. Phase 3: illustrator for new leads (piece C, second half): NOT STARTED until LIC approval

Blocked on the founder's LIC branch answering whether an agent may share this, and in what form.
If yes, it gets its own short plan. Direction agreed so far:

- Same page and maths. The agent types the figures from LIC's own quote, with the quote date and
  plan number. We keep no LIC rate tables.
- Saved on the lead. The link is a fixed copy with its date, and runs out after 30 days.
- "If you live till Z", never "till age Z", for a pension that pays for life.
- Built from an age, not a date of birth. Before tax only.

## 7. Claims Ledger

| Claim shown | Source of truth |
|---|---|
| Premiums due so far, if all were paid / received so far / next payout | `shared/licBenefits.ts` R1 to R3 on what the agent typed |
| "Should have come by LIC's schedule" | payout dates typed by the agent; not a bank record |
| Family gets on death, "at least" | `death_amount`, `death_kind` typed from the bond |
| Net benefit if the claim came today (Phase 2) | received + on death - paid in, sum shown on the page |
| First payout date suggestion | brochure A: paid in arrears |
| "Suggested from the plan number" | map in `shared/licPlans.ts`, one source noted per plan |
| "Before tax" (Phase 2) | true of every amount; no rate or exemption is stated |
| "Pension is taxed at your slab", "tax-free" | TODO(claim): no CA or official source yet, so NOT shown |
| Plan name | `shared/licPlans.ts` |

## 8. Blast radius

- Docs `/docs/lic` ("Add one policy by hand") and the plans page: LIC entry stays free, so that line
  stays true; add that the statement page is on the paid plan.
- Home Total premium goes DOWN for an agent who already typed a pension as a single premium. Correct,
  but only once they answer "What does this policy pay?".
- Customer Total Cover, `licWithoutCover` note, family report counts.
- Excel export gets wider. Re-importing an export does not bring payout details back.
- WhatsApp bot reads `/api/lic/policies/:no`: extra fields are ignored.
- Privacy policy: now also a second person's name and date of birth, and a link customers can open.
- Family portal (049, not shipped) does not show LIC pensions. Separate work.

## 9. Unhappy paths

Refresh or Back halfway through the form; a saved policy half edited while its shared link is open;
network drop on Save changes; migration not run; first payout on 29 Feb or the 31st; payout date
today; first payout in the future (received = 0, not blank); pension for life with no date of birth;
joint life with one date of birth; guaranteed period over; surrendered last year; monthly pension
typed as yearly; paid-up policy; premium overdue on the due list; link opened after expiry, after
Stop, after the policy is deleted; free plan account; playground; 375px; Hindi; slow 3G.

## 10. Reversibility

New columns are optional and editable at any time. 054_down drops the columns and what was typed in
them; it says so at the top. Stop sharing works at once. Removing saved details also ends the link.

## 11. Tests

Known answers for `licBenefits.ts`:

- T1 founder's example: Rs 10,00,000 on 15 Jun 2021, Rs 10,000 yearly, price back on death. On
  21 Dec 2026: 5 payouts, received 50,000, next 15 Jun 2027 (net +50,000 in Phase 2).
- T2 LIC brochure A, Option F, age 45: Rs 10,00,000, Rs 65,400 yearly. After 10 payouts 6,54,000;
  payouts alone pass the price at the 16th.
- T3 brochure A, Option G: 56,200, then 57,886, then 59,572.
- T4 monthly from 31 Jan: 28 Feb, 31 Mar, 30 Apr.
- T5 guaranteed 10 years: "pays the family till" is the 10th yearly payout, and is not added
  to the death amount.
- T6 limited pay 15 years, income from year 16: exactly 15 premiums counted, also on the day the
  paying term ends; before the first payout received = 0.
- T7 surrendered: nothing counted after the date. T8 each missing field gives "not known".

Also: pension leaves Total cover and Total premium unchanged; share answer contains none of the
forbidden fields; another agent's policy answers 404; free plan cannot create a link; missing column
falls back; tsc, full build, `npm run guard`, click-through on the local dev database, 375px, en + hi.

## 12. Release order

1. Phase 1: founder runs 054 (SQL posted in chat) and the check; EC2 deploy by hash-checked files;
   pr-6 push; founder tries it on beta.
2. Phase 2: 055, EC2, pr-6, beta.
3. Main only on the founder's yes. Main also needs the hand entry release 4f30a26 first.
4. Phase 3 only after LIC's answer.

## 13. Founder decisions

Taken 2026-12-21 ("Write the plan" using the suggested answers):

- D1 all kinds of plan, not only pensions.
- D2 ask the LIC branch about approval before building the new-lead version.
- D3 no after-tax figure for now; before tax only.
- D4 the shared page shows name, age and amounts; no policy number, date of birth or nominee.
- D5 an existing client's link updates itself; a lead's quote is fixed with its date.
- D6 entry is free, the illustrator is paid.

New, my default used unless you say otherwise:

- D7 a shared link runs out after 90 days and can be stopped at any time.
- D8 the "What this policy pays" card on the policy page is free; the full page, PDF and link are paid.
- D9 "lives till" starts at 85.

## 14. Critique and decisions (2026-12-21)

Independent critic pass, plan only, checked against the code at 4f30a26: 3 blockers, 8 major, 7
minor. Findings 1, 6, 9 and 12 re-checked in code before resolving. This section and the rewritten
section 4 win over anything above that disagrees.

| # | Finding | Resolution |
|---|---|---|
| 1 | BLOCKER: "paid in" used the due list, which skips paid premiums, can be months old, and could count 16 premiums on a 15 year term | **Fixed.** R2 rewritten: due dates only, strictly before the paying term ends, labelled "if all were paid". |
| 2 | BLOCKER (Phase 2): a link keyed on policy number can show another policy | **Fixed.** `bond_id` references `lic_policy_bonds` ON DELETE CASCADE. Remove and Replace say the link ends. Changing the policy number also stops it. |
| 3 | BLOCKER (Phase 2): future figures wrong for endowment, term, deferred pensions and closed policies | **Fixed.** Phase 2 covers running pensions and income plans whose death amount is "this amount". "At least" shows today only, with no future table. Others get no statement page in Phase 2. |
| 4 | MAJOR: paid-up counted as running in places | **Fixed.** R6. Accepted limit: a paid-up policy cannot show its new lower figures yet. |
| 5 | MAJOR: joint life and guaranteed period misread as one lump sum | **Fixed.** R4. |
| 6 | MAJOR: hidden boxes keep old values and five screens read them directly | **Fixed.** One helper for every reader; R7. |
| 7 | MAJOR: hand entry breaks if 054 is missing | **Fixed.** Section 4.2, both route files. |
| 8 | MAJOR: the family report had no way to get the payout fields | **Fixed.** Exact list in section 4.2. |
| 9 | MAJOR: Excel export's saved LIC columns already empty in production mode | **Fixed in Phase 1.** Key renamed. |
| 10 | MAJOR: half typed values can go live | **Fixed.** One Save changes button for the whole form on saved policies. |
| 11 | MAJOR (Phase 2): the link's id would be sent to analytics | **Fixed.** `/shared/` pages get a fixed page name and send no path. |
| 12 | MINOR: Home would call a pension "no premium on file" | **Fixed.** |
| 13 | MINOR: `pay_type` could disagree with `mode` | **Fixed.** Column cut. |
| 14 | MINOR: accrued never shown; second date of birth not needed | **Fixed.** Accrued shown on the card; `second_dob` cut. |
| 15 | MINOR: the founder's example trips the "too low" note | **Fixed.** Note cut. |
| 16 | MINOR: "before tax" reads as income tax only | **Fixed.** Purchase Price is labelled "without tax"; the Phase 2 page adds "GST paid on top is not included". |
| 17 | MINOR (Phase 2): no rate limit on the public link | **Fixed.** Its own limiter in the LIC routes file. |
| 18 | MINOR: public wording (see also the extra rules below) | **Fixed.** Privacy policy and docs in Phase 1; the "do I need a paid plan" answer and 90 day links in Phase 2. |

Scope of Phase 1 LOCKED: section 4. Founder said "build phase 1 once the critic's fixes are in"
(2026-12-21). Building means this worktree only: running 054, EC2 and pr-6 each wait for a yes.

Changed after a second review, before coding:

- R7 corrected and R7b added (above). R7b changes a figure for policies already saved on beta: one
  whose paying term is over stops counting in Total premium.
- Finding 3 narrows D1 for Phase 2 only (Phase 1 still takes every plan kind): the founder is told.
- 054 has per-column CHECKs only. The "054 not run" promise is proved by a test on a real Postgres
  engine at three points: before 054, after it, and after 054_down.

## 15. Phase 1 as built (2026-12-21)

As of 2026-12-21: not committed, 054 not run anywhere real, nothing on
EC2 or beta.

- Clicked through on a throwaway in-memory database with the real LIC routes and a pretend sign-in:
  the founder's example (10 lakh once, 10,000 a year for life), a limited premium lump sum plan,
  leaving a saved policy with unsaved changes and coming back, undo, a value the server refuses,
  the form without 054, Hindi, and phone width. The PDF and the Excel file were opened and read.
- Seven more policies (paid-up, surrendered, claim paid, money back, waiting joint life pension, a
  pension with no first date, term plan) were added through the server, not the form, and read on
  the policy page, the LIC list, the customer page and the web report. The PDF was only read with a
  plain pension.
- New pages on the server code of 4f30a26 (no `benefitsReady`): the old form, saving and totals work.
- Seen and left alone: Home says "No policies yet" to an advisor who has only LIC policies
  (`DashboardNew.tsx`, `rows.length === 0`). It was so before this work.

### Roll-out to beta, 2026-12-22 (founder: "put it on beta")

- Rebased onto pr-6 863b899 (Earnings redesign, "show every policy"). `licSavedItems` now joins older
  sheets AND uses `licView`; LIC's LP and MT marks mean nothing more to pay.
- 1,223 tests passed, 1 skipped (sample sheets not on this PC); build and guard passed; demo pages read.
- Order: server, 054, pages. Each works without the others.

## 17. Build log: Phase 2 (2026-12-22)

Built: `shared/licIllustration.ts` (figures), `backend/server/licShareRoutes.ts` + migration 055 (links),
`pages/agent/LicPolicySheet.tsx`, `pages/SharedLicSheet.tsx`, `components/LicSheetView.tsx`,
`components/LicSheetPDF.tsx`, `lib/licSheet.ts`, words in English and Hindi, docs and privacy.

- One link per saved policy, 90 days. Stop, remove, replace or a new policy number ends it for good.
  Sharing again after it has run out makes a new address. A daily job deletes links that have run out.
- Paid plan for the advisor's page and for making a link. The client needs no account.
- Analytics, the chat bubble and the site menu are off on `/shared/lic/`.
- The PDF is English only and one page in the longest case tried (11 rows, three extra notes).
  It does not use the serif: that font has no rupee sign.
- Phones leave out the "Family gets on death" column (the same in every row, shown just above).
- The demo pension is now plan 857 with an exact amount on death, so the demo shows the full page.
- Not built: Phase 3 (new leads), still waiting for the LIC branch.
