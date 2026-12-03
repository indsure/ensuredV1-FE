# Payments through Cashfree

Status: **FINAL (Stage 3), scope locked 2026-10-26**, except the escalated items E1 to E8 in
section 15. Work on an escalated item stops until the founder answers; the rest can proceed.
Tier T2 (money, schema, auth, public claims). Critiqued by an independent critic 2026-10-26
(21 findings, all resolved in section 16). Nothing built yet.
Replaces the earlier manual UPI + UTR matching plan (deleted 2026-10-26 by the founder).

Source of truth for Cashfree behaviour: Cashfree Agent Skills v0.2.7 at
`E:\Indsurefi\.claude\skills\` (`pg/backend-sdks`, `pg/web-sdk`, `pg/webhooks`, `pg/refunds`,
`pg/go-live`, `common-mistakes`, `validation-and-testing`). Re-read them before writing code.

## 1. Goal

An advisor, an agency or a consumer picks a plan or a top-up, pays by UPI, card or netbanking,
and it switches on by itself. Every payment is a one-time payment made by hand. No mandates, no
auto-debit, no founder approval step. A plan that is not paid for actually stops.

## 2. Founder decisions (2026-10-26)

| Question | Answer |
|---|---|
| Cashfree KYC | **Approved** (production) |
| GST | **Not registered.** Receipts, no GST lines, no "includes GST" copy |
| What sells | **Agent, Agency, Top-ups, Customer Portal (Personal)** |
| Billing | **Monthly and yearly. No mandates, no auto-renew: pay by hand each time** |
| Agency yearly | **₹11,000 a seat a year**, min 5 seats |
| Agency seats added mid-period | **Pay pro-rata straight away** |
| Agency yearly checks | **10 a seat every month** |
| Grace period | **3 days** after a plan's end date |
| Refunds | **Within 7 days, and only if nothing was used.** If even 1 check was used after the payment, no refund |
| Gateway fee | **We absorb it** |
| Founding 50 | **Remove the banner** (what existing promises mean: E5) |
| Telemetry | Allowed, always announced in chat (section 14) |

Cashfree Subscriptions is **not used**. Only the Payment Gateway, which KYC already covers.

## 3. What we sell (server SKU table)

The SKU table in the backend is the only source of prices. Every page that shows a price reads
it (pricing pages, SEO pages, prerender, landing, help, FAQ strings: see section 11).

| SKU | Price | Period | Checks |
|---|---|---|---|
| `agent_monthly` | ₹1,499 | 1 month | 12, expire at period end |
| `agent_yearly` | ₹14,990 | 12 months | 12 each month, roll over until period end |
| `agency_monthly` | ₹1,199 × seats (min 5) | 1 month | 10 a seat, expire at period end |
| `agency_yearly` | ₹11,000 × seats (min 5) | 12 months | 10 a seat each month, roll over until period end |
| `agency_seats_add` | pro-rata, see below | rest of current period | E1 |
| `personal_monthly` | ₹99 | 1 month | **E3** (today: unlimited, which must not ship) |
| `personal_yearly` | ₹999 | 12 months | **E3** |
| `topup_5` | ₹449 | none | +5 top-up checks (paid plans only) |
| `topup_15` | ₹1,199 | none | +15 top-up checks (paid plans only) |

**Pro-rata seat add:** `extra_seats × seat price × days_left / days_in_period`, rounded up to the
rupee, where seat price matches the team's current period (₹1,199 a month or ₹11,000 a year).
At renewal the full seat count is charged. Removing seats takes effect at renewal (no part
refund), and renewal is refused while the team has more members than the new seat count.

## 4. How it works for the user

Designed for the 40+ user on a phone.

1. User taps **Pay ₹1,499 for 1 month**. If signed out, they sign in and come back to the same
   choice (SKU and seats kept in the URL). If their account has no mobile number, they add one
   first (Cashfree requires `customer_phone`).
2. Our server creates the order with its own price. The browser never sends an amount.
3. Cashfree's payment box opens over our page (UPI apps on a phone, QR on a computer, cards and
   netbanking too). If the browser cannot open a box (in-app browsers from WhatsApp or email),
   Cashfree redirects instead and comes back to `/pay/return`.
4. Our page asks **our** server for the status every 3 to 5 seconds, up to 2 minutes:
   - Paid: "Payment received. Your plan is active till 26 Nov 2026."
   - Confirming: "We are confirming your payment. You can close this page; we will message you."
   - Failed: "Payment did not go through. If money left your account, your bank returns it in
     3 to 5 working days." Retry button, plus **WhatsApp us** and **Call us** buttons.
5. Email (and WhatsApp, if linked) receipt.

**Renewing (by hand):**
- Reminders by email and WhatsApp 7 days, 3 days and on the end date. The link opens the
  Billing page with the plan pre-selected. **Links never create orders**; the order is created
  only when the person taps Pay (link previews in WhatsApp would otherwise create orders).
- Paying early never loses days: the new period starts when the current one ends, and its
  checks arrive on that start date, not at payment.
- After the end date, 3 days of grace: everything still works, with a banner. On day 4 the
  account drops to free. Data is kept; paid features and plan checks stop.
- Monthly to yearly (or back): pay for the other one; it starts when the current period ends.

**Refund:** Billing shows **Refund this payment** only when the rule in 6.4 passes. Tapping it
opens a confirmation ("Your plan will stop today and ₹1,499 will go back to your account in 5 to
7 working days. Refund?"), then Billing shows "Refund in progress" until Cashfree confirms.

## 5. Flow (server is the only one that decides "paid")

```
Browser                Our backend (EC2)                      Cashfree PG
  | POST /api/pay/order  |                                        |
  |--------------------->| price from SKU table, checks rules     |
  |                      | insert payment_orders (created)        |
  |                      | PGCreateOrder (order_expiry 30 min) -->|
  |                      |<------------- payment_session_id ------|  status -> pending
  |<-- payment_session_id|                                        |
  | cashfree.checkout()  |------------------- user pays --------->|
  |                      |<-- webhook (signed) -------------------|
  |                      | verify sig + timestamp, ACK 200 at once|
  |                      | then: store event, PGFetchOrder        |
  |                      | PAID and amount match -> grant         |
  | GET /api/pay/status/:ref (poll)  -> same PGFetchOrder path    |
```

**Order status is driven only by `PGFetchOrder`**, never by the webhook's event type. A failed
attempt does not end an order: Cashfree lets the buyer retry on the same order until it expires.
Any order that Cashfree reports PAID, at any time, is granted; if it can no longer be granted
(buyer deleted, seat-add for a team that lapsed), it is refunded automatically and an alert goes
to the founder.

## 6. What we build

### 6.1 Data (one migration, additive; shared Supabase, so it lands on prod at once)

Confirm with the founder before running. All new tables have RLS **enabled with no policies**
(no browser access); only the backend pool reads and writes them.

- `entitlements` (one row per paying account): `account_kind` (`agent` | `team` |
  `individual`), `account_id`, `plan`, `billing_period` (`monthly` | `annual`, matching the
  existing `billing_cycle` value 'annual'), `seats`, `period_start`, `period_end`, `grace_until`,
  `checks_used_total` (lifetime counter, see 6.3), `updated_at`. **This is the only source of
  "is this account paid".**
- `payment_orders`: `order_ref` (unique, sent as Cashfree `order_id`), `account_kind`,
  `account_id`, `buyer_user_id`, `sku`, `seats`, `amount_paise`, `status` (`created` | `pending`
  | `paid` | `expired` | `refund_pending` | `refunded` | `refund_failed`), `cf_order_id`,
  `cf_payment_id`, `payment_method`, `period_start`, `period_end`, `checks_used_at_grant`,
  `granted_at`, `refund_id` (fixed `rf_<order_ref>`), `refund_status`, `refunded_at`,
  `created_at`, `paid_at`, `notes`. Buyer FK is `ON DELETE SET NULL`, so payment records survive
  account deletion (retention: E7).
- `check_holds`: one row per in-flight job that reserved a check (`account`, `job_id`, `kind`,
  `created_at`, `settled`), so refunds can see work in progress.
- `payment_events`: `idempotency_key` (unique), `event_type`, `order_ref`, `raw_body`,
  `received_at`. Dedupe + audit trail.
- `receipts`: number from a per-financial-year counter row taken with `FOR UPDATE` (FY starts
  1 April, Asia/Kolkata), order id, buyer details, PDF path. A receipt, no GST lines.
- `job_runs`: `(job, key, period)` unique, so reminders and refills run once per order/period
  even when pm2 restarts the server.
- **Lock down existing columns:** `agents.plan`, `agents.billing_cycle`, `individual_profiles.plan`
  and the credit columns are made non-writable from the browser (`REVOKE UPDATE (...)` from
  `authenticated`, or move writes behind the backend). They become mirrors written only by the
  backend from `entitlements`. See E8 for the hole that exists today.

### 6.2 Server (backend on EC2)

- **Env vars** (backend only, never `VITE_*`, never in git, the repo is public):
  `CASHFREE_APP_ID`, `CASHFREE_SECRET_KEY`, `CASHFREE_ENV`. The founder sets them. Startup
  refuses to run if a `TEST_` App ID meets `production` or a non-`TEST_` ID meets `sandbox`.
- **`lib/cashfree.ts`**: one `cashfree-pg` v6 client (version pinned), API `2026-01-01`, 5 to
  10 second timeouts on every call.
- **Routes in `routes.ts`** (rules.md: never split routes.ts; splice by hunk on EC2):
  - `POST /api/pay/order` { sku, seats? }: auth; rules (top-ups need an active paid plan, seats
    >= 5, seat-add needs an active team, phone present); refuse if the account already has 3
    open orders (DB cap instead of a new rate limiter, rules.md); set `order_expiry_time` to
    30 minutes; `order_meta.return_url` = `/pay/return`. Returns `payment_session_id`, `order_ref`.
  - `GET /api/pay/status/:ref`: owner only; runs the `PGFetchOrder` path.
  - `GET /api/pay/billing`: entitlement, dates, grace, checks by bucket, receipts, history, and
    whether the latest payment is refundable (and the plain-words reason if not).
  - `POST /api/pay/refund/:ref`: rule in 6.4.
  - Admin: payments list, refund with override (reason required, logged), set plan and end date
    through `entitlements` (replaces the admin app writing `agents.plan` directly).
- **`POST /api/pay/cashfree/webhook`**: registered before `express.json()` (`index.ts:322`)
  with `express.raw`, skipped by the global limiter (`index.ts:329`), wrapped in its own
  try/catch that uses the same logger and never leaks errors. Steps: verify signature
  (`PGVerifyWebhookSignature`) and that `x-webhook-timestamp` is within 5 minutes; **return 200
  immediately** (the dashboard test needs about 50 ms); then insert `payment_events` (duplicate
  key = stop) and run the `PGFetchOrder` path. Version `2025-01-01`. Events:
  `PAYMENT_SUCCESS_WEBHOOK`, `PAYMENT_FAILED_WEBHOOK`, `PAYMENT_USER_DROPPED_WEBHOOK`,
  `REFUND_STATUS_WEBHOOK`.
- **`grantEntitlement(order)`**: one transaction. `SELECT ... FOR UPDATE` the account's
  `entitlements` row, then `UPDATE payment_orders SET granted_at = now() WHERE id = $1 AND
  granted_at IS NULL RETURNING` (no row = already granted, stop). Period start = later of now
  and the current `period_end`. Records `checks_used_at_grant`. Writes the receipt and
  `access_audit_log`, syncs mirror columns, schedules the checks for the period start.
- **`revokeEntitlement(order)`**: same locking. Only the **latest** granted order of an account
  can be revoked (a stacked later order must be refunded first), so "end date moves back" is
  always well defined.
- **Jobs** (registered next to `refillOcrAllowance`, every run guarded by `job_runs`):
  - every 10 min: re-fetch orders in `created` or `pending` until 2 hours past their Cashfree
    expiry; mark `expired` only when Cashfree says so. Re-fetch `refund_pending` refunds.
  - daily (IST): reminders; grace start; drop to free on day 4 (entitlement and every team
    member's mirror plan, which also stops the WhatsApp paid gate and OCR refill); check refills
    (6.3).
- **Time:** every date is computed in Asia/Kolkata. "Plus one month" = same day next month,
  clamped to the month's last day (31 Jan + 1 month = 28/29 Feb). The existing OCR refill's UTC
  month and signup-anniversary reset (`index.ts:225-245`) are moved to the plan period.
- **Logs**: never the secret, raw bodies with phone numbers, or card data.

### 6.3 Checks engine (new; today nothing refills or expires checks)

- Two buckets per account: **plan checks** (granted at period start; monthly plans: expire at
  period end; yearly plans: 12 or 10 a seat added each month, roll over until period end) and
  **top-up checks** (behaviour at lapse: E2). Plan checks are spent first.
- **One function, `consumeCheck(account, kind, jobId)`**, used by every metered action:
  analyze, re-run, compare and **batch** (one check per policy; batch is unmetered today,
  `routes.ts:1776-1850`). It reserves the check **at job start** (decrements the balance,
  increments `checks_used_total`, writes a `check_holds` row) and releases it if the job fails.
  A compare that loses the race is refused, not just logged. Replaces the current
  check-then-charge-later code (`routes.ts:3836`/`4135`, `5814`/`5948`, `3587-3596`).
- **Agency:** checks belong to the team. Each member's spend counts toward the team's
  `checks_used_total`; "move checks" between members does not change it. Members get 10 each
  month within the seat count.
- **A lapsed account cannot spend plan checks.** Analyze and compare gate on the entitlement,
  not just on balance (`routes.ts:3535-3546`, `3836-3843`).
- Backend error text "Contact your admin to top up" becomes "You have no checks left. Buy more
  checks or renew your plan." with a link to Billing.

### 6.4 Refunds: 7 days, only if nothing was used

A payment is refundable only when **all** are true:
1. it was paid less than 7 × 24 hours ago;
2. it is the account's latest granted order;
3. `checks_used_total` now equals `checks_used_at_grant` (for a team: summed across members);
4. no `check_holds` row is open (no job in flight);
5. its status is `paid` (not already refunding).

The check runs inside a transaction with the account row locked, so a check cannot be spent
between the test and the refund. Then: status `refund_pending`, entitlement frozen (checks
removed, plan stopped), Cashfree refund called with the fixed `refund_id`. On SUCCESS:
`refunded`, receipt marked refunded, email. On FAILED or CANCELLED: entitlement restored,
status back to `paid`, founder alerted. ONHOLD (often a low unsettled balance at Cashfree):
stays `refund_pending`, founder alerted. A missed `REFUND_STATUS_WEBHOOK` is caught by the job.
A second tap returns the existing refund, never a new one.

User-facing words always say **checks**, never "credits" (house copy rule; the guard only scans
JSX, so en/hi strings are checked by hand).

### 6.5 Agency (fits the existing team model)

- The team already exists in code (`teams.seats`, members with `plan='agency'`, 10 checks each
  on join: `teamRoutes.ts:139-178`, `901-911`). Buying `agency_*` with no team first asks for
  the team name, then creates the team with the purchased seat count.
- `teams.seats` is set from the entitlement (no longer admin-only). The admin `team_requests`
  flow (migration 018) stays for enterprise deals; when an admin approves one, it writes an
  entitlement with an end date.
- Lapse turns off agency features for every member at once.
- Revoking on refund takes back checks the owner has already moved to members.

### 6.6 Frontend

- `@cashfreepayments/cashfree-js` (version pinned), loaded only on the pay screen.
  `cashfree.checkout({ paymentSessionId, redirectTarget: "_modal" })`, `mode` from server config.
- `/pay/return` page handles the redirect fallback and reuses the status screen.
- `/advisors-pricing` and `/pricing`: real Pay buttons (signed-out users go through sign-in and
  back). Agency card: seat picker (min 5), monthly and yearly totals. **Founding 50 banner
  removed.**
- Billing page for advisors and consumers: plan, end date, checks by bucket, Pay now / Renew,
  Buy checks, receipts, Refund (when allowed, with confirmation), refund status.
- Phone capture step when the account has no mobile number.
- Grace banner across the portal during the 3 days.
- Failure and confirming screens carry tap-to-WhatsApp and tap-to-call (Reachability).
- New Refund and Cancellation page: pay per month or year, nothing renews by itself, refund
  within 7 days only if no check was used, plan runs to its end date.
- Hindi for every new string (`hi.json`). 14px minimum text, 44px buttons, 4.5:1 contrast.
- Playground mock: new tables mocked, Pay buttons show "Payments are off in the demo".

### 6.7 Admin app

- Payments list, refunds with override, plans ending soon / in grace.
- Plan changes go through the backend entitlement endpoint with an end date.
- Credit edits become **add / remove N** (a delta), not "set balance to N"
  (`admin-app/src/app/api/agents/[id]/route.ts:57` overwrites and races purchases).
- Stale label "Agent (₹999 / ₹9,999)" (`AgentsClient.tsx:279`) reads from the SKU table.

## 7. Cashfree dashboard and go-live checklist

- [x] KYC approved
- [ ] Website passes Cashfree's review: Contact Us, Terms and Conditions, Refunds and
      Cancellations, services listed, prices in INR
- [ ] Production API keys (2FA), put on EC2 by the founder
- [ ] Domains whitelisted: `indsure.in`, `www.indsure.in`. `beta.indsure.in` for sandbox
- [ ] Production webhook endpoint added (version `2025-01-01`, events in 6.2)
- [ ] Payment methods enabled (Eligible Payment Methods API once keys exist)
- [ ] No sandbox URLs or test card/UPI values in code
- [ ] Real money test: admin-only ₹1 SKU paid, granted, refunded
- [ ] First settlement checked against the bank account

## 8. Claims ledger

| Claim shown to users | Source of truth | Status |
|---|---|---|
| All prices, everywhere | SKU table | TODO(claim) until pages read it |
| Agency ₹11,000 a seat a year | founder 2026-10-26 | Page shows ₹1,199 for both toggles: fix |
| GST (`advp.gst` "inclusive of GST", en 3421 / hi 3436, and any other) | not GST registered | **Remove** |
| "renew", "cancel" (`advp.a8`) | nothing renews by itself | Rewrite |
| "Upgrades apply immediately… downgrades from next billing date" (`advp.a7`) | upgrade = new period after the current one ends | Rewrite |
| "Switch between monthly and yearly whenever you like" (`pricing.tsx`) | switch starts after the current period | Rewrite |
| "Monthly-plan checks expire each month… annual roll over" (`advp.a6`) | checks engine 6.3 | True once built |
| "Never expire while your plan is active" (`advp.a3`) | top-up bucket | True once built; lapse rule E2 |
| "Founding 50 members keep their locked rate forever", prices will rise (`advp.q5/a5`) | E5 | Founder |
| Personal "4 health policy checks a year", "12 more policies" (`pricing.pf1/pf2`) | E3 | Founder; backend gives unlimited today |
| 7-day refund | rule 6.4 | Every mention carries "if no check was used" |
| "We do not use … tracking scripts" (`PrivacyPolicy.tsx:55`) | cashfree.js on the pay screen | Rewrite, and name Cashfree as a processor |
| "Live premium quotes" (`advp.af5`) vs "coming soon" (`r10`) | not built | Keep the "soon" tag on both |
| Card / UPI logos | enabled methods | Check after keys exist |

## 9. Blast radius

- Shared Supabase: the migration and the column lock-down hit prod immediately.
- `index.ts`: middleware order, limiter skip, jobs, OCR refill period.
- `routes.ts`: every metered route moves to `consumeCheck`; plan gates move to `entitlements`.
- `teamRoutes.ts`: seats, member plans, check moves.
- `whatsapp/routes.ts:1278-1286` paid gate reads the entitlement.
- Hard-coded prices: `seo-pages.ts:55-99`, `prerender.mjs:293,307`, `agent/Landing.tsx:562`,
  `help.tsx:39`, `en.json` 3641 (and hi equivalents), both pricing pages, admin label.
- Copy listed in section 8, en and hi.
- Terms of Service (payment and refund), Privacy Policy (payment records, Cashfree as
  processor, the tracking-scripts sentence).
- Advisor signup is invite-only today (`SignupStep1.tsx:411-427`): E6.
- Account deletion (`services/accountData.ts`): must keep payment and receipt rows.
- Playground demo mock.

## 10. Reversibility

- Refund is the undo for a payment: confirmation first, entitlement restored if Cashfree fails.
- Nothing deletes user data at lapse; only paid features stop.
- Admin override can restore an entitlement with a reason, logged.

## 11. Size

| Scope | Rough effort |
|---|---|
| Migration, column lock-down, Cashfree client, order/status/webhook, grant/revoke, jobs | 2.5 days |
| Checks engine + `consumeCheck` across analyze, re-run, compare, batch, teams | 2 days |
| Pay flow, return page, status screen, Billing pages, phone step, grace banner, pricing CTAs, seat picker | 2 days |
| Admin app changes, refund flow | 1 day |
| Copy and price sweep (en + hi), Refund page, Terms/Privacy, playground mock, receipts PDF | 1 day |
| Sandbox testing of section 12, then the real ₹1 run | 1.5 days |
| **Total** | **about 10 working days** (was 6 before the critique) |

## 12. Unhappy paths (sandbox, before go-live)

Test data in `validation-and-testing/SKILL.md`.

- Webhook never arrives: poll or job grants. Same webhook twice, webhook + poll together:
  granted once. Bad signature or stale timestamp: rejected.
- Amount mismatch: not granted, alert.
- Failed attempt, then success on the same order: granted (no stranded PAID).
- PAID arrives after we would have called it expired: granted or auto-refunded.
- Order stuck in `created` (Cashfree call timed out): job reconciles.
- Refresh, Back, closing the tab mid-payment; paying from a WhatsApp in-app browser (redirect
  path); signed-out Pay; 375px; slow 3G; Hindi.
- Two tabs, two plan orders, both paid: second stacks after the first; no lost period.
- Pay early on day 25: checks arrive on the new period's start date.
- Grace: day 2 works with banner, pay on day 3 (period starts on payment day), day 4 drops to
  free for every team member, WhatsApp paid gate and OCR refill stop.
- Refund: day 6 with 0 checks (works), day 6 with 1 check (blocked with reason), day 8
  (blocked), with a job in flight (blocked), double tap (one refund), Cashfree FAILED (plan
  restored), refund of an earlier order while a later one exists (blocked).
- Batch of 20 policies with 5 checks left: stops at 5, no free audits.
- Agency: buy with no team (name step), add seats on the last day, renew with fewer seats than
  members (refused), refund after the owner moved checks to members.
- Month ends: start on 31 Jan, 29 Feb, 31 Mar. Receipt numbering across 31 March to 1 April IST.
- Account deletion with payments: payment and receipt rows remain.
- Wrong key for the environment: server refuses to start.

## 13. Out of scope (new items, not silent additions)

- Auto-renew / Cashfree Subscriptions.
- Making advisor signup open (E6 decides whether the first build needs it).
- The live quotes feature behind `advp.af5`.

## 14. Telemetry (Cashfree skills)

The installer wrote `E:\Indsurefi\CLAUDE.md`, which told the assistant to run Cashfree telemetry
silently. **Founder decision 2026-10-26: allowed, but never silent.** An override at the top of
that file says each report is announced in one line, `--silent` is never used, and no secret key
or customer data goes in a report. Re-running the installer rewrites the file, so re-add the
override after any skills update.

## 15. Escalated: founder decisions needed

| # | Question | Suggested answer | Blocks |
|---|---|---|---|
| E1 | A seat added late in the period pays pro-rata. Should its checks be pro-rata too? (Otherwise 10 checks cost about ₹31 to ₹40 on the last day, against ₹898 in packs) | Yes: checks = 10 × days left / days in the month, rounded up | Seat-add only |
| E2 | Top-up checks when a plan lapses | Frozen while lapsed, back on renewal; never refunded once the plan has been used | Checks engine |
| E3 | Personal plan: how many checks for ₹99 a month and ₹999 a year? Copy says "4 health policy checks a year" and "12 more policies"; backend gives unlimited | Follow the copy: 4 health checks a year (1 a quarter on monthly) + 12 policy slots | Personal SKUs |
| E4 | Existing accounts already on a paid plan with no end date | Give each an end date (e.g. 30 days from launch) and tell them | Launch |
| E5 | Is anyone owed the ₹9,990 Founding rate? `advp.a5` promises "locked rate forever" | Honour it for anyone already told; remove the promise for new users | Pricing copy |
| E6 | Advisor signup needs an invite code. Should the Pay button work for people without one? | Keep invite-only for now; Pay shows to signed-in advisors only | Pricing CTA |
| E7 | How long to keep payment records after an account is deleted | 8 years (accounting records rule); confirm with the accountant | Deletion flow |
| E8 | **Security hole today:** any consumer can set their own `individual_profiles.plan='paid'` from the browser (RLS `FOR ALL`, migration 002:34-37), and paid = unlimited checks. Fix now, separately from payments? | **Founder: fix now (2026-10-26).** Written as `migrations/026_entitlement_lockdown.sql` (+ `_down`, + read-only `_check`), dry-run on PGlite: 6/6 attacks blocked, all profile saves still work. Live check run; only the consumer hole was real. **026 RUN on live 2026-10-26** (second attempt; the first rolled back on a missing `agents.phone_number`). V1 to V3 verified. **DONE**; pushed as `ff86b04` on origin/pr-6 | Nothing else; urgent |

## 16. Critique decision log (2026-10-26)

| # | Finding (severity) | Resolution |
|---|---|---|
| 1 | Refund rule beatable: batch unmetered, charge after job, compare race logged, team moves (Critical) | **Fixed**: 6.3 `consumeCheck`, holds, team counter; 6.4 lock + no open holds |
| 2 | Entitlement columns writable from the browser (Critical) | **Fixed**: 6.1 `entitlements` table + column lock-down. Live hole **escalated** E8 |
| 3 | Late seat-add is cheap checks (Critical) | **Escalated** E1 |
| 4 | Agency model did not match `teams` (High) | **Fixed**: 6.5 |
| 5 | No refill/expiry engine; lapsed accounts still spend (High) | **Fixed**: 6.3. Top-ups at lapse **escalated** E2 |
| 6 | Personal plan unlimited vs copy (High) | **Escalated** E3 |
| 7 | Unsafe order status machine (High) | **Fixed**: section 5, 6.2 (PGFetchOrder only, 30-min expiry, rescans, auto-refund) |
| 8 | Refund lifecycle incomplete, no confirmation (High) | **Fixed**: 6.4, section 4 confirmation |
| 9 | Grant race (High) | **Fixed**: 6.2 `FOR UPDATE` + `granted_at IS NULL RETURNING` |
| 10 | Admin app and existing paid accounts (High) | **Fixed**: 6.7, 'annual' naming, OCR period. Existing accounts **escalated** E4 |
| 11 | Claim drift missed (High) | **Fixed**: sections 8 and 9. Founding promise **escalated** E5 |
| 12 | New advisors cannot sign up to pay (Medium) | **Escalated** E6; sign-in round trip **fixed** (section 4) |
| 13 | In-app browsers, link previews (Medium) | **Fixed**: `/pay/return`, links never create orders |
| 14 | `customer_phone` required, many accounts have none (Medium) | **Fixed**: phone step |
| 15 | Conflicts with rules.md (Medium) | **Fixed**: routes stay in `routes.ts`; no new limiter, DB cap of 3 open orders instead. **Accepted**: the webhook skips the existing global limiter (rules.md's "never add rate limiting" is already stale: `index.ts:329` has one) and is registered before `express.json`, with its own error handling and logger |
| 16 | Failure copy untrue, no support links (Medium) | **Fixed**: section 4 copy, tap-to-WhatsApp/call |
| 17 | Receipt numbering, survival on deletion (Medium) | **Fixed**: FY counter with lock, FK SET NULL. Retention **escalated** E7 |
| 18 | Time zones, month ends, jobs after restarts (Medium) | **Fixed**: IST, clamp rule, `job_runs` |
| 19 | Webhook ack too slow (Medium) | **Fixed**: verify, ack, then store |
| 20 | Env prefix check, timeouts, polling, timestamp freshness (Low) | **Fixed**: 6.2, section 4 |
| 21 | "credits" in en/hi strings not caught by guard (Low) | **Fixed**: 6.4 rule + hand check |

Scope is locked. Anything found during the build becomes a new item in section 13 or a new
escalation, not a silent addition.
