# LIC policy photo, read with free OCR + Check details screen (T2)

Tier T2: new upload surface, new table (migration 047), personal data (name, date of birth,
nominee on the bond). Replaces the reading engine of the parked plan
`2026-12-03-lic-bond-photo.md` (Gemini) with local Tesseract. Everything else in that plan
(table shape, endpoints, where details show, reversibility) is reused unless changed below.

Status: PLAN. Nothing built. Founder chose "free OCR + check screen" on 2026-12-07.

## 1. Goal

An LIC agent takes a photo of a customer's LIC policy bond. IndSure reads it on our own server
(no paid service), the agent checks and fixes the fields on one screen, and the policy is saved
with the details the LIC sheets never carry: sum assured, maturity date, date of birth, nominee,
term and premium paying term.

## 2. Evidence this rests on (test of 2026-12-07)

39 founder photos (`E:/Documents/Insurance/Policiestotest/Policies for LIC OCR`, real customer
data, never committed, repo is public). WhatsApp-compressed to 1600x900, so a lower bound.
Mix: 2004-05 dot-matrix bonds on watermarked paper, 2020s printed schedules (schedule on page 4
of 26 in one), cover letters, many photos sideways.

Tesseract (eng, the engine already on EC2):
- Plain pass: confidence 30 to 60. Names and addresses read; table numbers mostly lost.
- 2x upscale + grayscale, best 2024 bond: sum assured, both premiums, commencement, maturity,
  date of birth, mode read. **Policy number not read.**
- Old bonds: policy number one digit wrong (the last digit read as a symbol); a 9-digit hit was another code.
- Labels and values come out on separate lines, so "which date is which" needs layout, not text order.

Conclusion the design follows: OCR proposes, the agent decides. Never save a field the agent has
not seen. The policy number is found by matching against numbers the agent already has.

## 3. Design

### 3.1 Flow

1. Policies > LIC: button **"Add policy from photo"** next to "Upload sheet". Also "Add details
   from photo" on `/agent/lic/policy/:no` when that policy has no saved details (expected number
   pre-filled).
2. Agent picks 1 to 3 photos (camera or gallery). In the browser: decode, shrink to 2400 px long
   side, JPEG 0.9. Preview each with a **Turn** button (90 degree steps), because many real photos
   are sideways and turning costs the agent one tap but costs the server two OCR passes.
   HEIC: if the browser cannot decode it, ask for a JPEG/screenshot instead (server cannot decode HEIC).
3. Server: OCR each photo (3.2), extract fields (3.3), run checks (3.4), store a **draft**, return it.
   Takes roughly 10 to 30 s per photo; the screen says "Reading your photo, this takes up to a minute"
   with a progress state per photo.
4. **Check details** screen: every field in an editable box with green / amber / red. Empty = red.
   Policy number and sum assured always need an explicit tick. Each read field shows the small
   crop of the photo it came from (box from OCR word positions), so the agent compares by eye
   without opening the paper again.
5. **Save** turns draft into the policy's details. **Discard** deletes the draft. "Type the details
   instead" opens the same screen empty (no photo).

### 3.2 Reading (server, `services/policyDocs/ocr.ts` gets an image entry point)

- New `ocrImage(buf)`: decode with `@napi-rs/canvas` (already a dependency via pdf.js), grayscale,
  scale so the long side is about 3200 px but never over the existing `MAX_PIXELS` cap
  (3500 x 5000) in `render.ts`, then the same shared worker and queue, same 60 s timeout.
- Orientation: trust the agent's Turn. If the photo is still landscape and the first pass has
  confidence under 40, try the other 90 degree turn once and keep the better one (cap: 2 passes).
- Output: positioned words (as today) + confidence. English only (Hindi pack not installed; the
  schedule's labels and values are in English on every sample).
- Photos are deleted right after reading (D2). Only the crops shown on the Check screen are kept
  with the draft, and only until save/discard.

### 3.3 Extraction (plain code, `services/lic/bondFields.ts`)

- **Policy number**: collect 8 to 10 character tokens, normalise OCR look-alikes
  (O->0, S->5, l/I->1, B->8 only inside digit runs), compare against the agent's own known numbers
  (`lic_due_rows`, `lic_paid_rows`, `lic_policy_customers`). Exactly one known number within
  1 changed digit -> propose it, amber "Looks like policy X from your LIC sheet, please confirm".
  Exact match -> green. Otherwise empty (red), agent types it.
- **Labelled fields**: find the English label words on the page (Sum Assured, Date of Maturity,
  Date of Birth, Date of Commencement, Policy Term / Premium Paying Term, Mode, Instalment Premium,
  Nominee), then take the nearest value of the right shape (date, amount, short code) to the right
  or below the label within the same table cell band. Layout per era is handled by label synonyms
  (old bonds: "Date of Commencement", "Table and Premium Paying Terms"; new: "Basic Sum Assured").
- **From the agent's sheets** once the number is confirmed: plan, mode, premium, commencement,
  name are pre-filled from `lic_due_rows` / `lic_paid_rows` (already trusted data). OCR only has to
  supply what sheets lack. Where both exist and differ: amber, "Your LIC sheet says X".
- Nothing is guessed: no value of the right shape near a label -> empty.

### 3.4 Checks (same as 12-03 plan section 3.3, minus the Gemini flags)

Dates parse and are in order (birth < commencement < maturity), maturity minus commencement =
term +-1, sum assured >= 1,000 and a multiple of 1,000, mode in Yly/Hly/Qly/Mly/SSS, plan number
known to `shared/licPlans.ts`. Each failure turns the field amber; nothing is silently corrected.
Not an LIC schedule (no LIC label words found at all) -> "We could not find the policy schedule
in this photo. Please photograph the page that shows the policy number and sum assured."

### 3.5 Data: migration 047 `lic_policy_bonds`

As 12-03 plan 3.4 (draft/saved, typed columns, `marks jsonb`, RLS on with no policies), changed:
- `read_raw` holds only the extracted field candidates and confidences, not the full page text
  (less personal data at rest; the full text has addresses of everyone on the page).
- `crops jsonb` small JPEG crops (data URLs, under 60 KB total), cleared on save.
- `source` in (`photo`, `typed`).
- Drafts older than 7 days deleted by the daily job.
- Added to `services/accountData.ts` (delete + export).

### 3.6 Where details show, endpoints

As 12-03 plan 3.5 and 3.6, except:
- `POST /api/lic/bonds/read` is **not metered** (D1). Guard instead: per account 20 reads/hour,
  and server-wide one OCR at a time (existing queue). A queue deeper than 6 photos -> 503
  "Busy, please try again in a minute" (EC2 has 908 MB RAM; never more than one OCR worker).
- Bond-only policies (not on any sheet): D3.

## 4. Claims Ledger

| Claim shown | Source of truth |
|---|---|
| Any saved bond field | What the agent saved on Check details |
| Green "Matches your LIC sheet" | equality with `lic_due_rows` / `lic_paid_rows` for that number |
| Amber "Looks like policy X from your LIC sheet" | one known number within 1 digit of an OCR token |
| Plan name | `shared/licPlans.ts` |
| "Read from photo on <date>" / "Typed by you" | `source`, `confirmed_at` |
| "Free" (if said anywhere) | D1 decision + no meter call in the route |

No "AI" or "credits" in copy. Never claim the read is accurate; the screen says
"Please check every field against the bond".

## 5. Blast radius

- `/docs/lic` help page + LIC FAQ: add the photo path.
- Pricing page: nothing changes if D1 = free; do NOT add a "free unlimited photo reading" claim.
- Playground `licSeed.ts`: one demo policy with details; playground never calls the reader
  (demo upload shows a canned draft).
- Privacy page: confirm "policy documents and photos you upload" covers bond details.
- Scanned-PDF OCR path (`extractTextFromPDF`) shares the worker and queue: a burst of LIC photos
  delays policy-PDF OCR. Queue cap above bounds this.
- Excel export LIC sheet: sum assured, maturity, nominee columns.

## 6. Unhappy paths (exercise before ship)

Sideways photo not turned; blurry/cut-off photo; cover letter instead of schedule; Premium Due
sheet photographed; another insurer's bond; HEIC that the browser cannot decode; OCR timeout;
queue full (503); refresh/Back on Check details (draft reopens from "1 photo waiting for your
check"); same policy saved twice (409, ask to replace); number on photo differs from the policy
page it was started from (red, save blocked until fixed); network drop mid-upload (no auto retry);
375 px phone; Hindi UI strings; slow 3G (client shrink keeps upload under 1 MB).

## 7. Reversibility

Discard draft, Remove details (confirm dialog, removes only the bond record), edit any field after
save, account delete + export cover the table, removing a sheet never touches bond records.

## 8. Testing and the accuracy gate

- Unit: `bondFields.ts` on OCR word fixtures (synthetic, no real names) for both layouts;
  look-alike normalisation; 1-digit match picks only a unique candidate.
- Route tests: read (OCR mocked), draft, save, 409, delete, ownership (other agent's id -> 404),
  queue full -> 503, per-hour limit.
- **Accuracy run before ship** (local only, real photos never leave E:): hand-written answer key
  for 8 photos across both eras (policy number, sum assured, commencement, maturity, date of birth,
  premium), kept outside the repo. Report per field: right / wrong / empty. A field that is
  *wrong* more often than 1 in 8 is not pre-filled at all in v1 (shown empty) - a wrong pre-fill is
  worse than an empty box for a 50+ agent who trusts what the screen shows.
- Memory: OCR of a 3200 px photo measured locally for peak RSS; must stay under 500 MB.
- `npm run guard`, backend tsc, frontend build + prerender.

## 9. Release order

SQL for 047 posted in chat, founder runs it -> deploy backend to EC2 (splice licRoutes.ts + new
files; check live routes.ts hash first) -> push pr-6 (beta). Prod (main) only after the founder
tries it on beta with a fresh camera photo.

## 10. Founder decisions

- **D1. Free means not counted.** Recommend: photo reads do not use the reading allowance;
  protected by 20/hour per account and the server queue instead.
- **D2. Keep the photo?** Recommend no: delete after reading; keep only small field crops until save.
- **D3. Policies not on any LIC sheet** (fully paid-up, or another agent's): recommend yes in v1,
  listed in My Policies as "From photo, not on your LIC sheet". Without it, a paid-up policy can
  never be added.
- **D4. Fields.** Recommend: policy number, plan, term, paying term, sum assured, commencement,
  maturity, mode, instalment premium, date of birth, nominee + relationship. Skip address and
  proposer address in v1.

## 11. Finalize: critic findings and decisions (2026-12-07)

Independent critic pass found 1 blocker, 9 major, 5 minor. Each one is resolved below and overrides the sections above where they disagree.

| # | Finding | Resolution |
|---|---|---|
| 1 | BLOCKER: 1-digit match can link a bond to a neighbouring policy (families buy consecutive numbers) and pre-fill the wrong customer's data | **Fixed.** A near number is only *suggested* when the holder name read from the photo also loosely matches that sheet row; otherwise the box is empty. Sheet fields are pulled in only **after** the agent has typed or ticked the number. Unit fixture: two numbers 1 digit apart, true one absent, must give no suggestion. Whether to have a near-match suggestion at all is D6. |
| 2 | Green mark circular for fields copied from the sheet | **Fixed.** Sheet-sourced fields show a neutral "From your LIC sheet" tag. Green only when an OCR value independently equals the sheet value. |
| 3 | Wrong column claims | **Fixed.** Field sources: `lic_due_rows` has mode (Y/H/Q/M/S), doc, inst_prem, lic_term, plan; `lic_paid_rows` has premium, term, risk_date only. Mode on the bond (Yly/Hly/Qly/Mly/SSS/Single) maps to Y/H/Q/M/S; S compared only as "single or SSS", never more specific. |
| 4 | Draft purge only on a 24 h interval reset by every restart | **Fixed.** Expired drafts deleted (a) on every draft read/write for that agent, and (b) by a sweep 2 min after boot plus the daily interval. |
| 5, 6, 8 | Queue claims untrue; one account can hog the worker; "up to a minute" false; proxy timeout risk | **Fixed.** `POST /api/lic/bonds/read` stores the photos in memory for the job, returns the draft id at once with status `reading`; client polls the draft. New shared OCR queue counter in `ocr.ts` counts photos *and* PDF pages; photo reads refused (503 "Busy") when more than 20 pages are ahead. Limits: one active read per account, 10 photos per hour per account. A job whose draft was discarded before its turn is skipped. Copy: "Reading your photo. This can take a few minutes; you can leave this page and come back." |
| 7 | Memory budget unfounded | **Fixed in plan, measured at build.** No server upscale (client sends at most 2400 px; server never enlarges). Before deploy: measure live backend resting RSS on EC2 plus one photo OCR locally; deploy only if the sum stays under 700 MB. pm2 `max_memory_restart` is a separate ops change, proposed, not bundled. |
| 9 | Check-screen edits lost on refresh | **Fixed.** Each field saves on change (debounced PATCH); screen says "Saved as you type. Unsaved checks are removed after 7 days." |
| 10 | D3 blocked by 3 endpoints that require a sheet row | **Fixed.** If D3 = yes: `GET /api/lic/policies/:no`, `GET /api/lic/policy-index`, and `PUT /api/lic/policies/:no/customer` accept a saved `lic_policy_bonds` row as ownership. Added to blast radius. |
| 11 | `@napi-rs/canvas` and `MAX_PIXELS` facts wrong | **Fixed.** Decode with the canvas copy pdf.js already loads (one native library), or measure the second one. Export a pixel cap constant from `render.ts`. |
| 12 | Disk-backed upload, HEIC accepted | **Fixed.** New multer with memoryStorage, JPEG/PNG/WebP only, 3 files, 4 MB each. |
| 13 | `read_raw` kept after save | **Fixed.** Cleared on save with the crops. |
| 14 | Accuracy gate too weak | **Fixed, threshold is D5.** Default proposal: a field is pre-filled only if it was never *wrong* in the sample (empty is fine). Sample raised to all schedule pages in the 39 photos. Token of a different length counts as not a match. |
| 15 | Legibility, language | **Fixed.** Crops tap to enlarge full screen; marks carry text ("Check this", "Matches sheet", "Please fill"), not colour alone; every string added to `hi.json` in the same commit. |

Accepted: English-only OCR. Every sample schedule (both eras) prints labels and values in English; a page with no English LIC labels gets the "could not find the schedule" message and the agent can type.

Scope locked after founder answers D1 to D6.

- **D5. Pre-fill rule.** Recommend: pre-fill a field only if it was never wrong in the accuracy run; otherwise leave it empty for the agent.
- **D6. Near-match policy number.** Recommend yes, only with the name check of finding 1.

## 12. Founder answers (2026-12-07) - scope LOCKED

- D1: **Free, not counted** against the reading allowance; 10 photos/hour per agent + one active read.
- D2: **Delete the photo after reading**; crops kept only until save/discard.
- D3: **Yes**, policies not on any sheet can be saved ("From photo, not on your LIC sheet"); the three endpoints in finding 10 change.
- D6: **Suggest near-match** policy number only with the name check; agent must tick.
- D4 (fields) and D5 (pre-fill only fields never wrong in the accuracy run): not asked separately, recommended defaults stand unless the founder says otherwise.
