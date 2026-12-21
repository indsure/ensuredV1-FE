# Broker tagging, commission sharing and earnings: build plan

- Date: 2026-12-16
- Source: "Agent portal: multi-broker tagging, commission sharing and earnings tracking" (Aniket Bang, 2026-12-16, for review by Deep)
- Tier: **T2** (schema on the shared database, money, partners' personal data, new screens). Full loop.
- Status: **Phase 1 LIVE on beta (section 17). Phases 2 and 3 LIVE on beta 2026-12-16 (section 19):
  051 on the shared database and EC2 spliced 2026-12-16, pushed to pr-6 (beta). NOT on main.**
- Mockups: https://claude.ai/artifact/2oUBuycAsZz3Rzq9JHP1q6 (7 screens, fake names; source in
  `E:/Indsurefi/design/broker-commission-mockups-2026-12-16/`).
- Code read: `origin/pr-6` at db46a18, 2026-12-16.

---

## 0a. Founder answers, 2026-12-16, and what they change

Where this section and a later section disagree, **this section wins**.

**D1 (answered): Earnings is its own tab, driven by rates.** The advisor types their commission %
once per **broker and type of insurance** (a "My rates" grid), plus the usual part a POSP and a
partner agent get. Every policy's commission is worked out from its premium on book and that rate,
and **any one policy can be changed by hand** (founder: "a mix of A and C"). Money in and out is
still tracked as in Aniket's spec (received, still to come, late, owed to partners).
- Commission on a policy = premium on book x rate for (its broker, its type), unless the advisor
  changed that policy. Rows in the grid: each pinned broker, "Direct (no broker)", and "Any other
  broker" (used when a policy's broker has no row of its own).
- A policy with no matching rate, or no premium on book, is **not counted** and is listed as "needs
  a rate" (Claims Ledger: no guessed numbers).
- Saving new rates recomputes every policy that (a) was not changed by hand and (b) has no money
  recorded yet. The rest keep their amount; the save screen says how many of each before saving.
- Sharing defaults (POSP %, partner agent %, who the broker usually pays, days until money is
  expected) live with the rates and fill in on each new shared policy; all changeable per policy.
- New tables: `commission_rates` (`agent_id`, `broker_id` null for the Direct / Any-other rows,
  `row_kind ('broker','direct','any_other')`, `insurance_type`, `pct numeric(5,2)`, unique per
  advisor + row + type) and `commission_settings` (`agent_id` pk, `posp_pct`, `partner_pct`,
  `default_payer ('me','partner')`, `expected_days smallint default 45`). Both server-only, both
  in account export and delete.
- `policy_commissions` gains `source ('rate','hand')`; `entered_as` becomes `('rate','percent',
  'amount')`. A `source = 'rate'` row is rebuilt by the server when rates change (rule above).
- The policy page shows where the number came from: "15% of ₹56,000. Your Sahyog Health rate.",
  with "Change for this policy".

**D2 (answered): net only.** The rate is what reaches the advisor's bank. **No TDS field anywhere**:
`commission_payments.tds` is dropped, "TDS cut" cards and the bulk TDS % are dropped, and a line is
settled when payments add up to its amount.

**D4 (answered): all paid.** Broker tagging, commission and Earnings are all paid features, as
today's rule says (`entitlement.ts`). Consequences: the "Sold through" field and the bulk "set
broker" screen show only to paid advisors; Free advisors' policies stay "Not set" and are not
asked; the 95% "broker set" metric is measured on paid advisors' policies only; every new endpoint
answers `NEEDS_UPGRADE` to a limited Free advisor.

**D3 follows from D1:** "days until money is expected" is a per-advisor setting on My rates
(default 45), changeable per line.

**Still open (defaults used unless changed):** D5 (now moot: net only), D7 life year 2+, D8 month
anchor, D9 menu place (mockup shows "Earnings" as its own item after Life), D10 to D16 as in
section 14.

---

## 0. Ground rules

**No AI, all manual** (founder, 2026-12-16):
- Every value is typed or picked by the advisor (or by Ops for the broker list). Nothing is filled
  in for them, not even "same broker as last year" without a tap.
- No Gemini, no OCR, no reading the broker off a policy PDF, no reading broker or insurer
  statements, no suggestions from a model, no auto-matching.
- All totals are plain arithmetic on the server, in one shared module, in whole paise, with tests.
- No money moves through IndSure. Nothing touches Cashfree. We only record what the advisor says.
- The existing upload reading (`/api/agent/analyze`) does not fill any new field.

**One backend serves prod and beta.** `api.indsure.in` (the EC2 box) answers both indsure.in and
beta.indsure.in (`docs/plans/2026-09-08-effective-cover-single-event.md:125`). So every server
change in every phase is live for prod users the moment it is deployed, and every migration runs
on the one shared database. Prod's portal (`main`) will not have the new screens, so:
- no server rule may refuse a request that prod's portal sends today;
- every new endpoint is gated on the server by the pilot list (section 9), not only hidden in the
  page.

---

## 1. Goal

An advisor can record, for each policy, which broker it was sold through, who they shared the
commission with and on what terms, and every payment in or out; and can then see what they
earned, what has come in, what is still to come or late, and what they still owe partners.

---

## 2. What the code has today

| Fact | Where |
|---|---|
| A policy is a row in `clients` (misnomer; people are in `customers`). | baseline migration `:888` |
| **Three** live ways a policy row is created: portal or WhatsApp upload (`POST /api/agent/analyze`, one call per file, the bot uses the same path), hand-typed policy (`POST /api/agent/policies/manual`), and a won lead's policies carried into the book. `/api/agent/add-client` is retired (410). | `routes.ts:4745`, `AgentUploads.tsx:350`, `whatsapp-bot/src/engine.ts:296`; `bookStore.ts:199`; `bookStore.ts:372`; `routes.ts:2336-2344` |
| LIC policies are not in `clients`; `lic_paid_rows.commission` already holds LIC's real commission per policy. | migration 043 |
| No other commission is stored anywhere. | grep on pr-6 |
| RLS "Agent: own clients" lets the browser write any column of its own policy rows (the policy page writes `agent_notes` directly). A server route alone cannot guarantee a change log. | baseline `:3525`; `PolicyDetail.tsx:366,384`; `lib/customers.ts:144` |
| `access_audit_log` has no old or new value. Admin requests carry a per-person id (`req.adminUserId`). | `routes.ts:1303`, `routes.ts:1331` |
| Server-only table pattern: RLS on, `REVOKE ALL FROM anon, authenticated`. | migrations 043, 045 |
| Policy delete goes through the server (`DELETE /api/agent/policies/:id`), which removes stored files named `<clientId>-...`. Only the playground deletes from the browser. | `lib/policyDelete.ts:18`, `routes.ts:4470-4492` |
| Free plan = 3 health checks + 20 scans; **everything else is paid**. Needs Attention (`/agent/my-queue`) is paid-only. Hand-typed policy is paid. | `lib/entitlement.ts:4`, `AgentLayout.tsx:21`, `bookRoutes.ts:64` |
| The playground fakes server endpoints; its seed keys are table names. | `lib/playground/mockClient.ts:715`, `registry.ts` |
| Account export and delete walk a fixed list; a test pins 29 tables and the delete order. | `services/accountData.ts:39-70`, `tests/accountData.test.ts:31,52-71` |
| CI applies `supabase/migrations/`; each numbered migration gets a dated copy there. | `.github/workflows/ci.yml:89-95`, `supabase/migrations/20261214000000_advisor_prompt.sql` |
| Agency owners can read members' customers, policies, leads and claims, nothing else. Team routes select named columns, so new columns do not leak. | `en.json:2515` (`consent_read`), `teamRoutes.ts:386` |
| No bulk selection on the policy list. Life and term have their own list. | `PoliciesNew.tsx`, `LifePolicies.tsx` |
| Signup promises "Commission tracking across all insurers in one place (coming soon)". | `en.json:1837`, `SignupStep2.tsx:485` |
| IRDAI broker register: 841 rows (name, registration no., category), fetched by `E:/Indsurefi/leadgen/scrape.mjs`. Legal names are not always the names advisors use. | memory 2026-07-20 |
| Next free migration number: **050** (046 bills, 047 LIC bonds, 048 advisor prompt, 049 family portal on a branch). Re-check at build time. | `git log --all -- migrations/` |
| i18n top-level names `broker`, `comm`, `earn`, `partners` are free. | `en.json` |

---

## 3. Where the spec does not fit, and what this plan does instead

**G1. Earnings has no source data for most cards.** The spec stores money only on a partner line,
so an unshared policy has no commission figure and money from the broker has nowhere to go.
**Fix:** one optional **commission record** per policy (total, who gets the broker payout, when
money is expected), with money lines hung off it, including a "from the broker" line. Needs D1.

**G2. "Share" is ambiguous on a receivable line.** **Fix:** the advisor always types the
**partner's part**, and answers "Who gets the commission from the broker?" (Me, or one partner).
The server works out the lines (section 5). The advisor never types a direction.

**G3. "Broker is mandatory" can be enforced on two of the three ways in, not all.**
**Fix:** required on the hand-typed form and on the **portal upload form** (one required choice for
the batch: a broker, Direct, Other, or "Different for each, I will set them later"). WhatsApp
uploads and lead carry-over land as "Not set". The server never refuses a missing broker (prod's
portal does not send one). Not set shows on the policy page, as a banner on the policy list (free
screen, unlike Needs Attention), as a filter, and on a bulk "set broker" screen. The 95% target
is then reachable only if WhatsApp uploads are a small share; see D14.

**G4. A change log cannot rely on server routes.** **Fix:** broker fields on `clients` are logged
by **database triggers**; commission tables are **server-only** and the server logs in the same
transaction.

**G5. "Recalculated nightly" adds a job that can stop silently.** **Fix:** status is **worked out
when read** (payments, expected date, today in India time). Only write-offs are stored.

**G6. LIC policies are outside `clients`.** LIC sheet policies show "Direct (LIC agency)" with no
picker. LIC commission is **not** counted in v1; the Earnings page says "LIC commission not
included yet" (D13).

**G7. Brokers pay many policies in one transfer.** **Fix:** bulk "Mark received" (with a TDS %) is
the main way to record broker money, with an Undo.

**G8. Life commission repeats every premium year.** v1 = one commission per policy row (D7).

**G9. Words.** "Receivable / Payable / collab / ageing" become "Money to come / Money to give /
Partner agent / How late". Every string in English and Hindi.

**G10. Eight cards is too many on a phone.** Three big cards on top (My earnings, Still to come
with the late part in red, I still owe partners), the other six smaller below.

**G11. "Support tickets down 30%" has no source** (no ticket system tags this). D10.

---

## 4. Data model

Money is stored as `numeric(12,2)` rupees and **computed in whole paise**. Percent `numeric(5,2)`.
Every advisor table has `agent_id uuid NOT NULL REFERENCES agents(id) ON DELETE CASCADE`.
Each migration has `_check.sql`, `_down.sql`, and a dated copy in `supabase/migrations/`.

### Phase 1: `050_broker_tagging.sql`

**`brokers`** (Ops-owned list, server-only): `id`, `name` (as advisors say it), `legal_name`,
`irdai_reg_no unique` (null if Ops-added), `category`, `aliases text[]` (searched, never shown as
the name), `active bool`, `source ('irdai','ops')`, `created_at`, `updated_at`. Never deleted, only
made inactive.

**`agent_broker_pins`** (server-only): `agent_id`, `broker_id`, `created_at`; key both.

**`clients` gets four nullable columns:** `sold_via ('broker','direct','other')` (null = Not set),
`broker_id references brokers(id) on delete restrict`, `broker_other_name` (max 120),
`broker_ref` (max 60). CHECK: `broker_id` set exactly when `sold_via = 'broker'`;
`broker_other_name` non-blank exactly when `sold_via = 'other'`.

**`policy_change_log`** (server-only): `id bigserial`, `agent_id` (cascade with the account),
`client_id references clients(id) on delete set null`, `policy_label text` (holder name + policy
number at the time, so the history still reads after a policy is deleted), `area` (`broker`,
`commission`, `line`, `payment`, `partner`), `action` (`set`, `change`, `add`, `remove`,
`write_off`, `undo_write_off`, `undo_bulk`), `old_value jsonb`, `new_value jsonb`, `actor_kind`
(`advisor`, `ops`, `system`), `actor_id uuid`, `bulk_id uuid`, `at`.

**Triggers on `clients`** (one function, `SECURITY DEFINER`, `SET search_path = public, pg_temp`):
- `clients_broker_log_ins`: `AFTER INSERT ... FOR EACH ROW WHEN (NEW.sold_via IS NOT NULL)`
- `clients_broker_log_upd`: `AFTER UPDATE OF sold_via, broker_id, broker_other_name, broker_ref
  ... WHEN (OLD.sold_via, OLD.broker_id, OLD.broker_other_name, OLD.broker_ref) IS DISTINCT FROM
  (NEW.sold_via, NEW.broker_id, NEW.broker_other_name, NEW.broker_ref)`
- Actor id = `coalesce(auth.uid(), nullif(current_setting('indsure.actor_id', true), '')::uuid,
  NEW.agent_id)`; kind = `coalesce(nullif(current_setting('indsure.actor_kind', true), ''),
  'advisor')`. The empty-string guard matters: on a pooled connection a used setting reads `''`,
  and `''::uuid` would abort the write.
- Every server write of these columns runs inside `runTx` and sets both values with
  `set_config(..., true)`, including the analyze insert.
- `_check.sql` proves: a write with the settings, a write without them, an update that does not
  touch the four columns (no log row), and that a prod-shaped insert with `sold_via` null logs
  nothing.

### Phase 2: `051_commission_sharing.sql` (written only after D1, D2, D4)

All server-only.

**`commission_partners`** (personal data): `id`, `agent_id`, `name`, `kind ('posp','agent')`,
`phone`, `email`, `code`, `note`, `archived_at`, timestamps.

**`policy_commissions`** (one per policy, optional): `client_id pk references clients on delete
cascade`, `agent_id`, `total` (> 0), `entered_as ('amount','percent')`, `percent`,
`premium_used` (frozen at save), `holder_partner_id references commission_partners` (null = me),
`earned_on date`, `note`, `updated_at` (used to refuse a stale second save), `created_at`.

**`commission_lines`** (made by the server): `id`, `client_id references policy_commissions on
delete cascade`, `agent_id`, `counterparty ('broker','partner')`, `partner_id references
commission_partners on delete restrict`, `direction ('in','out')`, `part_type`, `part_value`,
`amount` (>= 0), `expected_date`, `written_off_at`, `note`, timestamps.

**`commission_payments`**: `id`, `line_id references commission_lines on delete restrict`,
`agent_id`, `amount` (> 0), `tds` (>= 0), `paid_on`, `mode ('upi','bank','cheque','cash','other')`,
`reference`, `note`, `bulk_id`, `created_at`.

The restricts mean nothing can silently delete a payment: a line with payments cannot be removed,
and a policy with payments is deleted only through the server route that removes them on purpose
(section 7).

Spec entities map as: Broker = `brokers`; Partner = `commission_partners`; Commission share =
`commission_lines` (plus `policy_commissions`, G1); Share payment = `commission_payments`.

---

## 5. The money rules (`shared/commission.ts`, pure functions, unit tested)

**What the advisor types for one policy:** total commission **T** (₹, or % of the premium on book,
shown in ₹ before saving); who gets the broker payout (**Me** or one partner **H**); partners and
each one's part (% of T or ₹); one expected date, which each line can then change.

**Rules (all in paise):**
1. A % part = `floor(T x pct / 100)` paise; a ₹ part as typed. Every part > 0.
   Valid only if (sum of % parts) <= 100 **and** (sum of all parts in paise) <= T.
   Flooring means a 50/50 split of ₹1,851.75 gives 925.87 each and the leftover paisa is the
   advisor's: an exact 100% split always saves.
2. **My share = T - sum of parts.**
3. Lines: if Me, one **in** line from the broker for T and one **out** line per partner. If H, one
   **in** line from H for T - H's part, and one **out** line to every other partner (v1: the
   advisor pays the others; D15).
4. Identity, tested: **My share = sum(in amounts) - sum(out amounts)**, per policy.
5. Source of a policy's earnings: **Own** (no partners), **Via POSPs** (POSPs only), **Via partner
   agents** (agents only), **Shared with both** (shown only when there are any). Own + POSPs +
   agents + both = My earnings, always.

**Status of a line**, read time, India date: settled = sum of (amount + TDS); balance = amount -
settled. Order: **Written off** (in) / **Not payable** (out) > **Received / Paid** (balance <= 0)
> **Late** (expected date before today) > **Part received / Part paid** > **Not due yet**.
A late part-paid line reads "Late, ₹X of ₹Y came in". How late: 0 to 30, 31 to 60, 61 to 90,
over 90 days.

**Guards:**
- A payment above the balance is refused (₹1 slack). To accept more, raise the agreed amount.
- Saving the commission block: a line is "the same line" only if counterparty, partner and
  direction all match. The server refuses any save that would remove or flip a line that has
  payments, cut a line below what is settled, or **change the holder while any line has payments**.
- Removing the whole commission record is refused while it has payments.
- Write off works both ways: "Written off" (money to come that will not come) and "Not payable"
  (money to give that the partner let go). Undo is always allowed. Both logged.
- A partner with lines can be archived, never deleted.
- A second tab saving over a newer version is refused ("Someone changed this. Reload.").

**What each card means** (so every number adds up):
- **My earnings** = sum(in) - sum(out), agreed amounts.
- Money to come (in lines): **Received** (cash) + **TDS cut** + **Not due yet** + **Late** +
  **Written off** = sum of in amounts.
- Money to give (out lines): **Paid** + **TDS cut** + **I still owe** + **Not payable** = sum of
  out amounts.

**Filters (fixes the "-₹3,000 earnings" trap):** period, broker, policy type, partner and partner
type pick **whole policies** (every line of a matching policy), so My earnings stays a real share.
Status and "to come / to give" only narrow the money cards and the list. Period = the policy's
`earned_on` (business month; default the policy start date by the `lib/home.ts` date rules, else
the day entered) (D8). The payments tab has its own "date paid" filter that does not feed the
cards.

---

## 6. Phase 1: broker on a policy

1. **`BrokerPicker`**: search over name, aliases and IRDAI number; "My brokers" (pinned, star to
   pin) first; then **Direct (no broker)**; then **Other / not listed** (text box); then the rest.
   Rows at least 44px, 16px text, Hindi. Inactive brokers are not offered but still display on
   policies that have them.
2. **Hand-typed policy** (`AddPolicy.tsx`): "Sold through" required in the form; optional
   "Broker's policy / reference no.". The server stores it when sent and **never refuses a missing
   one** (prod's portal does not send it).
3. **Portal upload** (`AgentUploads.tsx`): one required choice for the batch (a broker, Direct,
   Other, or "Different for each, I will set them later"), sent with each `/api/agent/analyze`
   call. The last answer is remembered on the page for the next batch, but shown, not hidden.
4. **WhatsApp uploads, lead carry-over**: land as Not set. No bot change in v1.
5. **Renewal link** (`linkRenewal`): if the new policy is Not set, the page asks "Same broker as
   last year: X?" with a one-tap Yes. Nothing is copied without the tap.
6. **Policy page** (`PolicyDetail.tsx`): "Sold through" row with Edit; amber "Add who this was sold
   through" when Not set; "Changes" opens the history.
7. **"Set broker for old policies"** (`/agent/policies/brokers`): only Not set policies, grouped by
   insurer, tick boxes and "tick all from this insurer", one picker, Save. After saving, an
   **Undo** (uses the bulk id in the log) for the rest of the visit.
8. **Policy lists** (`PoliciesNew.tsx`, `LifePolicies.tsx`): a "N policies have no broker, set them
   now" banner; Broker filter (a broker, Direct, Other, Not set) in the URL; Broker column in
   table view; broker on cards.
9. **Group by broker** (spec Feature 1, point 7): a "By broker" table on the policy overview:
   policies and premium on book per broker, each row opening the filtered list.
10. **Excel export** (`lib/exportPolicies.ts`): "Sold through" and "Broker ref"; follows the filter.

**Admin app (Ops):** `admin-app/src/app/brokers/page.tsx`: search, add, rename, aliases, make
inactive; and a read-only "Other names advisors typed" list (text and how many policies), so Ops
knows what to add. Ops does **not** rewrite advisors' policies; once a broker is added, the
advisor sees "X is now in the list" on that policy and picks it with one tap.

**Seed:** a script turns the IRDAI register into `migrations/050_broker_seed.sql` (name, legal
name, registration no., category; **no** officer names, emails or phones). The SQL is posted in
chat and run by the founder. Aliases for the brands advisors say are added by Ops, each checked
against its IRDAI number.

**Endpoints** (`services/brokerRoutes.ts`): `GET /api/brokers` (all, with `active`, plus the
caller's pins); `POST`/`DELETE /api/agent/broker-pins/:brokerId`; `PATCH
/api/agent/policies/:id/broker`; `POST /api/agent/policies/broker-bulk` (max 500, all the
caller's) and `.../broker-bulk/:bulkId/undo`; `GET /api/agent/policies/:id/history`; admin
`/api/admin/brokers` and `/api/admin/brokers/others`.

---

## 7. Phase 2: commission on a policy

**Policy page, "Commission" card.** "Add commission" opens one screen: total (₹ or % of premium,
worked-out ₹ shown); who gets it from the broker; partners and their parts ([+ Add partner]: pick,
or new with name, POSP or partner agent, phone); when the money should come (per line, editable);
a summary before Save ("Total ₹10,000. Ramesh (POSP) ₹3,000. Your share ₹7,000."). Leaving with
unsaved changes asks first (nothing is kept in browser storage: partner details are personal
data).

After saving: each money line with its status; "Record payment" (amount, TDS cut, date, mode,
reference, note); payments under it, each removable with a real confirmation; Write off / Not
payable and Undo; "Changes".

**My partners** (`/agent/partners`, under People): Call (`tel:`) and WhatsApp (`wa.me`) on every
phone; add, edit, archive, bring back.

**Money list** (`/agent/earnings`, first version): every line, filters, and bulk **"Mark
received"** (date, mode, reference, and a TDS % that splits each balance into cash and TDS) with
**Undo** (removes the payments with that bulk id, after a confirmation).

**Policy delete with commission:** `DELETE /api/agent/policies/:id` refuses with a clear reason if
the policy has commission payments, unless the request says `remove_commission: true`; the portal
shows a second confirmation listing the payments. The log keeps the history (`set null` +
`policy_label`). The playground's fake delete also removes the seeded commission rows.

**Agreement proof (Phase 2b, optional):** stored as `<clientId>-proof-...` in the private policy
bucket so today's delete route removes it. Text note ships first.

**Endpoints** (`services/commissionRoutes.ts`; every write in `runTx` with its log row):
partners CRUD + archive; `GET`/`PUT`/`DELETE /api/agent/policies/:id/commission`; payments add and
remove; write-off and undo; `receive-bulk` and its undo; `GET /api/agent/commission-lines`.

---

## 8. Phase 3: Earnings page

On `/agent/earnings`, above the money list:
- Period: This month, Last month, This financial year (April to March), Custom. Filters as in
  section 5, kept in the URL.
- **Big cards:** My earnings; Still to come (late part in red); I still owe partners.
  **Smaller:** Own; Via POSPs; Via partner agents; Shared with both (if any); Received; TDS cut;
  Late; Written off.
- **Charts** (simple bars, each with a plain table under it): earnings by source by month; money
  to come by month (received / not due / late); by broker (top 10 + others); how late.
- Every card, bar and row opens the filtered list.
- **Partners tab:** one row per partner (policies, agreed, received, still to come, late, I owe);
  a row opens their policies and payments, with Call and WhatsApp buttons.
- **Export:** Excel of the filtered lines + a summary sheet; PDF = print layout of the page.
- **Server:** `GET /api/agent/earnings` builds cards, charts and lines in **one** `summarise()`
  call over the same filtered lines.
- A line under the cards: "LIC commission not included yet" (until D13 changes it).
- **Signup copy:** when live for everyone, reword `signup2.benefit_2` / `_sub` to what shipped
  (manual records), and drop "coming soon".

---

## 9. Rollout and pilot

- **Pilot gate:** `COMMISSION_PILOT_AGENT_IDS` on EC2 (added to `.env.example` so
  `checks/env-contract.mjs` passes) and `GET /api/agent/features`. The **server** refuses the new
  endpoints for advisors outside the list; the portal hides the screens. Playground: always on,
  sample data clearly fake.
- Phase 1 can open to everyone after the pilot. Phases 2 and 3 pilot first.
- Before promising "20 to 30 high-volume advisors", count them:
  `SELECT agent_id, count(*) FROM clients GROUP BY agent_id HAVING count(*) >= 50 ORDER BY 2 DESC;`
- **Release order per phase:** SQL posted in chat, founder runs it on the shared database
  (additive only), `_check.sql` passes; backend spliced onto EC2 after a hash check (live for prod
  users too, so every route must work for a portal that does not know the feature); `npm run
  build`, `npm run guard`, tests; push pr-6 (beta), CI green; pilot. `main` only on a separate
  founder go.

---

## 10. Claims Ledger

| Claim shown | Source of truth |
|---|---|
| Broker names, IRDAI numbers | IRDAI register seed, then Ops edits |
| "N policies have no broker" | `count(*) FROM clients WHERE agent_id = $1 AND sold_via IS NULL` |
| "Total / Your share" on a policy | `shared/commission.ts` over `policy_commissions` + parts |
| Line status, "how late" | `shared/commission.ts`, payments + expected date + India date |
| Every card and chart | one `summarise()` over the lines the list shows |
| Received / TDS cut | sums of `commission_payments.amount` / `.tds` on in lines |
| "Changes" history | `policy_change_log` |
| "LIC commission not included yet" | true while Earnings does not read `lic_paid_rows` |
| Signup "commission tracking" | stays "coming soon" until Phase 3 is live for all |

---

## 11. Blast radius

- `services/accountData.ts` + `tests/accountData.test.ts` (29 tables becomes 35): add
  `agent_broker_pins`, `policy_change_log`, `commission_payments`, `commission_lines`,
  `policy_commissions`, `commission_partners` **in that delete order** (children before parents,
  because of the restricts).
- `PrivacyPolicy.tsx`: what we hold (section at lines 23-53), purpose (104), retention (151-153):
  add partners' names, phones and emails entered by advisors, and the change log kept until the
  account is deleted.
- `supabase/migrations/20261216xxxxxx_*.sql` copies for CI.
- Playground: fakes for every endpoint, seed, fake delete.
- Team owner: no change; broker, commission and earnings are not shown (consent covers four things,
  team routes select named columns).
- `/docs` help pages and `docs/content.ts`; policy page screenshots go stale.
- Home plan note "Commission is not stored" and Business note "we store no receipts or commission"
  get updated when Phase 2 ships.
- `en.json`, `hi.json` (stored LF): namespaces `broker`, `comm`, `earn`, `partners`.
- `exportPolicies.ts`; policy and life list filters; policy delete route and its confirmation.

---

## 12. Unhappy paths

- Refresh or Back in the commission form (one PUT, nothing half-saved; leaving asks first).
- Two tabs saving the same policy (second save refused).
- Double tap on "Record payment" (button off while saving; identical payment on the same line
  within 10 seconds refused).
- Premium changes after a % commission was saved (money does not move; shows "from premium ₹X").
- Partner archived with open lines; broker made inactive by Ops.
- Policy deleted with and without payments.
- Free plan advisor on a paid screen (upgrade screen); advisor outside the pilot (server refuses,
  page hides).
- Empty states: no pins, no partners, no commission, no payments.
- 375px width; Hindi longer than English.
- Slow network on bulk actions (one request, one result message, Undo).
- Prod portal (no new fields) using the same server: manual add, upload, renewal and delete still
  work exactly as today.

---

## 13. Reversibility

- Broker change: logged; history shows the old value. Bulk set: Undo.
- Payment removed: confirmation, logged. Bulk mark received: Undo with confirmation.
- Write off / Not payable: Undo.
- Commission record removed: only with no payments; logged.
- Partner: archive and bring back.
- Policy with payments deleted: second confirmation; history kept.
- Every migration has `_down.sql`.

---

## 14. Founder decisions

**Answered 2026-12-16 (see section 0a):** D1 = Earnings tab driven by a rates grid per broker and
type, changeable per policy, money in and out tracked; D2 = net only, no TDS; D4 = all paid.

**Needs a yes; the default is used if no answer.**

| # | Decision | Default |
|---|---|---|
| D3 | When money is expected by default | 45 days after policy start; editable per line. (No per-advisor setting in v1.) |
| D5 | GST/TDS on payouts to partners | Record only (same "TDS cut" field). No GST maths. |
| D7 | Life policies, premium year 2 onward | v1: one commission per policy. Yearly lines later. |
| D8 | Which date puts money in a month | The policy's business month for all cards; payments tab can filter by date paid. |
| D9 | Menu place | Own menu item "Earnings" after Policies. No Home tile in v1. |
| D10 | "Support tickets down 30%" | Drop (no source). Keep the other three metrics (SQL counts, Mixpanel page view). |
| D11 | Ops reading advisors' commission logs (spec: "audit edits to splits") | Ops sees the broker list and typed "Other" names only; the advisor sees their own log and gets it in their data export. |
| D12 | Partner reminders | v2, as the spec says. |
| D13 | LIC commission in Earnings | Not in v1, labelled on the page. Next step after Phase 3. |
| D14 | 95% "broker set" target | Measured on hand-typed and portal uploads only; WhatsApp uploads reported separately. |
| D15 | When a partner holds the payout, who pays other partners | The advisor (v1). |
| D16 | Spec open questions the plan reads from the spec body: advisors cannot add brokers (they use Other); a policy can have a POSP and a partner agent together; partners cannot see or confirm splits in v1 (partner login is v2) | As stated. |

Settled by the code, not a decision: agency owners do not see members' commission or earnings
(`consent_read`, `en.json:2515`).

---

## 15. Files (expected)

- Migrations: `050_broker_tagging{,_check,_down}.sql`, `050_broker_seed.sql`,
  `051_commission_sharing{,_check,_down}.sql`, and their `supabase/migrations/` copies.
- Server: `services/brokerRoutes.ts`, `services/commissionRoutes.ts`, `services/bookStore.ts`
  (manual add stores the broker; renewal reads the old broker for the prompt), `routes.ts`
  (analyze accepts `sold_via` inside `runTx`; policy delete; registration; features endpoint),
  `services/accountData.ts`, admin broker routes, `.env.example`.
- Shared: `shared/commission.ts` (+ tests), `shared/brokers.ts`.
- Portal: `components/agent/BrokerPicker.tsx`, `components/agent/CommissionCard.tsx`,
  `AddPolicy.tsx`, `AgentUploads.tsx`, `PolicyDetail.tsx`, `PoliciesNew.tsx`, `LifePolicies.tsx`,
  new `SetBrokers.tsx`, `Partners.tsx`, `Earnings.tsx`, `lib/exportPolicies.ts`, `lib/brokers.ts`,
  `lib/commission.ts`, `lib/policyDelete.ts`, `AgentLayout.tsx`, `App.tsx`, `lazyRoutes.ts`,
  `PrivacyPolicy.tsx`, `en.json`, `hi.json`, playground mock + seed.
- Admin: `admin-app/src/app/brokers/page.tsx`.
- Tests: every rule in section 5 (mixed % and ₹, holder = partner, flooring, refusals, holder
  change with payments), status by date, cards = sums under random filters with the whole-policy
  rule, both triggers (with and without settings, empty-string setting), account delete order,
  policy delete with payments, prod-shaped requests still accepted.

---

## 16. Critic log and decisions (Finalize)

Independent critic, 2026-12-16, read the plan, the spec and `origin/pr-6`. The builder checked the
critic's key evidence before acting (one backend for prod and beta, add-client 410, server-side
policy delete, Needs Attention paid-only, account test pins 29, consent text).

| # | Finding | Outcome |
|---|---|---|
| 1 | Blocker: the backend serves prod too; a required broker on the server breaks prod's manual add; renewal copy acts on prod rows | **Fixed**: section 0; server never refuses a missing broker; pilot gate on the server; renewal is a one-tap prompt |
| 2 | Blocker: one trigger cannot use OLD on INSERT; actor null outside a transaction; `''::uuid` aborts writes; no actor kind; no search_path | **Fixed**: two triggers, `nullif` + `agent_id` fallback, actor kind setting, `runTx` for all server writes, pinned search_path, check script cases |
| 3 | Blocker: partner and status filters make "My earnings" meaningless; mixed policies misfiled | **Fixed**: whole-policy filter rule; "Shared with both" bucket; date-paid filter kept off the cards |
| 4 | Major: holder change flips or deletes lines with payments | **Fixed**: line identity = counterparty + partner + direction; holder change refused with payments; payments `on delete restrict` |
| 5 | Major: no write-off on money to give; write-offs and TDS not in the card maths; bulk ignored TDS; rounding refused a 100% split | **Fixed**: "Not payable"; card identities; TDS % on bulk; paise with flooring |
| 6 | Major: delete fact wrong; cascade wiped payments and history; proof files not removed | **Fixed**: fact corrected; delete refuses without `remove_commission`; log `set null` + label; proof file naming; playground delete |
| 7 | Major: `/api/agent/add-client` is retired | **Fixed**: three live paths |
| 8 | Major: upload is a form; "no broker" prompt unreachable on Free; 95% target not reachable | **Fixed**: required choice on upload; banner on the policy list; D14 |
| 9 | Major: decisions guessed; D4 conflicts with the pricing rule; items missing; D6 already settled | **Fixed**: D1, D2, D4 block Phase 2 SQL; D13 to D16 added; D6 moved to "settled by code" |
| 10 | Major: privacy policy, CI migration copies, env contract, account test order, team files, D3 column, seed run by script | **Fixed**: all in sections 9, 11, 15; team screens unchanged; D3 has no per-advisor setting; seed is posted SQL |
| 11 | Minor: no Undo on bulk; Ops merge rewrites advisor rows; Home tile and reminder over-build | **Fixed**: Undo on both bulks; Ops merge cut; Home tile and reminder cut |
| 12 | Minor: inactive brokers vanish; form lost on refresh; "group by broker" dropped; one expected date only; card count | **Fixed**: `GET /api/brokers` returns all; leave-page warning; "By broker" table; per-line dates; counts corrected |

**Scope locked** at this version. Anything new becomes a new item, not a silent addition.

## 17. Build log: Phase 1 (broker tagging), 2026-12-16

Worktree `E:\Indsurefi\worktrees\_wtbroker`, branch `feat/broker-tagging-2026-12-16` from pr-6
b24b3a0. Nothing committed, pushed, deployed or run on the shared database.

**Built**
- Migration 050 (`migrations/050_broker_tagging.sql` + `_check.sql` + `_down.sql`, CI copy in
  `supabase/migrations/20261216000000_broker_tagging.sql`) and the IRDAI seed
  (`migrations/050_broker_seed.sql`, 874 brokers, made by `scripts/brokers/build-broker-seed.mjs`).
- Server: `lib/brokerFeature.ts` (pilot gate, paid only, off until 050 has run),
  `services/brokerStore.ts` + `services/brokerRoutes.ts` (list, stars, one policy, history,
  not-set list, bulk set, undo). Manual add and upload store the broker only when the feature is
  on; otherwise they run exactly today's INSERT. Account export and delete include the two new
  advisor tables. Counts and the not-set list cover finished policies only.
- Portal: broker picker (search, stars, Direct, Other, "later" on uploads), Add policy, upload
  batch, policy page card with history and "same broker as last year?", "Set the broker on old
  policies" page with Undo, banner, "Sold through" filter, broker on Policies rows (table and
  phone cards) and Life rows, two Excel columns on both exports, English + Hindi, playground
  fakes (made-up broker names, checked against the register). Feature and list caches are tied
  to the signed-in advisor (or the demo).
- Admin app: `/brokers` page (search, add, edit, other names, inactive, "Other names advisors
  typed"), behind the existing admin sign-in.
- Privacy page: change history row in the retention table.
- Local launcher turns the pilot on for the fake-data stack.

**Changed while testing**
- "policy bazaar" found nothing (the register spells it "Policybazaar"): the typed words run
  together now match the start of a word of the name, so "sura" still finds only Suraksha.
- Other was hidden while searching although the no-match message pointed to it: it now shows
  under the results and keeps the typed text as the name.
- Counts and the not-set list included uploads still reading or failed (112 vs 108).
- Policy page Change opens the list in one tap; the repeated "Sold through" label is gone.
- The set-brokers address said "Every policy has a broker" when the feature was off.
- The admin endpoints first planned on the API server were dropped: the admin app writes with its
  own service key like its other pages.

**Checked**
- `npm test` 1091 tests, 0 fail (brokerStore 18). `npm run check`, `npm run guard`,
  `npm run check:env`, `npm run build` (portal + SSR + prerender), admin `tsc` all clean. The two
  portal type errors in `features/wa-demo` and `whatsapp-bot/src/shared` were there before.
- Local database: 050 up, check SQL 14/14, down, up again, seed twice. A browser-style write as
  the advisor is logged with actor advisor; the browser roles cannot read the log or broker tables.
- Local browser, pilot on: bulk set 18 then Undo with one changed in between (17 undone, 1 kept);
  policy page change, history and "same as last year"; Add form with broker and ref; upload form
  refuses with nothing picked, then with a broker and with "later"; Life list; phone width and
  Hindi; playground; admin add and make inactive; admin pages and writes refuse without sign-in.
- Pilot off: no banner, filter, card, picker or Life line, no broker requests, upload starts with
  no picker. 050 taken out with the pilot on: feature off, upload and manual add still save,
  admin page says 050 is needed. Then 050 + seed re-applied; test rows removed (local: 113
  policies, none tagged, empty log, no stars).
- Not run: an old server answering 404 for `/api/agent/features` (code treats any failure as off);
  an Excel file opened (columns are added only when the feature is on).

**Waiting for the founder**
- Run 050 + seed + check on the shared database.
- Deploy the backend to EC2 (splice) before the portal goes out, then set
  `COMMISSION_PILOT_AGENT_IDS`.
- Commit and push.

## 18. Phase 2 design: rates, commission, partners, money, Earnings (2026-12-16, for the critic)

Founder: "start Phase 2 commission and earnings" (Phase 2 + Phase 3 of this plan, one build).
Built on Phase 1 as shipped (pr-6 3556cef, EC2, 050 on the shared database, pilot `*` = every
paid advisor). **This section replaces sections 4 (Phase 2), 5, 7 and 8 where they differ.**
Section 0a still wins over everything.

### 18.1 Model: worked out when read, stored only when the advisor acts

The commission on a policy is never written by a batch. It is worked out on every read by one
pure module, `shared/commission.ts`, from:
- the policy's **premium for commission** (18.2), type, start date, and sold-through (050 columns);
- the advisor's **rates** and **settings**;
- the policy's **commission record**, if the advisor ever touched this policy's commission;
- its **partner shares**, **payments** and **write-offs**.

So "saving rates recomputes every policy not changed by hand and with no money" (0a) is automatic:
a policy that follows the rate and has no payments simply reads the new rate next time. There is
no rebuild step that can half-run.

**Freezing.** The first payment recorded on any line of a policy stores, in the same transaction,
`frozen_total_paise` and `frozen_premium_paise` on its record (creating the record, basis `rate`,
if there was none). From then on that policy's total no longer follows rates or premium edits.
The rates screen counts, before saving: policies that follow the rate, policies changed by hand
(keep their own), policies with money recorded (keep today's amount), and policies that will have
**no rate** (not counted, listed as "needs a rate").

### 18.2 The base: premium for commission

`shared/premiumForCommission.ts` (moved out of `frontend/client/src/lib/business.ts` `toMoney().book`,
which then calls it, so Home and Earnings can never disagree): the premium **printed on the
policy** for one policy period. Yearly products: the yearly figure. Travel, marine, CAR and single
premium: the printed amount. Life and term: the yearly premium (first year only, D7). Missing,
paid up or unreadable: **none**, and the policy is listed as "needs a premium" (never ₹0).

Every screen names the base: "15% of ₹56,000, the premium on the policy." See D17 (GST, motor OD).

### 18.3 Which rate a policy uses

Type groups (grid columns): Health, Motor, Life, Term, Travel, Others (property, fire, marine,
contractor's all risk, other). Lookup for a policy, first match wins:
1. its own hand entry (record basis `percent` or `amount`);
2. sold through a listed broker that has a row: that row's % for the type group;
3. sold Direct: the Direct row;
4. sold through a listed broker with no row, or Other: the "Any other broker" row;
5. Not set, or the cell is empty: **no rate**. Not counted. Listed under "needs a rate" with the
   reason (no broker set / no rate for Mitra Travel).

A cell may hold 0 ("I earn nothing on this"), which counts as ₹0 and is not "needs a rate".

### 18.4 Partners and lines

- Settings: POSP %, partner agent %, who the broker usually pays (me / the partner), days until
  money is expected (default 45), and **track money from** (date, D18).
- A policy has at most one record and any number of partner shares (`commission_shares`, one per
  partner, part as % of the total or ₹). Defaults from settings fill the form; nothing is shared
  unless the advisor adds the partner on that policy (or in bulk, 18.6).
- Lines (worked out, never stored): **from the source** (the broker, the insurer when Direct, or
  the holding partner when "the partner gets paid") and **to each other partner**. Rules 1 to 5 of
  section 5 stand (paise, flooring, My share = in - out), TDS removed (D2).
- A line's expected date: start date + expected days, unless changed on that line.
- Write-off is stored per line (`written_off_at` on the record for the source line, on the share
  for a partner line). Undo clears it.

### 18.5 Status and "track money from"

Line status at read, India date, as section 5 without TDS: Written off / Not payable > Received /
Paid > Late > Part received / Part paid > Not due yet. **New:** a line whose expected date is before
the advisor's *track money from* date and has no payments reads **"Before tracking"**: counted in
My earnings, left out of Still to come, Late and I still owe. Without this, the day an advisor first
saves rates every old policy would show as late money (D18).

### 18.6 Screens (mockup names)

1. **Earnings > Overview** (`/agent/earnings`): period (This month, Last month, This financial
   year, Custom), broker, partner, type filters in the URL. Three big cards; "Where my earnings came
   from"; "Money to come" breakdown; three bar charts each with a table; Money list with tabs (To come
   to me, I have to give, Late only, Needs a rate), tick boxes and bulk **Mark as received** with Undo.
   "LIC commission from your LIC sheets is not counted here yet."
2. **Earnings > Partners**: list with Call and WhatsApp; a partner's page with their policies and
   payments; add, edit, archive, bring back.
3. **Earnings > My rates**: the grid, the sharing defaults, the preview counts (18.1), Save.
4. **Policy page > Commission card**: total and where it came from; partners and their parts;
   "Change for this policy"; lines with status; Record payment; payments with Remove; Write off and
   Undo; History.
5. **Phone**: the same cards stacked, Late money list.
Menu: "Earnings" after Life (D9). Paid and pilot only, like Phase 1. Excel export of the filtered
list plus a summary sheet; Print uses a print stylesheet.

### 18.7 Data: `051_commission.sql` (server-only tables, RLS on, no browser rights)

- `commission_settings` (`agent_id` pk, `posp_pct`, `partner_pct` numeric(5,2) null,
  `default_payer` ('me','partner'), `expected_days` smallint 0..365 default 45, `track_from` date,
  `updated_at`).
- `commission_rates` (`id`, `agent_id`, `row_kind` ('broker','direct','any_other'), `broker_id`
  (only for 'broker', FK restrict), `type_group`, `pct` numeric(5,2) 0..100, unique per advisor + row
  + group via two partial unique indexes).
- `commission_partners` (personal data): as section 4.
- `policy_commissions` (`client_id` pk FK clients **cascade**, `agent_id`, `basis`
  ('rate','percent','amount'), `percent`, `amount_paise`, `holder_partner_id` FK partners restrict,
  `expected_on` (source line), `written_off_at` (source line), `frozen_total_paise`,
  `frozen_premium_paise`, `note`, `version` int (stale-save check), timestamps).
- `commission_shares` (`id`, `client_id` FK policy_commissions cascade, `agent_id`, `partner_id` FK
  partners restrict, `part_kind` ('percent','amount'), `part_value`, `expected_on`,
  `written_off_at`, unique (client_id, partner_id)).
- `commission_payments` (`id`, `client_id` FK clients cascade, `agent_id`, `line` ('source' or a
  partner id), `amount_paise` > 0, `paid_on`, `mode`, `reference`, `note`, `bulk_id`, `created_at`).
- Policy delete keeps working for prod's portal (no new refusal): commission rows cascade, and a
  `BEFORE DELETE` trigger on `policy_commissions` writes one log row with the total, shares and
  payments, so the history survives. The beta portal asks a second time when payments exist.
- Every server write runs in `runTx` with its `policy_change_log` row (areas commission, line,
  payment, partner; rates and settings changes logged with `client_id` null).
- `accountData.ts`: the 6 tables, children first.

### 18.8 Endpoints (`services/commissionRoutes.ts`, all gated like Phase 1)

`GET/PUT /api/agent/commission/settings` (rates + settings; PUT with `preview: true` returns the
counts without saving); partners `GET/POST/PATCH`, `POST .../archive|restore`;
`GET/PUT/DELETE /api/agent/policies/:id/commission`; `POST /api/agent/policies/:id/payments`,
`DELETE /api/agent/payments/:id`; `POST .../lines/:line/write-off|undo-write-off`;
`POST /api/agent/commission/receive-bulk` and `.../receive-bulk/:bulkId/undo`;
`GET /api/agent/earnings?period&broker&partner&type` (cards, charts, lines, needs-a-rate, from one
`summarise()`).

### 18.9 Decisions for the founder (defaults used if no answer)

| # | Decision | Default |
|---|---|---|
| D17 | The rate is a % of which premium? Stored premiums are as printed (motor includes 18% GST and third party; health and life are now GST free) | % of the premium printed on the policy, said on every screen; the advisor adjusts the rate or changes one policy by hand |
| D18 | Old policies when rates are first saved | "Track money from" = the day rates are first saved; older lines read "Before tracking" (counted as earned, not as money to come); the advisor can move the date back |
| D19 | Bulk partner assignment (a POSP on 40 policies) | Not in this build; one policy at a time |

**Answered by the founder, 2026-12-16:** D17 = printed premium (as the default above). D18 =
**start of this financial year**: "track money from" defaults to 1 April of the current financial
year (1 April 2026 today), changeable on My rates; older lines read "Before tracking". D19 = one
policy at a time.

### 18.10 Tests

Section 15's list, plus: rate lookup order; frozen totals ignore new rates; "Before tracking";
preview counts equal what a save then shows; premium base equals Home's `book` on the same rows;
policy delete through prod's request shape still succeeds and leaves one log row.

### 18.11 Critic log and Finalize (Phase 2), 2026-12-16

Independent critic read section 18 against the code at 3556cef. The builder checked the date fields
(`extractionFields.ts:94,115,166,194,259`, `promptTemplate.ts:240-251,644-660`), the history list
(`brokerStore.ts` policyHistory, `SoldThroughCard.tsx`) and the 050 log CHECKs before acting.
**Where this subsection and 18.1 to 18.10 differ, this subsection wins.**

| # | Finding | Outcome |
|---|---|---|
| 1 | Blocker: a delete trigger on `policy_commissions` runs inside the cascade after the policy row is gone; its log insert fails and so does prod's delete | **Fixed**: `BEFORE DELETE ON clients` trigger (SECURITY DEFINER) writes one log row (client_id null, label, total, shares, payments) only when a record exists; payments hang off `policy_commissions` (cascade); `_check.sql` proves a prod-shaped delete; account order payments, shares, records, then partners, rates, settings; test pin 31 to 37 |
| 2 | Blocker: no single start date; health inception is the first-ever year; hand-typed health has none | **Fixed**: shared `periodStart(row)` per type (motor/property/fire/marine/other `policy_start_date`, travel `trip_start_date`, CAR `project_start_date`, life/term `start_date`, health = report expiry minus tenure plus one day, tenure missing = one year, shown on the policy page). No date = **"needs a date"**, never created_at. Per-policy `earned_on` override restored |
| 3 | Major: period filter hides late money | **Fixed**: the period applies to earned figures only (My earnings, where it came from, by month). Still to come, Late, I still owe, the Late tab, Partners and the phone list are **as of today, all periods**. Two identities, both tested |
| 4 | Major: `book` depends on today, floats, paid-up life turns null | **Fixed**: new time-free `shared/commissionBase.ts` (`printedPremiumPaise`, `readFrequency` copy). Earnings uses only it. Life with no frequency and no stated yearly total = "needs a premium". Home is **not changed** in this build (follow-up: make Home call it) |
| 5 | Major: freezing gaps; parts above the total | **Fixed**: freeze on first payment **or write-off**; unfreeze when the last one is removed. Parts above the total = **"needs a look"**, not summed. Guards: no share removal, holder change or cut below settled while money is recorded |
| 6 | Major: free-text line on payments; races | **Fixed**: `share_id` FK (null = the source line); every money write locks the record (`FOR UPDATE`, created first with `ON CONFLICT DO NOTHING`); bulk locks in id order; idempotency key from the page; no ₹1 slack |
| 7 | Major: Before tracking and written-off part-paid lines break the card sums | **Fixed**: money buckets = payments + remaining balance by status, Before tracking on both sides; random-data identity tests |
| 8 | Major: Phase 1 history shows every area; 050 log CHECKs refuse new areas/actions | **Fixed**: policyHistory filters `area = 'broker'`; 051 re-adds both CHECKs with `rates` area and `freeze`, `unfreeze`, `policy_deleted`, `archive`, `restore` actions |
| 9 | Major: gate checks only 050; no way to switch Phase 2 off alone | **Fixed**: own flag `earnings`, env `EARNINGS_PILOT_AGENT_IDS`, checks 051 |
| 10 | Major: motor premium is gross | **Founder answered D17 = printed premium.** Kept; every screen names the base; the Rates page says "Life: first-year commission only" |
| 11 | Minor: screens vs data | **Fixed**: neutral words ("You give", "You get"); preview splits cleanly to the total; Rates shows "Track money from"; grid rows = brokers with a rate + brokers on policies + stars; phone mark-received opens the short form (date today, mode required); a partner both ways shows two figures |
| 12 | Minor: speed | **Fixed**: one data request per visit; the browser filters and sums with the same shared module |
| 13 | Minor: missing items | **Fixed**: playground fakes + seed + delete; "needs a broker" vs "needs a rate"; first run leads to My rates; Hindi; Excel leaves out partner phone/email. **Not fixed**: LIC policy PDFs in `clients` would double count once D13 reads LIC sheets (note for D13); broker change after payments is not asked again |

**Defaults taken on the critic's open questions** (reported to the founder):
- Changing a rate or a premium restates earlier months for policies with no money recorded; the Rates
  page says so.
- **My earnings leaves out written-off money** (what never came is not earned); it shows on its own
  card.
- A delete from prod's portal removes that policy's money from the cards; the log keeps it.
- No clawback (negative payment) in this build. No separate rates for fresh vs renewal or per insurer.
- With two partners and "the partner gets paid", the advisor picks which one; nothing is assumed.
- **Cut for the first release**: per-line expected dates (one date per policy), chart drawings beyond
  simple bars with their tables. Kept: "the partner gets paid" (0a lists it).

## 19. Build log: Phases 2 and 3 (rates, commission, partners, money, Earnings), 2026-12-16

Built in `E:/Indsurefi/worktrees/_wtbroker`, uncommitted. 18.11 followed throughout.

- **Database**: `migrations/051_commission.sql` (+ `_check.sql`, `_down.sql`, Supabase copy
  `20261216100000_commission.sql`). Six server-only tables, the `clients` BEFORE DELETE trigger, log
  CHECKs widened. Partner FKs are NO ACTION (not RESTRICT) so deleting an advisor never depends on
  cascade order. Local: up, check (14/14 true), down and up again all pass.
- **Server**: `services/commissionStore.ts` + `commissionRoutes.ts`, gate `earningsAccess`
  (`EARNINGS_PILOT_AGENT_IDS`, empty = off; needs broker tagging on, a paid plan and 051).
  `/api/agent/features` returns `{brokers, earnings}`. Bulk "Mark as received" and its Undo write one
  history line per payment (same shape as a single payment), so each policy's history shows them.
- **Portal**: Earnings tab (Overview, Partners, My rates), Commission card on the policy page, menu
  entry, Hindi, Excel (no partner phone or email), print. Period applies to earned figures only; the
  page says so under the cards. Pop-up confirms replaced by the shared dialog (guard budget).
- **Playground**: `lib/playground/earningsSeed.ts`, same rules from `shared/commission.ts`. Four
  made-up partners, rates for all demo brokers (Travel empty for Mitra and "Any other" so two
  policies show "no rate yet"), payments only on money due since 1 April.
- **Privacy**: history line widened; new line for partners and commission.
- **Checks**: 17 pure + 11 store tests; full suite 1118 pass, 0 fail (run three files at a time:
  the PC was short of memory); `scripts/dev-db/check-earnings.mts` 38/38 against the local stack;
  frontend type check clean except the 3 old errors; build and guard pass; browser: English, Hindi,
  phone width, demo, first run, policy card, bulk receive and Undo. Print not checked by eye.
- **Review pass (same day)**: every write tried from the real screens against the local server (rates,
  partner, commission with a share, payment add and remove through the confirm box, bulk receive and
  Undo), all 200. Custom dates and filters kept in the page address (Overview, as 18 promises). A
  partner's own page 404'd (`:rest*` matches one segment in wouter 3): explicit routes now. Off states
  checked with 051 removed locally (no menu, no card, off message, policy delete works), then 051 put
  back (check 14/14). Excel read back: rupees, no partner phone or email. `check:env` ok.
- **Changed from 18 on purpose**: no fourth "Needs a rate" tab in the money list. The banner above the
  cards lists every policy that cannot be worked out (no broker, no rate, no premium, no date, parts
  too big), each linked to its policy, which covers it.
- **Rolled out (same day)**: founder ran 051 + check on the shared database (all true) and approved
  the privacy lines as written. EC2 spliced 16:11 UTC (hash-checked, backups, rollback by itself if
  unhealthy): health 200, restart count +1, features / brokers / earnings / commission answer 401
  without a token while an unknown route answers 404, no new error lines.
  `EARNINGS_PILOT_AGENT_IDS=*` (founder: "Yes, Earnings on for all"; only beta has the screens).
  Rollback tag `20261216-161112-earnings` in `backend/server/_backups`.
- **Phase 1 miss found and fixed**: the Phase 1 splice never copied `services/bookRoutes.ts`. From
  09:59 to 16:11 UTC, EC2's broker routes imported a `runTx` that its old `bookRoutes.ts` did not
  export (the backend runs as CommonJS, so no boot error): bulk "set broker" and its Undo would have
  answered 500, and a broker picked while adding a policy by hand was not saved. No such errors in
  the logs. This splice put pr-6's `bookRoutes.ts` on EC2 (the commission routes need `runTx` too).
- **Not verified on EC2**: no signed-in call was made there; the beta check is by hand.
- **Delete partner (2026-12-17, founder: "archive and delete both")**: Delete sits next to Archive on
  a partner's page. `DELETE /api/agent/partners/:pid` locks the partner row, counts the policies they
  are on (a share, or holding the broker's money) and refuses with 409 `PARTNER_IN_USE` if any, so a
  partner on a policy can still only be archived (the box says why and offers "Archive instead"). A
  partner on no policy is deleted after a confirm box; one history line keeps name and kind only.
  Demo does the same. Privacy line widened. Checks: 3 new store tests, check-earnings 42/42 (409 on a
  policy, 200 when free, 404 again), full suite 1121 pass 0 fail, guard and build pass, browser:
  delete a local made-up partner, demo in-use box in English and Hindi, Archive instead.
  Founder approved the privacy sentence and shipping ("Yes, ship it"). EC2 03:07 UTC 2026-12-17:
  `commissionStore.ts` and `commissionRoutes.ts` replaced after a hash check against the 12-16 copies;
  health 200, restart +1, DELETE partner answers 401 without a token, no new error lines. Rollback
  tag `20261217-030727-delpartner`.

---

## 20. Aniket's redesign spec, 2026-12-18: review against the live code (2026-12-21, nothing built)

Source: "Earnings redesign: brokers and partners (developer spec)", Aniket Bang, 2026-12-18, 11 pages.
Read from the PDF only: its mockup (claude.ai/artifact/NzXXshpGqxunaS6H5noRiP) is not shared with the
founder's account ("Page not found"). The founder said there are no mockups, so we drew our own:
see section 21.

**What it asks**: one policy list plus one "Brokers and partners" setup page instead of Overview,
Partners and My rates; commission typed per policy (% or rupees); one partner per policy with a %
share; two yes/no money states (received from broker, paid to partner), "Late" worked out.

**Reverses founder answers**: D1 (rates grid), D16 (advisors cannot add brokers; several partners on
one policy) and the 45 days of D3 (the spec says today's default is 60; code and database say 45).

**Two parts that set the size of the build**
1. Rates grid. A policy that follows the grid has no stored % or amount (often no
   `policy_commissions` row at all): `policyTotal` works it out from the grid and the printed premium
   each time. Spec step 2 ("store the amount it has today") therefore cannot be plain SQL. Proposed:
   keep `basis = 'rate'` working for policies already on it, and write % or rupees on new saves.
2. Brokers. The spec wants a private list per advisor (name, contact). Live is one shared IRDAI list
   of 874, stars, and "Other" with a typed name, used by AddPolicy, AgentUploads, PoliciesNew,
   LifePolicies, SetBrokers and the policy page. Proposed: keep the shared list, add a private list
   only for typed names and contacts. Contact person and phone need a privacy line and an export entry.

**Dropped by the spec without saying so**: bulk "Mark as received" + Undo; type filter; per-policy
expected and counted-in dates; a partner's part as a fixed rupee amount; the default payer setting.

**Contradictions to settle with Aniket**
- "Still to get": sum of commission where Received = No, or commission minus received? (part payments)
- A part payment past the due date is both "Part received" and "Late".
- All totals follow the period, default "This year" by start date: money still due from last year's
  policies would be hidden. Today "money to come" is as of today, across all periods.
- "This year": April to March (as today) or January to December?
- "Written off" becomes a payment with no amount, but a payment must be above 0. Keep the current flag.
- Migration stores every commission as %, including ones typed in rupees: rounding would change them.
- Can the partner be marked paid before the broker pays? The diagram says no, the card does not say.
- Rupee limit "0 to premium" when the policy has no premium.

**New rules the server refuses today**: a payment above the agreed amount (`ABOVE_BALANCE`); a share cut
below what is already paid (`BELOW_PAID`); a 0% share (database check is 1 to 10000 bp).

**New work**: usual share % per partner, edit a payment (today: remove and add again), renewal copies
broker, commission and partner by itself (today `renewed_from` is set only from the upload page and the
broker is offered as "same as last year"), broker delete and archive, new Excel columns, Hindi, demo data.

**Notes**: next migration number is 053 (052 is LIC). Beta and indsure.in share one database, so "beta
first, then live" is one run: add-only changes. This branch is one commit behind pr-6.

**Real use, counted by the founder on the shared database, 2026-12-21**: agents who saved rates 0,
partners 2, policies with a commission entry 0 (so none typed in rupees, held by a partner, written off
or shared), payments 0. The four broker rows (10 to 13) were cut off in the screenshot: not known.
So: spec migration steps 2 and 4 to 8 have nothing to move. No policy needs `basis = 'rate'` kept for
its sake, and proposal 1 above becomes a choice, not a need. The 2 partners need a usual share %.
Low use says little about whether agents like the grid: Earnings is on beta only, since 2026-12-16.

---

## 21. Earnings redesign: build plan (2026-12-21, tier T2, nothing built)

Replaces the three Earnings tabs and the two policy-page cards. Where it disagrees with sections 0a, 5
or 18, this section wins. Source: Aniket's spec of 2026-12-18 (reviewed in section 20). Revised the same
day after the independent critic (20 findings, answered in 21.11). Mockups, made-up data:
https://claude.ai/artifact/YE4m6t8487gBcRu4kogNrv (source in
`E:\Indsurefi\design\earnings-redesign-mockups-2026-12-21`).

### 21.1 Goal
An advisor sees, in one list, which broker and which partner each policy belongs to, the split, and
whether the money was received and paid, and records all of it on one card on the policy.

### 21.2 Decisions
**Founder, 2026-12-21**
- R1. No rates grid. The commission % starts as the last % the advisor typed for the same broker and
  insurance type; they can change it before saving. It counts only once saved.
- R2. "Partner sold it, I get a share" stays, as the third choice in step 3.
- R3. "Late" after 60 days by default, one number per advisor, changeable.
- R4. Adding a broker searches the shared IRDAI list first; with no match, the advisor adds the name to
  their own list.

**Proposed here, to confirm (Aniket's open points)**
- P1. "This year" = 1 April to 31 March, as today.
- P2. Totals match the listed policies for every filter (spec). So that older dues are not hidden, one
  line under the totals says "₹X more is still to get from policies that started before 1 Apr 2026.
  Show them", and the same for money still owed to partners. It shows only when there is some, and one
  tap sets the filters.
- P3. Part paid and past the due date = Late, with both facts: "₹2,000 of ₹4,500 received, 40 days late".
- P4. A partner can be paid before the broker pays (advisors do pay early). The pill says "Waiting for
  broker first"; Mark paid on the partner page shows only when the broker has paid; the policy card
  always allows it.
- P5. A commission typed in rupees stays in rupees.
- P6. "Still to get" and "I still owe" use what is left (commission minus received), so part payments
  are right.
- P7. Keep "mark many as received" with Undo.
- P8. A partner's share is above 0 and below 100 in the third choice, above 0 and up to 100 in the
  second. 0% = "No, only me". (Spec: 0 to 100.)
- P9. "Track money from" goes. It existed because the grid gave every old policy a commission at once.
  Now a policy has one only when the advisor types it. (Spec keeps it.)
- P10. When a broker pays less and it is final, the advisor changes the commission to the amount paid,
  or to 0 if nothing will come. Write-off leaves the screens; its columns and server routes stay.
- P11. A renewal is NOT given last year's commission by itself. The card opens filled with last year's
  %, partner and share, and it counts only after Save (spec: copied automatically). Reason: the new
  policy may have another broker or a new %, and R1 says nothing counts until saved. Life and term are
  never filled this way: only the first year is counted for them.

**Small things in today's screens**
- Kept: Excel; "LIC commission is not counted here yet"; the broker's reference number; still to get per
  broker and I owe per partner (setup page, all years).
- Dropped: Print (Excel covers it), the insurance type filter (spec has four filters), the note on a
  commission (existing notes stay in the database).
- Money is shown in whole rupees and kept in paise. On one policy the two parts shown always add up to the
  commission shown (my share shown = commission shown minus the partner's part shown). A total rounds the
  exact sum, not the rounded rows.
- A commission above the premium asks "This is more than the premium. Is it right?" before saving.

### 21.3 Screens
1. **/agent/earnings**: title, Brokers and partners button, Excel button. Three totals: My share, Still
   to get, I still owe partners (count under the last two; when part of Still to get is held by a
   partner, a line says how much, so nobody chases the broker for it). Filters Broker, Partner, Money,
   Period, kept in the address as today. "N policies have no broker" links to the existing "Set the
   broker on old policies" page; "N have no commission yet" sets a filter. List of finished policies,
   newest start first, 25 at a time. Below 1024 px cards; from 1024 px a table that scrolls inside its
   own box. A policy with no commission reads "Add commission", never ₹0. A policy with no start date
   shows only under All time, and a line says how many.
2. **Commission card on the policy** (replaces SoldThroughCard + CommissionCard when Earnings is on;
   SoldThroughCard stays for broker-only access). Steps 1 to 4 and one Save. Step 1 is BrokerPicker plus
   the broker's reference number, and "Same broker as last year?" on a renewal. Step 2: % or rupees, the
   other shown beside it; the filled % shows only in an empty box on a policy with no saved commission,
   and says where it came from. Step 3: No, only me / Yes, I give a partner a share / Partner sold it, I
   get a share. The third asks "My share %", stored as the partner's part = 100 minus it, and is filled
   with 100 minus the partner's usual share. Step 4: Received and Paid, each asking date, amount, mode;
   recorded payments listed with Edit and Remove. For "Partner sold it" there is one money row,
   "Received from <partner>". No start date on the policy: the card asks "When did it start?" (saved as
   `earned_on`). History below (broker and money in one). Leaving with unsaved changes asks first.
   Changing the broker after money was received asks first and names the old broker. When the total was
   fixed by the first payment and the premium changed later, the card says so.
3. **/agent/earnings/partners/:id**: totals and list for "I give" (I owe, Agreed, Paid), and separately
   "<name> still has to give me ₹X" with Mark received for "Partner sold it". The two are never added
   together. Edit, Archive, Delete unchanged.
4. **/agent/earnings/setup** (`?tab=partners`): Brokers and Partners with counts, add forms, and "Money
   is late after __ days". A broker row opens to Call, WhatsApp, Edit contact, Archive. Its "Still to
   get" leaves out money a partner holds. Old addresses `/partners` and `/rates` go to the setup page.
5. **Mark many as received**: button above the list, pick who paid, tick, date and mode once, Undo
   after. Uses today's `receive-bulk` routes unchanged.

### 21.4 Data: migration 053 (one database serves beta and indsure.in)
It adds columns, and it also changes four existing things: a new trigger on `clients`, a new version of
`clients_broker_log`, a wider `source` check, and one default. No data is changed or removed. The two
`clients` triggers also run when indsure.in saves a policy, so step A tests exactly that.
- `brokers.agent_id uuid NULL`: null = shared list, set = that advisor's own. NO foreign key to agents,
  exactly like `clients.agent_id`: a cascade would hit `clients.broker_id ON DELETE RESTRICT` and block
  Ops from deleting an advisor. `source` check gains 'advisor', and
  CHECK ((source = 'advisor') = (agent_id IS NOT NULL)), so a private name can never be saved as shared.
  Unique (agent_id, name without case or spaces) where agent_id is set.
- Trigger on clients, only WHEN (NEW.broker_id IS NOT NULL): the broker must be shared or the policy owner's own
  (browsers can write clients rows directly).
- `clients_broker_log` also stores the broker's name in the history row, so history still reads after an
  own broker is deleted.
- `agent_broker_pins` becomes "my brokers": add `starred boolean NOT NULL DEFAULT true`, `contact_name`
  (80), `contact_phone` (20), `archived_at`. Taking the star off sets the flag; it never deletes a row
  that holds a contact.
- `commission_partners.usual_bp integer` (1 to 10000, null allowed: 2 partners exist without one).
- `policy_commissions`: `pct_typed_at`, `pct_typed_for` (broker the % was typed for), `last_save_key`.
- `commission_settings.expected_days` database default 60 (the code default changes too).
- No change to commission_shares or commission_payments. `basis = 'rate'` now means "nothing typed yet".
  `commission_rates` stays, still returned to old pages, and is dropped after 3 months.
- Typed "Other" names (count not known yet) keep showing as typed. The picker no longer makes new ones.
- The down script first turns private brokers on policies into typed "Other" names (cut to 120), deletes
  the private rows, then drops the columns. Never the other way round: without `agent_id` every private
  name would look shared.

### 21.5 Server
- `brokerStore`: every read of `brokers` gets `AND (agent_id IS NULL OR agent_id = $me)`. `brokerUsable`
  takes the agent id as an optional LAST argument; missing = shared brokers only. Both outside callers
  pass it: `routes.ts` (upload) and `bookRoutes.ts` (Add policy).
- Add, edit, archive, delete own broker. Delete only when on no policy of ANY status (failed uploads
  too). Adding a name that matches (own or shared, ignoring case and spaces) returns the existing one;
  an archived match comes back; a match Ops made inactive becomes an own broker instead.
- `commissionStore.saveCard`, new route: broker, reference, commission, share and any new payments in ONE
  transaction. Checked in this order after the lock: same `save_key` as the last save = answer success
  again; version (0 = "I saw no record") and the broker the card loaded, else "Someone changed this".
  A field that is not sent stays as it is. One partner per policy, % only. If the policy holds
  something the card cannot show (two partners, a rupee part, a write-off), it refuses and deletes
  nothing.
- `pct_typed_at` / `pct_typed_for` change only when the % itself was typed or confirmed on the card.
- `editPayment` (date, amount, mode, note), logged with old and new.
- Paying above the agreed amount, or cutting an amount below what is paid: refused unless the page sends
  `allow_over: true` after the advisor confirms "This is more than the agreed amount".
- The policy's commission data also returns the last typed % per broker for this insurance type and, on
  a renewal, last year's %, partner and share (P11). `linkRenewal` is not changed.
- `shared/commission.ts`: previews, month and lateness sums removed; statuses and totals per 21.2; a
  total of 0 allows a part of 0; a policy with no start date has money rows that are never late;
  `track_from` ignored; default days 60. Rate lookups stay until the old page is gone.
- Old page support for 3 months: `rates` and every settings field are still returned. The old "save
  rates" route answers "This page has changed. Reload it." and saves nothing. A small new route saves
  only the number of days. The old commission save and write-off routes refuse what the new card cannot
  show (two partners, a rupee part, a new write-off) with the same message, so an old open page cannot
  make an entry nobody can fix. Undoing a write-off still works.
- Account export and delete: own brokers, after clients. Partner and broker contacts included.

### 21.6 Claims ledger
| Shown | Source |
|---|---|
| My share, Still to get, I still owe | `shared/commission.ts` over the advisor's own saved entries |
| "15% is what you typed last time for <broker>, <type>" | newest `pct_typed_at` for that `pct_typed_for` and type, same advisor |
| "Not received, N days late" | start date + the advisor's own number of days |
| "Filled in from last year's policy" | `clients.renewed_from` and that policy's saved entry |
| Shared broker names | IRDAI register and Ops; an own name is shown as "Added by you" |

### 21.7 Blast radius
Server: `routes.ts`, `bookRoutes.ts`, `brokerStore.ts`, `brokerRoutes.ts`, `commissionStore.ts`,
`commissionRoutes.ts`, `accountData.ts`, shared module. Portal: AddPolicy, AgentUploads, SetBrokers,
PoliciesNew, LifePolicies, exportPolicies (broker names), AgentLayout (menu), lazyRoutes, mockClient +
earningsSeed + brokerSeed (demo must show every status, a part payment and a late row), check-earnings
script, en/hi (346 earn keys today: remove the dead ones), PrivacyPolicy (broker contact person and
phone: new sentence, founder approves the wording). Admin app: the Brokers page and its edit route must
read and write only rows with `agent_id IS NULL`. It deploys on its own: ship it BEFORE any advisor can
add a private broker.

### 21.8 Unhappy paths to walk
Double tap on Save; Save again after a lost reply; two tabs on a policy with no record; broker changed on
the bulk page while a card is open; refresh and Back with a half-filled card; failed save keeps what was
typed; policy with no premium, no start date, no broker; commission set to 0 with a partner on it;
archived broker or partner still on a policy; another advisor's private broker id sent to the server and
written straight to the database (both refused); own broker on a failed upload; Ops deleting an advisor
who has own brokers; an open old Earnings page after the server deploy, also
trying to save two partners or a write-off; 375 px; Hindi; demo.

### 21.9 Roll out and back
0. Recount on the day: rates, settings rows, policies with 2 or more partners, rupee parts, holders,
   write-offs, counted-in and expected dates. Any found: stop and ask.
1. Founder runs 053 + check. 2. Admin app. 3. EC2 splice, hash-checking `routes.ts`, `bookRoutes.ts` and
`bookStore.ts` as well (the old page keeps working). 4. pr-6. 5. Ask before main.
Rollback of EC2 must NOT put back the old `brokerStore.ts`: it lists every broker without looking at
`agent_id`, so one advisor's private names would show to others. The new file works with the old callers,
is deployed first, and is left out of the rollback set. A note at the top of the file says this for other
sessions, and older rollback sets on the server are marked as not to be used.

### 21.10 Order of work
A. Migration 053 + check + down, tried on an in-memory database: Ops deleting an advisor; a policy
insert and update like indsure.in's, with no broker columns, passing both triggers; another advisor's
private broker refused.
B. Shared module and its tests. C. Server and store tests, two-advisor test. D. Setup page and partner
page. E. Earnings list. F. Commission card. G. Demo, Excel, Hindi, admin page, privacy line. H. Unhappy
paths in the browser, full test suite, guard, build. Starts only when the founder has seen the mockups
and answered P1 to P11.

### 21.11 Critic log (independent critic, 2026-12-21; read the code, ran nothing)
"Fixed" means fixed in this plan. Nothing is built.
Findings 1, 4, 12, 15 and 16 were checked again in the code by the author and are true.

| # | Finding | Answer |
|---|---|---|
| 1 | Blocker: private brokers would block "delete advisor" and could block an account deletion | Fixed: no foreign key on `brokers.agent_id`; trigger refuses another advisor's private broker |
| 2 | Blocker: the renewal copy counts money nobody saved, can use the wrong broker's %, and life year 2 | Fixed, differs from the spec, so founder to confirm: P11 |
| 3 | Old open pages crash if rates are no longer sent, or save into nothing | Fixed: fields still sent, old save refuses plainly |
| 4 | Two callers of the broker check were not listed | Fixed: optional last argument, files listed. Left: another session could still put an old file back; note in the file |
| 5 | Broker's reference number lost | Fixed: in step 1; not sent = unchanged |
| 6 | "Typed last time" would often be false | Fixed: own time and broker for the typed %; fills only an empty box |
| 7 | First save and broker changes not protected between two tabs | Fixed: version 0 and the loaded broker are checked |
| 8 | A lost reply looks like someone else's change | Fixed: save key |
| 9 | Older money owed to partners hidden | Fixed: P2 covers both |
| 10 | Card would delete entries it cannot show | Fixed: refuses instead; recount on the day |
| 11 | Partner page wrong for "Partner sold it" | Fixed: separate total and list, drawn as screen 3b |
| 12 | Taking the star off deletes the contact | Fixed: flag |
| 13 | No start date = no payment possible | Fixed: money rows without lateness; card asks for the date |
| 14 | No way out when the broker pays nothing | Fixed: 0 allowed with a partner on it |
| 15 | 60 days would not take effect | Fixed: code default, small route, track_from ignored |
| 16 | Private brokers in the staff list; undoing 053 publishes them | Fixed: admin filter first, check constraint, safe down script |
| 17 | Untrue text after changing broker or premium | Fixed: asks first; "fixed by the first payment" note |
| 18 | Broker phone cannot be called | Fixed: name and phone apart, Call and WhatsApp |
| 19 | Things dropped without saying so | Fixed: listed in 21.2 |
| 20 | Dead ends when adding or deleting an own broker | Fixed: 21.5, name kept in history |

## 22. Build log, redesign (2026-12-21)

The founder said "Start building". Everything below is on the local branch only: 053 not run, nothing live (evening of 2026-12-21).

Written: migration 053 with its check and down scripts, the money sums, the card rules, the server, the staff app filter, all new screens, English and Hindi, the demo data.

Checked:

- Full test suite: 1187 run, 1186 passed, 0 failed, 1 skipped. Guard, production build, and the types of the backend, portal and staff app: clean.
- `scripts/dev-db/check-earnings-store.mts`: the server's functions on an in-memory Postgres, 110 of 110.
- `scripts/dev-db/check-earnings.mts`, rewritten: the real routes over HTTP on the same in-memory Postgres, 49 of 49. Covers a server
  that is ahead of 053 (the screens hide, nothing errors, and they come on by themselves within a minute of 053), the pilot switch, the
  Free plan, another advisor, two taps at the same moment, and a page still open from before the redesign.
- Migration 053 with its check and its undo, on an in-memory Postgres: run twice, undone, run again. All passed.
- Every screen walked in the demo, in a browser: list, filters, Mark many with Undo, the commission card (all three choices, part
  payments, every question it asks, locks, history, Remove, no premium, no start date), Brokers and partners, both kinds of partner page,
  Excel (3 sheets), Set brokers, Add policy, Upload. Desktop 1440 px, phone 375 px, Hindi.
- A save that fails (no internet, server down, changed on another screen) keeps what was typed and says so in plain words.

NOT checked: the staff app was type-checked, not built or opened. A real signed-in advisor on a real server and database. The local stack needs Docker, which was off, and the PC had 1.6 GB
of memory free. Do this on beta, right after the roll out.

Fixed during the walk:

- The commission card is first in the wide column of the policy page, and links from Earnings jump to it (it was 7,000 px down, in a narrow column).
- Rupees shown for "Partner sold it" now match the payment (the part really paid over is the rounded one).
- A repeated Mark many answered without a total, which showed "₹NaN".
- Back went in a circle after an old /partners link; changing a tab or filter no longer adds a step to Back.
- Policies placed direct say "insurer" where they said "broker".
- "Failed to fetch" and "Request failed (502)" are never shown on these screens; a refusal from the server keeps its own words.
- Set brokers: an old error stayed on the page after the next save worked.
- Demo: a policy added by hand started with made-up commission; amounts and dates made more real.

The founder approved the privacy line and the start of the roll out on 2026-12-21. Still to do: recount and 053, server, beta. Nothing on main.

Privacy page, a new row under "Partners and commission (advisors)", as approved and now in the page:

> Brokers and their contacts (advisors). Until the advisor's account is deleted. Notes: The brokers an advisor adds to their own list, and
> the contact person's name and mobile number they type in for a broker. In IndSure, only that advisor is shown them. The advisor can
> change or clear a contact at any time. A broker they added can be deleted when it is on no policy; its name stays only in the change
> history. All of it is deleted with the advisor's account.

Different from section 21:

- `commission_rates` is ignored completely (it has 0 rows live).
- A gap under one rupee counts as settled.
- The old "save commission" and "save rates" addresses always answer "This page has changed. Reload it."
- `earned_on` is used only when the policy has no start date.
- No star buttons in the broker picker: "My brokers" fills itself.
- Earnings is one menu item, as in the mockups.
- Browser Back cannot be stopped, so typed values are kept in the tab with a "Commission not saved" message.
- Once money is recorded the partner choice is locked, with a message.
- On a renewal, last year's broker is filled in with the rest and saved only on Save.
- The demo's sample policies are spread up to about a month ago, so some commission is not late yet.

### Roll out, 2026-12-21

The recount (21.9 step 0), run before 053. Any STOP: do not run 053.

```sql
-- Before 053. Reads only, changes nothing.
SELECT n, what, found, CASE WHEN needed IS NULL THEN 'just to know' WHEN found = needed THEN 'ok' ELSE 'STOP' END AS result
FROM (
  SELECT 1 AS n, 'saved rates' AS what, count(*) AS found, 0 AS needed FROM public.commission_rates
  UNION ALL SELECT 2, 'commissions that follow a rate', count(*), 0 FROM public.policy_commissions WHERE basis = 'rate'
  UNION ALL SELECT 3, 'policies with 2 or more partners', count(*), 0
              FROM (SELECT client_id FROM public.commission_shares GROUP BY client_id HAVING count(*) > 1) s
  UNION ALL SELECT 4, 'partner parts typed in rupees', count(*), 0 FROM public.commission_shares WHERE part_kind = 'amount'
  UNION ALL SELECT 5, 'written off', (SELECT count(*) FROM public.policy_commissions WHERE written_off_at IS NOT NULL)
                                   + (SELECT count(*) FROM public.commission_shares WHERE written_off_at IS NOT NULL), 0
  UNION ALL SELECT 6, 'own "counted in" or "expected" date', count(*), 0 FROM public.policy_commissions WHERE earned_on IS NOT NULL OR expected_on IS NOT NULL
  UNION ALL SELECT 7, 'a partner is paid first', count(*), 0 FROM public.policy_commissions WHERE holder_partner_id IS NOT NULL
  UNION ALL SELECT 8, '053 already run', count(*), 0 FROM information_schema.columns
             WHERE table_schema = 'public' AND table_name = 'brokers' AND column_name = 'agent_id'
  UNION ALL SELECT 9, 'brokers with a source we do not know', count(*), 0 FROM public.brokers WHERE source NOT IN ('irdai', 'ops')
  UNION ALL SELECT 10, 'commissions saved', count(*), NULL FROM public.policy_commissions
  UNION ALL SELECT 11, 'payments saved', count(*), NULL FROM public.commission_payments
  UNION ALL SELECT 12, 'partners added', count(*), NULL FROM public.commission_partners
  UNION ALL SELECT 13, 'advisors with saved settings', count(*), NULL FROM public.commission_settings
) x
ORDER BY n;
```

**053 on the shared database, 2026-12-21.** The founder ran 053; the check then stopped with
`clients_sold_via_shape`. 053 itself was fine (the check had already saved an advisor's own broker by
then). The check picked its shared broker from the live list and found none: the 874-row
`050_broker_seed.sql` was most likely never run in Phase 1, when it was given as a file link and not
as SQL in chat. Until it is run, "Sold through" on beta finds no broker by name.

- The check now makes its own shared broker, and its first row says how many IRDAI brokers are loaded.
- The list can be loaded after 053: tested in memory, 874 rows, also when run twice, then 12 of 12 true.
- Do not push the redesign before that first row is `true`.

**Done on 2026-12-21**

- Broker list loaded: 874. Old commissions 0, old rates 0, so nothing to carry over. The other 11 rows
  of the 053 check are true.
- EC2 updated at 09:59 UTC: nine server files, built from the live copies (`routes.ts` and
  `accountData.ts` keep the box's own lines). The live code with the update passed the store checks
  (110) and the route checks (49) before it went on. Health 200, one restart, the new routes answer 401
  without a sign-in, no code errors.
- Undo on EC2: the `-20261221-095936-redesign` set, without `brokerStore.ts`. Older sets are out of date.
- The staff app runs only on the founder's laptop, so step 2 of 21.9 is just a pull after the push.
- Not checked yet: a signed-in advisor on the new server.
