# Hospital locator rebuild (2026-12-01), tier T2

## Goal
A 50+ user can answer "does my insurer give cashless at this hospital?" and
"which cashless hospitals near my pincode take my insurer?" in one search,
with numbers that are true.

## What changes
1. **Data.** `backend/scripts/build-hospital-networks.mjs` re-parses the 15
   insurer lists in `raw_text/` into `hospitals.json` (82,344 hospitals, one row
   per hospital with every insurer that takes it; one spelling per city; junk
   rows dropped; wrong states fixed from the pincode area). Replaces
   `insurance_hospital_networks.json`, `indexes.json`, `aggregates.json`
   (57 MB, deleted). New India is left out: our only list is from 2018 with
   names only, no address or pincode.
2. **API** (`filter_engine.ts` + `routes.ts`, all public, read-only):
   - `GET /api/hospitals/meta`: insurers (name, list date, hospital count),
     states with their cities, build date.
   - `GET /api/hospitals/search?insurer=&q=&state=&city=&pincode=&offset=`:
     needs a name (3+ letters), a 6-digit pincode, or a city. Returns total,
     25 hospitals per page, and per-insurer unique counts for that area.
     Pincode search also returns "nearby" hospitals (same first 4 digits).
   - `GET /api/hospitals/filter` kept for the policy report, now with a real
     `unique_hospital_count`. `/api/hospitals/samples` removed (its only caller
     was the card being deleted).
3. **Page** `/find-provider` rebuilt: pick insurer (or "any") -> type hospital
   name or pincode -> optional state/city. Clear yes/no line when insurer +
   name given. Each result: name, address, city + pincode, which insurers take
   it, "Open in Maps" link. Insurer list dates shown; lists older than 12
   months flagged. State kept in the URL so Back and sharing work. English +
   Hindi. Old podium / comparison tray / insurer cards deleted.
4. **Policy report** hospital count uses the unique count, not the sum.

## Claims ledger
| Claim | Source | Verified |
|---|---|---|
| "N hospitals" anywhere | `hospitals.json` unique rows for the query | at build |
| Insurer list + "list dated X" | `meta.insurers[].listDate` from "Last updated on" line of each list | 2026-12-01 |
| Snapshot figures (total hospitals, insurers, cities) | computed from `meta` at runtime, not typed | runtime |
| "Cashless at this hospital" | the insurer's own published list; page says lists change and to confirm with insurer/TPA before admission | n/a |
No phone numbers or helplines: we hold none that are verified, so none shown.

## Blast radius
- `PolicyAuditReport.tsx` uses `/filter` (shape kept, count fixed).
- SEO entry `seoFor("/find-provider")` and prerender: meta copy may mention
  "compare insurers by hospital count"; re-check.
- Insurer list hard-coded on the page (Max Bupa, Future Generali, Kotak Health)
  removed, comes from meta.
- `hosp.st1..st4` snapshot copy in en/hi json carried unverified numbers; replaced.
- Mixpanel route mapping for `/find-provider` untouched.
- EC2 deploy must ship `hospitals.json` and stop needing the three old files.

## Unhappy paths
Empty result (say so plainly, suggest nearby pincode or removing the insurer);
name typo (match on words, not exact string); API down (message + retry);
slow 3G (one 25-row page, no per-card fetches); 375px; browser Back/refresh
(URL state); Hindi.

## Reversibility
Read-only feature. Revert = revert the commit; old JSON is in git history.

## Critique outcomes (independent critic, 2026-12-01)
- Duplicate merge too weak (Lilavati 4x in 400050): FIXED. Names now merge in
  a pincode on their distinctive words plus a shared address, stricter when one
  name only contains the other. 82,344 rows -> 47,336 hospitals.
- "Insurer's own list" was an unproven claim: copy now says "network lists",
  never that each insurer gave us the file. Source still unknown, see below.
- A flat "No" would be false when spellings differ: the page says "we could
  not find it on X's list", suggests fewer words or a pincode, and shows which
  other insurers list it.
- Address-only matches ("Adjacent To Ruby Hall Clinic"): name + city first,
  address only when nothing matches by name.
- Policy report matched the insurer against the insured people's names: now
  uses the report's insurer name and shows nothing without a confident match;
  tile relabelled "on any insurer's cashless list".
- rules.md bars rate-limit middleware: removed; every input is validated
  against the data instead.
- Cities in the wrong state, one-letter spelling splits, army pincodes (9xxxxx),
  glued row numbers, stray "-" and "Www ..." text: fixed in the builder.
- Missing insurers (New India, PSU insurers, SBI, Chola, IFFCO, Royal
  Sundaram, Generali Central ...) named on the page.

## Founder decisions
- New India left out until a current list is downloaded (step 3 later).
- Lists older than 12 months (Zuno 2024-05, Universal Sompo 2024-09) shown
  with a warning rather than hidden. The four lists dated 2025-12-08 cross a
  year on 2026-12-08, and the rest on 2027-01-18: refreshing them is due now.
- OPEN: where the raw lists came from. All 15 share one layout and the same
  "as per the discretion of the Insurer" line, so they look like one
  aggregator's export, not the insurers' own files.
