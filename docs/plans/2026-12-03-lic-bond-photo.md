# Upload LIC image: read the first page of an LIC policy bond (T2)

Tier T2: new upload surface, new table (migration 046), a paid Gemini call, personal data
(name, date of birth, nominee, address on the bond).

Status: PLAN. Nothing built. Critic pass and founder decisions below.

## 1. Goal

An LIC agent photographs the first page of a customer's LIC policy bond (the "Schedule of the
Policy"), IndSure reads it, the agent checks the fields on one screen, and the policy is saved
with its full details: sum assured, plan, term, premium, maturity date, nominee.

Today the agent only gets what the Premium Due and Commission sheets carry (policy number, name,
plan, mode, premium, dates). The sheets never carry sum assured, maturity date, date of birth or
nominee, and a policy that is fully paid up and never on a due list does not exist in IndSure at all.

## 2. What exists, and what is reused

| Piece | Where | Reuse |
|---|---|---|
| LIC sheet reader (text PDFs only, no OCR) | `backend/server/services/lic/parseSheets.ts` | Not changed. A bond is a different document. |
| LIC routes, policy detail, policy index | `backend/server/licRoutes.ts` | Extended (new endpoints, detail reads the bond). |
| Policy to customer link, keyed on policy number | migration 045 `lic_policy_customers` | Same keying for the new table. |
| Gemini image call + usage ledger (`image_ocr`) | `routes.ts` `ocrWithGemini` | Pattern reused, but a new structured call (see 3.2). |
| Photo upload limits + allowed types (jpeg/png/webp/heic/heif, 8 MB, 8 files) | `routes.ts` `advisorUpload` / `ADVISOR_ALLOWED_MIME` | Same limits, 3 files max. |
| Reading allowance (Free 20 lifetime, Agent 50/month) + reserve-then-refund | `routes.ts` `ensureOcrBalance`, `reserveCheck` on `agent_ocr_credits` | Same meter (founder decision D1). |
| Plan names by number | `shared/licPlans.ts` `getLicPlan(no)` | Validates the plan number read off the bond. |
| Account delete + export | `backend/server/services/accountData.ts` table list | New table added there. |

## 3. Design

### 3.1 The flow

1. **Policies > LIC** gets a second button next to "Upload sheet": **"Upload LIC policy photo"**
   (Hindi string in the same commit). Also on the LIC policy detail page as "Add policy photo"
   when that policy has no bond details yet, with the policy number pre-filled as the expected one.
2. Agent picks 1 to 3 photos (camera or gallery) of the first page. The browser shrinks each photo
   to about 2000 px on the long side, JPEG, before sending (phone photos are 4 to 12 MB; 8 MB is
   the server limit). HEIC is sent as is if the browser cannot decode it.
3. Server reserves one reading entry, sends the photos in ONE Gemini call that returns JSON (3.2),
   then runs the checks (3.3). Failure of the call or an unreadable page refunds the entry.
4. The result is saved as a **draft** (3.4) and the agent lands on the **Check details** screen:
   every field in an editable box, each with a green / amber / red mark (the same marks the policy
   reader uses, see project memory "Reader confidence"). Red fields are empty and must be filled or
   cleared on purpose. Policy number and sum assured always need an explicit tick, even when green.
5. **Save** turns the draft into the policy's bond record. **Discard** deletes the draft.
6. After save: the policy detail page shows the bond fields, and if no customer is linked, offers
   "Link to a customer" / "Create customer from this policy" (name + date of birth pre-filled).

### 3.2 Reading the photo

One call, structured output (`responseMimeType: application/json` with a schema), so there is no
second "transcribe then extract" call. The prompt asks for exactly these fields, each as
`{ value, seen: true|false }`, with `seen=false` when the field is not on the page (never guessed):

- policy number, date of commencement (D.o.C), plan number, policy term, premium paying term
- name of life assured, date of birth, age at entry, "age admitted" (yes/no)
- proposer name (when different), nominee name + relationship
- sum assured, mode (Yly/Hly/Qly/Mly/SSS), instalment premium, due dates of premium (day/month list),
  date of last premium, date of maturity
- branch code, agent code
- a flag: is this an LIC policy schedule at all (yes/no), and is the page cut off or blurred (yes/no)

Field list is from general knowledge of LIC bonds and MUST be checked against real sample photos
before the prompt is frozen (D3). Older bonds (8xx era and before) are laid out differently.

Model: the same `GEMINI_MODEL` env as the rest. Logged to `gemini_usage_log` with feature
`lic_bond_read`, so cost per photo is measured from the ledger, not assumed.

### 3.3 Checks after reading (plain code, no AI)

Each check sets a field amber or red; none silently corrects a value.

- Not an LIC schedule (flag) → refuse, refund, "This does not look like the first page of an LIC
  policy. Please take a photo of the page with the policy number and sum assured."
- Policy number: digits only, 9 digits (LIC's format; also accept 6 to 12 like 045's check, amber
  outside 9). If the agent came from a policy page, mismatch with the expected number = red.
- Plan number known to `getLicPlan` → green, shows the plan name; unknown → amber.
- Dates parse, D.o.C before maturity, D.o.C after date of birth, maturity minus D.o.C equals the
  term (± 1 year) → else amber.
- Age at entry equals D.o.C minus date of birth (± 1) → else amber.
- Mode is one of the five → else red.
- **Cross-check with the agent's own LIC sheets** when that policy number is already there
  (`lic_due_rows` / `lic_paid_rows`): plan number, mode, D.o.C, instalment premium and holder name
  (loose match: same words in any order, initials allowed). Agree → green. Disagree → amber with
  "Your LIC sheet says X". This is the strongest check we have and it is free.
- Sum assured: a number, at least Rs 1,000, a multiple of 1,000 (LIC sums assured are) → else amber.

### 3.4 Data (migration 046, server-only like 043 and 045)

`lic_policy_bonds`
- `agent_id uuid` FK agents ON DELETE CASCADE, `policy_no text` CHECK `^\d{6,12}$`
- `status text` CHECK in (`draft`, `saved`); a draft has `policy_no` possibly empty, so the key is
  `id uuid` PK with a partial unique index on (agent_id, policy_no) WHERE status = 'saved'
- the fields of 3.2 as typed columns (dates as `date`, money as `numeric(12,2)`, plan/term as int)
- `marks jsonb` (green/amber/red per field, and why), `read_raw jsonb` (what the reader returned,
  for support and for tuning the prompt; personal data, so covered by delete/export like the rest)
- `source text` (`photo` | `typed`), `created_at`, `confirmed_at`, `updated_at`
- RLS on, no policies, REVOKE ALL from anon/authenticated.

Keyed on policy number, not on a sheet row, for the same reason as 045: sheets are replaced
every month and removable; the bond record must survive both.

Drafts older than 7 days are deleted by the existing daily job (or a new line in it), so an
abandoned read does not keep personal data.

### 3.5 Where the bond details show

- **LIC policy detail** (`/agent/lic/policy/:no`): new "Policy details" block above payment history
  (sum assured, plan + name, term / paying term, maturity date, nominee, date of birth), with
  "Edit" and "Remove details" (confirm dialog; removes only the bond record, not the sheet rows).
- **Bond-only policies** (photo uploaded, policy not on any sheet yet): today the detail endpoint
  404s and the My Policies merge reads only sheet rows. Both must include bond records:
  `GET /api/lic/policies/:policyNo` returns the bond when no sheet row exists, and
  `/api/lic/overview` + `/api/lic/policy-index` list bond-only policies with status "No sheet yet".
- **Excel export** (`frontend/client/src/lib/exportPolicies.ts`) LIC sheet: add sum assured,
  maturity date, nominee columns.
- **Home**: no change in v1. (Total cover tile excludes LIC on purpose, memory 2026-12-02. Adding
  LIC sum assured to it is a separate founder call, not part of this.)

### 3.6 Endpoints

- `POST /api/lic/bonds/read` (multipart, 1 to 3 images, optional `expectedPolicyNo`) → draft id +
  fields + marks. 402/403 `NO_OCR_CREDITS` with the existing friendly message when out of entries.
- `PATCH /api/lic/bonds/:id` (agent edits) and `POST /api/lic/bonds/:id/save` (draft → saved;
  if a saved record for that policy already exists, 409 with both, UI asks "Replace the details
  saved on <date>?").
- `DELETE /api/lic/bonds/:id` (discard draft or remove saved details).
- All check `agent_id` ownership; ids are uuids; same `requireAgent` as the other LIC routes.
- Per-account rate limit: reuse the upload limiter (memory 2026-10-29), at most 30 reads/hour.

## 4. Claims Ledger

| Claim shown | Source of truth |
|---|---|
| Any bond field (sum assured, maturity, nominee...) | What the agent saved on the Check details screen, which started from the photo read |
| Green mark "Matches your LIC sheet" | equality with `lic_due_rows` / `lic_paid_rows` for that policy number |
| Plan name next to plan number | `shared/licPlans.ts` |
| "N readings left" | `agent_ocr_credits.balance` (same as data-entry lanes) |
| "Read from photo on <date>" / "Typed by you" | `source`, `confirmed_at` |

No "AI" or "credits" in the copy (house rule): "reading", "readings left", "Check details".

## 5. Blast Radius

- `/docs/lic` help page and the LIC FAQ say the LIC page works from two PDFs: add the photo upload.
- The LIC sheet upload error "upload the PDF from the LIC agent portal" stays true (sheets still
  need PDFs) but agents who photograph a sheet should be told sheets cannot be read from photos.
- Pricing page "data-entry readings" lines: a bond read draws from the same allowance (if D1 = yes),
  say so in the pricing FAQ.
- Playground `licSeed.ts`: add one demo policy with bond details so the demo shows the new block;
  the playground must never call the real reader.
- Privacy policy: bonds add date of birth, nominee and address to what an advisor stores. Check
  the privacy page's list of stored data covers "policy documents and photos you upload".
- WhatsApp bot: no change in v1 (it does not read LIC bonds). Noted as a later item.

## 6. Unhappy paths (must be exercised before ship)

- Blurry / cut-off photo → amber everywhere or "page is cut off" message; entry refunded only when
  nothing usable was read (rule: refund when the schedule flag is no or the policy number is not seen).
- Wrong document (premium receipt, a sheet, another insurer's bond) → refused, refunded.
- Photo of the Premium Due or Commission sheet → "Sheets need the PDF from the LIC agent portal."
- Gemini error / timeout → refunded, "Could not read the photo. Please try again."
- Out of readings → existing NO_OCR_CREDITS message; manual "Type the details instead" still works
  (free, `source=typed`).
- Refresh or Back on Check details → draft is on the server, the LIC page shows "1 photo waiting
  for your check" and reopens it. No second charge.
- Same policy photographed twice → 409 on save, replace asks first.
- Policy number on photo differs from the policy page it was started from → red, save blocked
  until the agent fixes or confirms.
- Network drop mid-upload → client retries nothing automatically (a retry would charge twice);
  shows "Upload failed, try again".
- 375 px phone, Hindi, slow 3G (photos shrunk before upload), HEIC from iPhone.

## 7. Reversibility

- Discard draft, Remove details (confirm), Edit any field after saving.
- Account delete and Download my data cover `lic_policy_bonds` (accountData.ts entry).
- Removing an LIC sheet upload never touches bond records.
- If photos are kept (D2), they are removed with the bond record and with the account, using the
  same storage-deletion path fixed in memory "Storage deletion gaps 2026-11-28".

## 8. Testing

- Unit: the checks of 3.3 with fixture JSON (good read, wrong doc, mismatched sheet, bad dates).
- Route tests with the Gemini call mocked (reserve, refund on failure, draft, save, 409, delete,
  ownership: another agent's draft id returns 404).
- Real-photo accuracy run: only on founder-supplied samples, only with a key the founder names for
  it (NEVER the founder's personal Gemini key, standing rule), results compared to a hand-written
  answer key kept outside the repo (repo is public; sample photos are real customer data and are
  never committed, same as `E:/Policiestotest/LIC`).
- `npm run guard`, backend tsc, frontend build + prerender.

## 9. Release order

Run migration 046 (SQL posted in chat) → deploy backend to EC2 (splice licRoutes.ts, never
overwrite routes.ts blindly) → push pr-6 (beta). Prod (main) only after the founder tries it on beta.

## 10. Founder decisions (escalated, not guessed)

- **D1. Cost.** Recommend: one bond read = one reading from the existing allowance (Free 20 lifetime,
  Agent 50/month), same as other photo readings. Typing the details by hand stays free.
- **D2. Keep the photo?** Recommend: do NOT keep it in v1. Read, let the agent check, save the
  fields, delete the photo. Less personal data stored, nothing new to delete. Keeping it (so the
  agent can view the bond later) is an easy v2.
- **D3. Samples.** Need 3 to 5 real first-page photos across eras (old 1xx/8xx, 9xx, new 7xx),
  ideally with the right answers written down. The prompt and field list are frozen only after this.
- **D4. Field list.** Confirm the fields in 3.2 are what agents want, especially whether address
  and proposer are needed (recommend: skip address in v1, less personal data).
