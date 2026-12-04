# Advisor portal: cashless hospitals in calculator, compare, customer, claims, menu (T2)

Date: 2026-12-03. Branch: feat/hospital-locator-2026-12-01 (worktree E:/Indsurefi/_wt-hosp), on top of pr-6 ece47ba.
Founder: "Yes, all of them" (calculator, compare, customer page, claims desk, a finder button in the portal).
Mockups: canvas Km6N7r3NzSqoJungKiUu4Q, page "Advisor portal" (AdvCalc, AdvCompare, AdvCustomer, AdvClaim, AdvFinder).

## 1. Goal

Wherever an advisor is talking about a health insurer for a customer, they can see in one tap how many
hospitals in the customer's city are on that insurer's list, open the list, and check a named hospital.

## Scope

Shared (frontend only, no backend change):
- `lib/hospitals.ts`: `insurerSlug(name)` moves here from PolicyAuditReport (same rules: life insurers
  return null, tata[\s-]*aig, apollo munich = HDFC ERGO). `fetchMeta()` caches /api/hospitals/meta once per
  page load (one promise), so 3 calculator picks do not fetch it 3 times. `cityForSearch` moves here too.
- `components/hospitals/InsurerHospitals.tsx` (new): one line for one insurer + city:
  "384 hospitals in Pune on Star Health's list" + "See the list" (opens HospitalPanel). Renders nothing
  when the insurer is not one of our lists, the city is missing or unknown (400), or the count is 0.

Placements:
1. Calculator result (components/agent/PlanMatch.tsx): under each of the top-3 pick cards, the line for
   that pick's insurer and the calculator's city (inputs.city). Advisor portal only (PlanMatch already is).
2. Compare (pages/agent/Compare.tsx uploaded + CatalogCompare.tsx): new `CompareHospitals` card under the
   comparison. City box prefilled from the advisor's profile location (first part), editable. One line per
   side's insurer, and "Is a hospital on these lists?" which searches each insurer by name and says, per
   insurer, "On the list" (with area) or "Not found on the list we hold". Sides whose insurer we hold no
   list for say so once ("We hold no hospital list for X").
3. Customer page (pages/agent/CustomerDetail.tsx): new card "Cashless hospitals near {city}" above the
   policies table: one line per distinct health insurer among the customer's health policies. No city on
   the customer = a short line "Add a city to see hospitals" (the edit form already has city).
   No health policy from an insurer we hold = card hidden.
4. Claims desk (pages/agent/ClaimDetail.tsx): when the claim has an insurer and a hospital name, a strip
   under the header stats: "Is {hospital} on {insurer}'s list?" searched by name across India (no city on
   a claim). Answers: on the list (city + area of up to 3 matches, "and N more"); not found on that list
   but on other insurers' lists by name; not found anywhere (names differ, ask the TPA). Never "covered".
5. Portal menu: Services > "Cashless hospitals" -> /agent/hospitals, the same finder page inside the
   portal layout (no public header/footer). Free plan too (the public page is free). Details links open
   the public hospital page in a new tab.

i18n: every new string in en.json + hi.json. NOT in scope: PDFs (calculator/compare/family), WhatsApp bot,
consumer app, lead pages.

## 2. Claims ledger

| Claim | Source | Verified |
|---|---|---|
| "N hospitals in City on X's list" | /api/hospitals/search?insurer=&city= -> total | live API 2026-12-03 |
| list date | /api/hospitals/meta insurers[].listDate | live |
| name check across India | /api/hospitals/search?insurer=&q= (no city works) | live: "ruby hall" star_health total 2 |
| on other insurers' lists | same q without insurer, names checked (address matches excluded) | as report panel |
| insurer of a pick / policy / claim | free-text insurer name -> insurerSlug() | rules shared with the report |

Wording rule as the report: "on X's list we hold, dated D"; never "covered"/"not covered"; name misses are
not proof of refusal.

## 3. Blast radius

- PolicyAuditReport imports the moved helpers (behaviour unchanged).
- PlanMatch is used only by AgentCalculator. Compare pages, CustomerDetail, ClaimDetail: additive cards.
- AgentLayout nav gains one item (desktop rail + phone drawer use the same NAV list).
- New route /agent/hospitals inside AgentProtectedRoute (not PaidOnly).
- hospitals.tsx gains an `embedded` prop; the public /find-provider is unchanged when it is false.
- Playground: /api/hospitals/ already passes through to the real API, so demo pages show real lists.

## 4. Unhappy paths

- Insurer free text unknown/misspelled -> line hidden (calculator, customer); compare says "no list held".
- City missing/unknown -> hidden; compare shows its city box empty with a hint.
- API down -> hidden, no error text (compare check shows "could not check just now").
- Many matches for a hospital name in the claims check -> top 3 + "and N more", link to finder with q.
- Phone 375px: lines wrap, 44px targets, panel is the bottom sheet.
- Hindi: all labels; hospital and insurer names stay as listed.

## 5. Reversibility

Read-only, no storage, no backend. Revert the commit.

## 6. Founder decisions

None needed: placements follow the mockups the founder approved by saying "all of them".

## 7. Critic decision log

| # | Finding | Decision |
|---|---------|----------|
| 1 | Insurer and city regexes were typed through a shell patch script and lost their backslashes | Fixed: moved to `shared/hospitalMatch.ts` with a unit test that imports the real file |
| 2 | Embedded finder shared links and hospital links would leave the portal | Fixed: share link always `/find-provider?...`; hospital pages open in a new tab inside the portal |
| 3 | Global API limit is 300 requests per 15 minutes per IP | Fixed: one cached city call per page (`getHospitalsJson`), failures evicted |
| 4 | Claims have no city field; "Kokilaben Hospital" across India can be a different hospital | Fixed: city from "Name, City" text, else the customer; with no city, list the cities and never say "on the list" alone |
| 5 | Hooks inside early-return pages | Fixed: each placement is its own component; `useSEO` stays unconditional |
| 6 | Free-text city that the lists do not know | Fixed: hint shown; compare hides the name check for an unknown city |
| 7 | Short insurer names ("Star", "Care", "ABHI") | Fixed: matched; life insurers return none |
| 8 | Robots and preload | Fixed: `Disallow: /agent/hospitals`; route added to `ROUTE_BY_PATH` |
| 9 | Two plans from one insurer gave two lines | Fixed: deduped by insurer |
| 10 | Expired and non-health policies on the customer page | Fixed: health and not expired only |
| 11 | Insurer label | Fixed: label from the list metadata |
| 12, 13 | Phone width and Hindi | Checked at 375px and in Hindi on every placement |

## 8. Found while testing (2026-12-03)

- CHL in Indore has two branches on different lists (Scheme 114 is on Care Health's, AB Road is not). The claims line now adds "N other hospitals by this name in Indore are not on it, so check the address."
- Area equal to city printed "(Bhopal, Bhopal)": the area is dropped when it repeats the city.
- Only 25 rows come back per search, so a miss on a cut-short page now says "many match" instead of "not found" (claims and compare).
- The finder switched layout by window width, so inside the portal (sidebar takes about 260px) the search box squeezed into four columns at 1025 to 1280px windows. `<main>` is now a size container and the 14 `lg:` classes became `@5xl:` (1024px of the page's own width); the side-map check measures `<main>` with a ResizeObserver. The public page keeps the same 1024px switch point (a desktop scrollbar can make it about 15px later). The full-screen map sits outside `<main>`, so the container does not trap it.
