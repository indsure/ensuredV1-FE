# Compare and calculator: richer hospital parts (T2)

Founder, 2026-12-04: "Both bhai, the hospital parts and the whole pages". This plan is the
hospital parts only. The whole-page look is a mockup on the canvas
(Km6N7r3NzSqoJungKiUu4Q, page "Compare + calculator, new look") and waits for his pick.

## 1. Goal

Make the hospital parts in compare and the calculator picks match the 12-03 boards
(AdvCompare, AdvCalc), within the wording rules:

- Compare (advisor `/agent/compare/quotes` uploaded, `/agent/compare` catalogue): hospitals move
  from a separate card under the table into the table itself, as a "Cashless hospitals in
  {city}" section with two rows:
  1. "How many hospitals in {city} are on the list we hold?": one cell per plan, count,
     list date, "See the list" (opens the existing HospitalPanel).
  2. "Is a hospital in {city} on these lists?": name box in the label cell, one result per
     plan: "On the list: {name}, {area}" (green) or "\"{name}\" not found on the list we hold"
     (neutral grey, never red: red means a term that costs money).
- Calculator plan picks (advisor `/agent/calculator`, PlanMatch): each pick card gets a
  hospital box (city count + See the list, or "We hold no hospital list for X"), and one
  "Hospital the family uses" box above the cards checks a name against every pick.

Out: pincode rows (neither screen has a pincode), the board's "Talking point" box (a new
comparative claim), public pages (no hospital rows on /compare or shared links).

## Scope

- `components/ComparisonView.tsx`: optional `extra` prop (head, rows of label + one cell per
  plan, foot). Rendered in the tablet-up table AND the phone cards. Absent = output unchanged.
- `components/hospitals/hospitalChecks.tsx` (new): `useNameCheck(city, slugs)` (one search,
  every list), `HospitalCountCell` (one cell; shares the cached city call).
- `components/hospitals/CompareHospitals.tsx`: becomes `useCompareHospitalBlock(insurers)`,
  returning the `extra` block.
- `pages/agent/Compare.tsx`, `pages/agent/CatalogCompare.tsx`: pass `extra`, drop the card.
- `components/agent/PlanMatch.tsx`: hospital box per pick + family hospital check.
- en/hi strings under `hosp_cmp`.

## 2. Claims ledger

| Words on screen | Source of truth |
|---|---|
| "{n} hospitals", per plan | `/api/hospitals/search?city=` insurerCounts, the same call the lines use today |
| "List of {date}" | `/api/hospitals/meta` listDate |
| "On the list: {name}, {area}" | a hospital in the 25 rows returned whose name has every typed word and whose `insurers` holds this plan's slug |
| "not found on the list we hold" | no such row AND the search was not cut short (total <= rows returned) |
| "We hold no list for X" | `insurerSlug(X)` is null (not one of our 15) |
| "On the list for {n} of {m} plans" | count of the per-plan hits above, m = plans with a list we hold |

## 3. Blast radius

- ComparisonView is shared by public `/compare`, `/compare/catalog` and shared links. The prop
  is optional and only the two advisor pages pass it, so public output must stay byte-for-byte
  the same. Verify public `/compare` and a shared link after.
- The API limit (300 per 15 min per address): the count cells reuse the one cached city call;
  a name check is one call for every plan. No dedupe needed for cost.
- `InsurerHospitals` stays (customer page uses it). `CompareHospitals` card goes.

## 4. Unhappy paths

- No city on the advisor profile: head shows the city box and "Type a city..." only, no rows.
- City the lists do not know: head says so, no rows, no name check.
- Count call failed: cells show nothing, head says "could not load", no name check.
- Search cut short at 25 rows: "{n} hospitals match. Type more of the name." No per-plan
  misses on a cut-short page.
- Insurer with no list: count cell and check cell say "no list", never a zero.
- Two plans from one insurer: both cells show the same count and the same result.
- Calculator with no client city: no hospital box at all (as today).

## 5. Reversibility

Frontend only, no migration, no backend change. Revert the commit.

## 6. Founder decisions

None needed for this part. The whole-page look is the founder's pick on the canvas.

## 7. Critic decision log

An independent critic read this plan and the draft code (2026-12-04). Every point was
checked against the code or hospitals.json before acting.

| # | Finding | Verdict | What changed |
|---|---|---|---|
| 1 | False green: "K.E.M. Hospital" sent "k e m"; the server drops 1-letter words and returned the whole city, and the client found k, e, m inside "Dr. Makan Surgical..." | ACCEPTED (confirmed on real data) | Name rules moved to `shared/hospitalMatch.ts` with tests: initials joined ("kem"), words under 2 letters dropped, a returned name must have each word at the start of a word ("sai" no longer finds "Rasai Eye Care"). |
| 2 | False "not found": city words ("Ruby Hall Pune"), Hindi letters | ACCEPTED | The city's own words are dropped before searching; Hindi-only input says "Type the name in English letters". Real data: "Ruby Hall Pune" now finds Ruby Hall on all three lists. |
| 3 | 25-row cut-off turned the whole check into "many" and hid real hits; address fall-back made "N hospitals match" false | ACCEPTED | Per plan: on the list, not found (sure when the list's own name-match count is 0), or "Many names match on this list" past the cut. A search that matched no name (address fall-back) is read as not found on every list. No extra calls. |
| 4 | Insurer not read (null): count cell blank, check cell said "No list we hold" | ACCEPTED | Both cells say "Insurer not read from this policy". |
| 5 | Section inside the sideways scroller; name box squeezed in the 150px label column | ACCEPTED | The section is its own card under the table: city and name boxes full width in its head, rows in their own scroller with the same columns and the plan names on top. Phone cards unchanged. |
| 6 | Text under 14px; old lists not flagged | ACCEPTED | List date and the pick heading at 14px; a list over a year old reads "List of {date}, more than a year old" in amber. |
| 7 | No retry after a failed count | ACCEPTED | `retryHospitalCounts()` re-asks every count on the page together (cells and section never disagree); "Try again" button. |
| 8 | Calculator showed nothing for loading / unknown city / failed | ACCEPTED | One status line above the picks (spinner, unknown city, failed + Try again). |
| 9 | Screen reader: cells do not name their plan; summary does not say which | ACCEPTED (partly) | Each answer cell starts with a hidden insurer name; the spoken summary names every insurer's answer; spinners carry hidden text. Table roles for the whole comparison grid are out of scope (the grid predates this work). |
| 10a | Heading "Cashless hospitals in {city}" reads as a promise | DECLINED | Same wording as the shipped customer page ("Cashless hospitals near {city}") and the approved boards; every cell under it says "on the list we hold". |
| 10b | "On the list:" and "0 of 3 plans" wording; wrong route in this doc | ACCEPTED | "On the list we hold: ...", a "Not found on any list we hold..." line for 0, and `/agent/compare/quotes` above. |

Added while testing: when more than one hospital name matches ("Care" in Indore), a line
says "More than one hospital name matches. Check the name shown for each plan." The pick
cards go three across only from 1280px (at 1024px beside the sidebar each card was ~160px
and the answer broke mid-word).

Second review (after the first commit), both confirmed and fixed:
- The hospital panel's "found only in the address" line and its "on another insurer's
  list" check used the new strict word-start test, so a mid-word search ("ockhardt")
  could read as an address match. They now use the search's own test
  (`searchFindsByName`). Checked: "ockhardt" in Nagpur finds Wockhardt Heart Hospital.
- Dropping the city's words let "Indore Eye Hospital" go green on any eye centre. A name
  holding every typed word now wins; the shorter words count only when every row is in
  view. Real data: "Lucknow Eye Hospital" (74 eye names) now reads "Many names match"
  instead of a wrong green, and that line points to See the list, where the full list
  can be searched.
- The calculator has no city box, so its unknown-city line is "We could not find
  "{city}" in our hospital lists." without "try the town name".

Checked in the demo: compare (desktop, phone, Hindi, failed then Try again via a forced
503, Hindi-typed name), calculator (1024px, phone, Hindi, unknown town Vasco da Gama),
claims desk check (CHL Indore). Public /compare and shared links: by code only (they
pass no `extra`, and the table markup without it is unchanged). "Insurer not read" is
by code only (needs an uploaded policy with no insurer read).

Known limit (follow-up, backend): the server matches plain substrings, so a search for
"kem" does not find a list that writes "K E M Hospital" (Kotak and Zuno in Pune). Those
cells read grey "not found", never a false green. The search also matches the city, so a
hospital named after its own city ("Lucknow Eye Hospital") cannot be pinned down by name
in a big city and reads "Many names match". Fix both in filter_engine.ts (join initials
in `nameCity` and the query; an option to match the words in the name only) and deploy
to EC2.
