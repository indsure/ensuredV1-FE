# Customer details from policies, auto customers, family suggestions

Date: 2026-11-30. Tier: **T2** (personal data, migration, new behaviour on every upload).
Status: PLAN. Nothing built. Code facts below were read on `origin/pr-6` (da2c5da).

## 1. Goal

When an advisor uploads a Health, Life or Term policy, the portal reads the customer's date of
birth, mobile and email from it, files the policy under the right customer (creating one if
needed), and suggests "Add to family" when people in the book look related
(Girish Mehta, Rohan Girish Mehta, Karan Girish Mehta).

## 2. What exists today (verified)

| Fact | Where |
|---|---|
| Life/term read: names, nominee, age at entry. No DOB, mobile or email | `backend/server/services/extractionFields.ts` `life`, `term` |
| Health read: `identity.insured_names`, `ages`, `genders`, `city`. No DOB, mobile or email | `backend/server/promptTemplate.ts` FINAL JSON OUTPUT |
| Upload form has optional phone/email boxes, typed by the advisor | `AgentUploads.tsx:333`, saved to `clients.client_phone/client_email` |
| `customers` has `phone`, `email`, `dob` columns | `frontend/client/src/lib/customers.ts` |
| Customer match suggestions (phone 100, email 90, name 80/40-60), advisor picks | `suggestCustomers()` in `customers.ts`, `CustomerTagCard.tsx` |
| No family grouping anywhere | no table, no column |
| Public share of a **health** report returns `report_data` wholesale (only `__internal` removed) | `routes.ts` `stripInternal()` and `/api/shared/report/:shareToken` |
| Public share of a **data-entry** policy is an allowlist | `shared/dataEntryShare.ts` `pickShareableFields()` |
| Live book: no customer has a DOB yet; most health policies have no phone on file | read-only count, 2026-11-30 (exact numbers kept out of this public repo) |

## 3. Evidence from the 3 Gemini tests (2026-11-30)

Harness: scratchpad `gemtest/run.ts`. Production model (`gemini-3.5-flash`), production config
(temperature 0, maxOutputTokens 32768), production input wrapper, production prompts from
`origin/pr-6` plus the new fields. One request per test, no retries.

| Test | Document | Result | Tokens in / out (visible + thinking) |
|---|---|---|---|
| 1 | ICICI Lombard health floater, 3 insured | All 3 DOBs + relations right. Mobile and email null, which is **correct**: the insurer printed both masked. Ignored the agent's mobile and an address sitting under "Mobile NO" | 24,816 / 4,387 + 5,585 |
| 2 | ABSLI term | DOB right (05/03/1990 read as 12 Jan), mobile right, email right, nominee not confused | 43,577 / 756 + 3,511 |
| 3 | Generali health, 2 insured, intermediary + 31 helpline numbers | Both DOBs right, mobile + email right, intermediary ignored | 28,707 / 4,597 + 7,849 |

Findings: accuracy 3/3. **Some insurers mask contact details on the document**, so mobile and
email will often be empty. DOB was present in all three.

## 4. Cost

### Price (OPEN, needs founder)
`gemini-3.5-flash` is **not listed** on Google's pricing page (2026-11-30). Neighbours: 3 Flash
Preview $0.50 in / $3.00 out per 1M tokens; 3.6 and 3.8 Flash $0.75 / $3.75, **doubling on
1 Jan 2027**. Thinking tokens bill at the output rate. Our ledger's `est_cost_usd` is 0
everywhere because `GEMINI_PRICE_INPUT_PER_M` / `_OUTPUT_PER_M` are unset. Confirm the real rate
in the Google Cloud billing console and set those two env vars.

### Today's cost per read (ledger averages, last 60 days)
| Read | Avg tokens in | Avg out incl. thinking | Low rate | High rate |
|---|---|---|---|---|
| Health check (50 calls) | 29,348 | 9,465 | $0.043 (₹3.7) | $0.058 (₹4.9) |
| Life/term data entry (24 calls) | 21,500 | 4,011 | $0.023 (₹1.9) | $0.031 (₹2.6) |

### Added by this plan
| Item | Extra | Cost |
|---|---|---|
| Health: new fields in the same call | ~250 prompt tokens + ~120 answer + up to ~300 thinking | ~$0.002 (₹0.15) per check, about +3% |
| Life/term: 4 new fields in the same call | ~200 prompt + ~40 answer + up to ~300 thinking | ~$0.0014 (₹0.12) per read, about +4.5% |
| Auto customer + family suggestions | Plain code, no AI | ₹0 |
| At current volume (~37 reads a month) | | about ₹5 a month |
| Optional backfill of the existing health/life/term policies (a few hundred), slim "details only" re-read | ~25k in + ~4k out (thinking included) each | ~$6.5 (₹550) one time at today's high rate; double that if run after 1 Jan 2027 |
| The 3 tests already run | | ~$0.17 (₹15), high rate |

The extra thinking tokens are an estimate: three runs cannot separate +100 tokens from normal
run-to-run swing of thousands. The input side is exact (counted).

## 5. Design

### Part A. Read the details
- **Life/term:** add `proposer_dob`, `life_assured_dob`, `proposer_mobile`, `proposer_email` to
  `EXTRACTION_FIELDS.life` and `.term`, with the tested "customer's own details only" rule in
  `buildExtractionPrompt`. Frontend registry `insuranceTypes.ts` updated in the same commit (review
  form + Excel export). **Not** added to `SHAREABLE_FIELDS`, so share links never show them.
- **Health:** add `identity.members[] {name, dob, relation}` and `identity.proposer_*` to the
  prompt (tested wording). In `analysisPipeline.ts`, **move these out of the parsed result before
  `report_data` is saved** into a new `clients.holder_details jsonb` column. `report_data` must
  never hold them, because the public share returns it wholesale. Bump `PROMPT_VERSION`.
- Mobile normalised to 10 digits in code. DOB validated as a real date, not in the future, not
  before 1900; anything else becomes null.
- Advisor-typed values win: a read mobile/email fills `client_phone/client_email` only when empty.

### Part B. Auto customer
After a policy finishes (backend, same place `deriveSharedColumns` runs):
1. Same mobile (10 digits) as a customer → attach.
2. Same email → attach.
3. Same cleaned name **and** same DOB → attach.
4. Similar name only → do not attach; the existing suggestion card shows it, now with DOB/phone.
5. No match → create a customer from the policy (name, DOB, mobile, email, city). **Founder
   decision F1** whether this is automatic or a one-tap confirm.
- Never overwrite a customer's existing phone/DOB/email; only fill empty ones. A clash shows on
  the policy page ("Policy says 98xxxx, customer has 97xxxx").
- Floater members on one health policy become separate customers only if F2 says so.

### Part C. Family suggestions (no AI)
Migration 044: `families (id, agent_id, name, created_at)`, `customers.family_id`,
`customers.relation`, `family_dismissals (agent_id, customer_a, customer_b)`. RLS
`auth.uid() = agent_id`, same as `customers`. New tables added to `accountData.ts` export and
`accountDeletion.ts`.

Signals, computed in the browser from the advisor's own customers:
| Signal | Example | Reason shown |
|---|---|---|
| Insured together on one health policy (`holder_details.members`) | Asha, Anand, Meera | "On the same health policy" |
| Nominee on a policy is another customer | Girish's policy names Rohan | "Nominee on Girish's policy" |
| Middle name = another's first name, same surname | Rohan **Girish** Mehta ↔ **Girish** Mehta | "Middle name matches Girish" |
| Same middle name + surname | Rohan Girish ↔ Karan Girish Mehta | "Same middle name and surname" |
| Same mobile or email | | "Same phone number" |
| Surname alone | | never shown alone |

Honorifics stripped with the existing `HONORIFICS` set in `customers.ts`. "Kumar" stays: it is
a real middle name, and a very common one, so a match on "Kumar" alone is not shown.
Always a suggestion with one-tap "Add to family" and "Not family" (stored in `family_dismissals`,
never shown again). Never grouped automatically.

## 6. Claims ledger
| Shown to user | Source |
|---|---|
| "Read from the policy" next to DOB/mobile/email | `holder_details` / `extracted_data` key present |
| Reason on each family suggestion | the rule that fired, computed |
| Nothing else new is claimed | |

## 7. Blast radius
- `/api/shared/report/:shareToken` (health): must not gain the new keys. Test asserts it.
- Health report PDF render: reads `report_data`, so it never sees the details. Correct.
- Excel export: will include DOB/mobile/email for life/term. That is the advisor's own book; OK.
- Account export / deletion: new tables + column covered.
- WhatsApp bot reads `report_data` / `extracted_data`; check it never echoes the new keys.
- `hi.json`: every new label and reason string in Hindi too.

## 8. Unhappy paths
Masked values ("98****10") → null, not saved. Two people on one mobile (family) → attach by
mobile only when the name also matches, else suggest. Read fails or JSON lacks the keys → policy
saves exactly as today. Re-run of an old policy → fills empty fields only.

## 9. Reversibility
Auto-attach can be undone from the policy page (existing "change customer"). Auto-created
customer can be merged/deleted (existing). Family: "Remove from family". Migration is additive.

## 10. Founder decisions (escalated)
- **F1** Auto-create customers silently, or one-tap confirm? (Recommend: auto-attach on exact
  phone/email/name+DOB; confirm when creating a new one.)
- **F2** Should each person on a floater become their own customer?
- **F3** Backfill the old policies (~₹550 one time, before 1 Jan 2027)?
- **F4** Confirm the real `gemini-3.5-flash` rate; set the price env vars.
- **F5** We will now store DOB for every insured person. Privacy policy / DPDP note needs a line.

## 11. Critique and finalize (2026-11-30)

Independent critic read `origin/pr-6` only. Every finding below is resolved; where it changes
sections 5 to 9, **this section wins**.

### Blockers, all FIXED in the plan
| # | Finding | Fix |
|---|---|---|
| 1 | Health never runs `deriveSharedColumns`; lead and consumer lanes also run data entry | Auto-customer hooks into **one helper** called from the 4 health call sites (batch routes.ts:2406, analyze :4884, rerun :6939; consumer :6010 excluded) and the advisor data-entry save. **Never** from `/api/agent/leads/:leadId/policy` (prospects) or `/api/me/analyze` (consumers) |
| 2 | Phone/email "attach" contradicts the family-shares-a-phone rule | Phone or email alone **never attaches**. Attach only on (same mobile or email) **and** same name, or same name **and** same DOB. Everything else is a suggestion |
| 3 | Pipeline result is stored in 3 places (`analysis_jobs.result`, `clients.report_data`, `individual_policies.report_data`), Sach reads the first | Pipeline returns personal fields **beside** `result` (`result.holderDetails` never exists). Each call site writes them only to `clients.holder_details`. Test asserts none of the 3 stored blobs contain DOB/mobile/email |
| 4 | `clients.holder_details` missing from the migration; consumer lane undefined | Column added to migration 044. Consumer lane (`individual_policies`) out of scope: the prompt change runs there too, so it is stripped and **dropped**, not stored |
| 5 | Toll-free "1800 266 9725" becomes a valid-looking mobile | New `normaliseMobile()`: reject anything starting 1800/1860/0xx landline, accept only 10 digits starting 6-9 after removing a leading +91/91/0, and only if those digits appear in the document text. `phoneKey()` unchanged for matching |

### Should-fix, FIXED
- 6: backend attaches only `WHERE customer_id IS NULL`; the browser's own tag always wins.
- 7: new `clients.customer_locked boolean`; set when an advisor untags or retags. Rerun never re-attaches a locked policy.
- 8: create-customer runs inside a transaction with `pg_advisory_xact_lock(hashtext(agent_id))`, then re-checks for a match before inserting.
- 9: a read DOB is kept only if it agrees (within 1 year) with `age_at_entry` + start date (life/term) or `identity.ages` (health). Otherwise null. Read DOB is shown as "read from policy" until the advisor confirms it; birthday reminders use it only after the save.
- 10: family reasons use parameterised i18n keys (`family.reason.middleName {{name}}`), added to en.json and hi.json.
- 11: the new family card uses 14px reasons; the old card's 11px line is fixed in the same commit.
- 12: add `sri, baby, kumari, master` to honorifics; tokens `kaur, singh, devi, bhai, ben, bai, kumar` are **never** used as the matching middle name. Devanagari names: skip family rules (no false match), noted as a gap.
- 13: the middle-name rule tries both orders (surname first and last) only when the surname appears on both names. "Same middle name and surname" is shown as "may be family", not as "siblings". `customers.relation` filled only by the advisor or from the health schedule's printed relation.
- 14: deletion order in `AGENT_TABLES`: `family_dismissals` before `customers`, `families` after. `family_dismissals` FKs `ON DELETE CASCADE`; customer merge moves `family_id` to the kept customer.
- 15: lead lane stays out (fix 1), so `lead_policies` gets nothing new. The life/term prompt change *does* reach it, so the lead save drops the 4 new keys.
- 16: ACCEPTED. Team owners already see customer phone/email by design (teamRoutes.ts:412); auto-fill only fills what an advisor could type.
- 17: bot `redact()` extended to emails and dates.

### Nits
- 18: backfill cost corrected above.
- 19: migration ships as `044_customer_families.sql` + `044_..._check.sql` + `_down.sql`.
- 20: export `HONORIFICS` from customers.ts.
- 21: clash line shows tap-to-call and tap-to-WhatsApp on both numbers.
- 22: bump `DEMO_PROMPT_VERSION` and add the fields to the playground seed.
- `/api/public-report/:uuid`: ACCEPTED, safe while the browser never writes `holder_details` into it. Test asserts it.

### Escalated (work stops on these only)
F1 to F5 in section 10.

### Locked scope
Health + life + term only, advisor portal only. Motor/other lanes, consumer storage, Devanagari
family matching, and the backfill (F3) are separate items.

## 12. Founder decisions (2026-11-30)

| # | Decision | What changes |
|---|---|---|
| F1 | **One-tap confirm** | Exact matches (same mobile/email + same name, or same name + DOB) attach on their own, as in section 11. A NEW customer is never created silently: the policy page shows "New customer: Asha Rao, born 2 May 1977. Add?" with one tap |
| F2 | **A floater stays one customer** | Members are NOT made into customers. Their names, DOBs and relations stay in `clients.holder_details.members` on that policy. The "insured together" family signal is dropped (they are already one customer) |
| F3 | **No re-reading old policies** | No backfill. Old customers get a DOB only from a new upload or by hand |
| F4 | **Gemini price later** | Cost figures stay a range; price env vars stay unset for now |
| F5 | **Yes, plus birthday reminders** | Privacy policy gets one plain line (draft at build, founder approves wording). Birthday reminders added below |

### Birthday reminders (new scope)
Already on `origin/pr-6`: a Birthdays tile on Home (`DashboardNew.tsx:206`, `upcomingBirthdays()` in
`lib/home.ts`, next 7 days) and a "Birthday wishes" WhatsApp draft (`lib/draftMessage.ts:214`).
It reads `customers.dob` only, and no customer has one yet, so **today it never shows**.

Build:
1. **Fill it:** the one-tap confirm saves the read DOB to `customers.dob`; an existing customer
   with an empty DOB gets "Policy says born 5 Mar 1990. Save?".
2. **Floater members too (F2):** Home also lists members from `holder_details.members`, shown as
   "Meera (Asha Rao's daughter)". The wish goes to the customer's phone, worded for the
   member ("Wishing Meera a very happy birthday"). New draft text in en + hi.
3. **Since there is no backfill (F3):** a customer with no DOB shows a small "Add birthday" link on
   their page, so the advisor can fill the old book by hand.
4. Tap-to-WhatsApp on every row (Reachability). A customer's reminder only uses a DOB the advisor
   saved or confirmed. A floater member's DOB is used only if it passed the age cross-check
   (section 11, fix 9); one that failed is dropped, never guessed.
5. Not in scope: pushing reminders to the advisor by WhatsApp/email. Separate item if wanted.
