# Site motion touches (2026-12-15)

Tier: **T2** (two of the four add public claims). Target: `pr-6` (beta.indsure.in) only. Not `main`.
Mockups the founder approved ("yes push"): canvas https://claude.ai/artifact/2sGYjfGiumAxxrQSYtNd1S,
page "Real screens: today vs future". Website only: one responsive site, so desktop and phone
browsers (Android Chrome included). The phone app (`feat/mobile-app`, Expo) is separate code,
has none of these pages, and its hospital filters already wrap (`mobile/app/individual/hospitals.tsx:118`).

## 1. Goal

Four small changes, one commit each so any one can be dropped:

| # | Where | Change |
|---|---|---|
| A | `/` closing band, "Once and for all." | Teal light sweeps across the line twice when it scrolls into view, then stops. |
| B | `/policychecker` hero line 1 | "The fine print," rolls through "The exclusions," "The room limit," "The co-pay," and settles back on "The fine print,". One pass, then still. |
| C | `/policychecker` hero, under the trust row | A slow moving strip of the 17 insurer names we have plan guides for, label "Plain-English guides to plans from". Each name links to `/insurance`. |
| D | `/find-provider` and `/agent/hospitals` filter row | On narrow screens the row wraps instead of scrolling sideways, so all filters show. Wide screens already wrap (`@5xl:flex-wrap`), so desktop is unchanged. |

## 2. Claims ledger

| Claim shown | Source of truth | Verified |
|---|---|---|
| "The exclusions, translated." (the report explains exclusions) | Already claimed on the same page: `pcl.i5` "Permanent exclusions", `pcl.faq_a1` "... permanent exclusions ..."; report flags condition exclusions `PolicyAuditReport.tsx:509` | 2026-12-15 |
| "The room limit, translated." | Report row `rpt.room_rent` "Room Rent Limit", `PolicyAuditReport.tsx:1756` | 2026-12-15 |
| "The co-pay, translated." | Report row `rpt.copay` "Co-Payment", `PolicyAuditReport.tsx:1773` | 2026-12-15 |
| "Plain-English guides to plans from" + 17 names | Every name has at least one guide in `data/insurance-pages.ts` (`INSURANCE_PAGES[].insurers`). The strip reads a small list `data/guide-insurers.ts`; `scripts/prerender.mjs` FAILS the build if that list and the set of `INSURANCE_PAGES` insurers ever differ. | 2026-12-15 (17 names) |
| Names, not logos | No logos: a logo row reads as "partners / trusted by", which we are not. | n/a |

## 3. Blast radius

- B: the h1 is the page's SEO heading. Server HTML and the first client render stay exactly
  "Health insurance policy checker / The fine print, translated."; the rolling rows appear only
  after mount, and the visible roll is `aria-hidden` with an `sr-only` copy of the real line.
  Check `dist/policychecker/index.html` h1 after build.
- C: pushes the score card down about 105 px on phones (measured on the live page). On desktop it
  sits in the left column only. Grid trap seen in the mockup: a `max-content` track stretched the
  hero's grid column past the screen. Fix with `grid-cols-[minmax(0,1fr)]` on the phone grid and
  `min-w-0 w-full overflow-hidden` on the strip, no JS widths.
- D: the same component serves `/agent/hospitals` (embedded). The Area dropdown is
  `absolute w-[320px]`; once the row wraps, the chip can sit on the right half of the screen, so
  the panel must be kept inside the screen. The Any/All toggle is `shrink-0` + nowrap and about
  366 px wide at 390; at 360/320 and in Hindi it must be allowed to shrink and wrap its text.
- Search for copy that tells people to swipe the filters: none found (`en.json`).
- Prerender: `/` and `/policychecker` are SSR'd. A and B change nothing in server HTML.
  C adds static markup (names) to server HTML. Bundle: the strip must NOT import
  `INSURANCE_PAGES` (37 pages of text) into the landing chunk.

## 4. Unhappy paths

- Reduced motion (OS setting): A never adds the sweep; B never starts the roll; C shows one
  still row you can scroll sideways, the duplicate set hidden; D unaffected.
- Moving content rule (WCAG 2.2.2): A runs 2 x 2.4 s = 4.8 s, under 5 s. B is one 10 s pass then
  still (no pause control; see Founder decisions). C runs continuously, so it gets a visible
  pause/play button (44 px) and also pauses on hover and keyboard focus.
- Windows high contrast (forced colours): A falls back to plain text.
- 320 / 360 / 390 / 1280 px widths, English and Hindi: no row of B may wrap (a wrapped row is
  clipped by the 1.3em window); if a Hindi row cannot fit at 320, Hindi stays still.
- Language switch while on the page: B rows and C label follow the language.
- Client-side navigation into `/policychecker` (Reveal fades the column in): B still starts.
- Direct visit (prerendered first paint): B still starts after mount. Do not gate on
  `useStaticFirstPaint` (that flag stays on for the whole mount).
- Keyboard: tabbing into C pauses it; the duplicate set is `inert` + `aria-hidden` so it is not
  tabbed twice.

## 5. Reversibility

Display only. No data, no API, no schema. Each effect is its own commit; `git revert` one.

## 6. Founder decisions

- None blocking. Noted for the reply: B plays once (not the loop shown in the mockup) because a
  loop that never stops needs a pause button in the headline; C loops with a pause button.
- Hindi words for B: "बारीक शर्तें," / "जो कवर नहीं," / "कमरे की सीमा," / "को-पे," ("what is not
  covered" is plainer than "एक्सक्लूज़न" for our users).

## Strings added (en + hi in the same commit)

- `pcl.h_a2` "The exclusions," / "जो कवर नहीं,"
- `pcl.h_a3` "The room limit," / "कमरे की सीमा,"
- `pcl.h_a4` "The co-pay," / "को-पे,"
- `pcl.guides_from` "Plain-English guides to plans from" / "इन कंपनियों के प्लान, आसान अंग्रेज़ी में समझाए गए"
- `pcl.strip_pause` "Pause the moving list" / "चलती सूची रोकें"
- `pcl.strip_play` "Start the moving list" / "चलती सूची चलाएँ"

## Stage 3: critique and decision log (locked 2026-12-15)

Independent critic found 2 blockers and 12 other items. Resolution:

| # | Finding | Decision |
|---|---|---|
| 1 | "The exclusions," has no source: the report never renders `coverage.exclusions`; `:509` is a personal waiting period labelled "Condition Exclusion" | **Escalated with B.** Verified by reading `PolicyAuditReport.tsx:476-515`. Pre-existing: `pcl.i5` "Permanent exclusions" and `pcl.faq_a1` make the same unsourced claim today; flagged to founder as its own item. |
| 2 | B breaks WCAG 2.2.2 (moves > 5 s, starts by itself, no pause; one pass is no exception) | **Escalated: B is NOT built.** Founder picks: keep the line still, add a pause, or drop. |
| 3, 4, 13 | B: Hindi "आपकी भाषा में" drift, h1 layout jump, rolling rows indexed in h1, Hindi wording | Moot while B is held; to be fixed before any B build. |
| 5 | C reads as "trusted by" / guides FROM insurers | **Fixed.** Label: "Plans we have read and explained. We do not sell them." (source of "do not sell": `pricing.no_sell_b`, `site.f_tagline`). Names only, no logos. Accepted: placement stays in the hero, as in the approved mockup. |
| 6, 7 | 17 links to one URL; moving focus targets; focus can hide | **Fixed.** Names are plain text, not links. One still 44 px link "Read the plan guides" to `/insurance` (Hindi notes the guides are in English). Nothing in the moving row is focusable. |
| 8 | Hydration / pause before JS | **Fixed.** Reduced motion handled in CSS only. The strip moves only when `data-run` is set after mount and while on screen; before that it sits still. Build log is grepped for `[prerender] WARNING`. |
| 9 | Any/All toggle overflow | **Fixed and measured**: no sideways page scroll at 320/360/390/1280, en + hi. Accepted: chip and switch heights (42 / 36 px) are as they were before this change; not touched here. |
| 10 | Area panel wider than the row | **Fixed and measured**: panel placed inside the filter row on open (16-304 at 320, 54-374 at 390). Kept under its chip on desktop. |
| 11 | Advisors' `/agent/hospitals` at 1280 is under the `@5xl` width, so it changes there too; public route is `/find-provider` | Accepted: advisors also get the wrapped row (it scrolled sideways before). |
| 12 | A: transparent text if printed mid-sweep | **Fixed.** The sweep class is on only during the 4.8 s sweep, removed on `animationend`. Not gated on `useStaticFirstPaint`. |
| 14 | C reduced-motion fallback scrolls sideways; runs off-screen | **Fixed.** Reduced motion: names wrap, duplicate set hidden, no pause button. Paused while off-screen. |

Shipping in this change: A, C, D. B held.

## Checks before push

`npm run build` (frontend, includes prerender), `npm run guard`, browser at 320/360/390/1280 in
en + hi + reduced motion, `/agent/hospitals` row, Area panel open near the right edge. After push:
CI run + beta content check (grep the served bundle for a new string).
