# Broker tagging, commission sharing and earnings: build plan

- Date: 2026-12-16
- Source: "Agent portal: multi-broker tagging, commission sharing and earnings tracking" (Aniket Bang, 2026-12-16, for review by Deep)
- Tier: **T2** (schema on the shared database, money, partners' personal data, new screens). Full loop.
- Status: **Plan + Critique + Finalize done. D1, D2, D4 answered (section 0a). Mockups made.
  Nothing built, no SQL run, no worktree made.**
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
