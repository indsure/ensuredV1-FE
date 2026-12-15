# Compare + calculator in look B ("Across the desk"), both portals

Tier: **T2** (public pages, every compare page, prod-bound later). Local commits only; push to
beta or prod only on the founder's word.

## 1. Goal

The founder picked look B for both pages on canvas page "rd" (2026-12-04, "i like B of both. Do
it in public portal + advisor portal"). After this, an advisor or a member of the public sees
compare and the calculator result as: a deep teal band on top, plan tickets / price cards on
its edge, then one card per question (compare) or per section (calculator).

Built as a re-skin of the logic that already runs, not from the boards. The boards showed one
clean sample; the code has states they did not draw, and each gets a home below.

Out of scope (said in the report): the calculator's question steps (the wizard) were never
drawn, so they keep today's look. The calculator PDF and the compare share flow keep their
logic.

## 2. Surfaces

| Page | Route | File | Audience |
|---|---|---|---|
| Advisor catalogue compare | /agent/compare | pages/agent/CatalogCompare.tsx | advisor |
| Advisor quotes compare | /agent/compare/quotes | pages/agent/Compare.tsx | advisor |
| Public compare | /compare | pages/compare/catalog-compare.tsx | customer |
| Shared compare link | /compare/report/:uuid | pages/compare/SharedComparison.tsx | customer |
| Advisor calculator result | /agent/calculator | pages/agent/AgentCalculator.tsx + components/agent/PlanMatch.tsx | advisor |
| Public calculator report | /calculator/report(/:uuid) | pages/calculator-report.tsx | customer |

All four compare pages render `components/ComparisonView.tsx`, so compare is one component.

## 3. Compare: ComparisonView in look B

Port by hand from `E:/_wtcmp2` (the approved 2026-10-27 look, never committed): `ToneMark`
(shape + colour), `Badge` (plan letter), the tally, `question()` and the `q.*`, `tally`,
`same_both` strings. Do NOT copy that file or its JSON: it predates 452d377 and would drop
`extra` (hospital rows) and the `hosp_cmp` strings.

Order on the page:

1. **Band** (#134E4A, rounded, inside the view so the builder above it stays put): h2 "Compare
   N plans" (explicit white text: base CSS paints h1 to h6 navy), one line under it (advisor:
   "Go through it with your client, one question at a time..."; customer: "One question at a
   time..."), and the cover-amount select when `hasPercentOfCover`.
2. **Plan tickets** on the band's lower edge, one per plan (2 to 4): letter badge, insurer, plan
   name, and when the tally exists a ring of its marks with "N / of M" inside, plus "Good for you
   on N of the M differences." "Cover X" from `sides[i].sum_insured_options` only when present.
   "K to check in the policy papers" when that plan has K > 0 unknown marks among the M.
   No tally (results saved before tones) = no ring, no count line.
3. **Chips** "Start with what matters to your client" (customer: "...to you"): the four FIT
   situations, only those whose rows exist. None on by default; several can be on.
4. **Lead cards**: one per row the chosen chips bring (baby 1 row, ped 1, city 2, senior 3,
   deduplicated), teal border, "Matters to this client", the question large, its help line, and
   one large answer tile per plan (letter, name, mark, answer, add-on chip).
5. **Question cards**, two columns from `sm`, one on a phone: every key row that differs
   (`diffRows`, SECTIONS order) not already in a lead card. Each: "Question k of M, <section>",
   the question, its help line, one answer line per plan (letter, mark, answer, add-on chip).
   Tapping an answer opens the existing tooltip with the wording's own words.
   **One count everywhere:** M = `diffRows.length` for the ring, the ticket line and "of M".
   k is the display position (lead rows first, then the grid), so it reads 1..M top to bottom.
   A lead row that is not in `diffRows` (same in all plans) shows no number.
6. **Legend** of the four marks, once, above the question cards.
7. **More details**: rows outside the key set that differ, plus the two list rows
   (exclusions, riders), as unnumbered cards. Advisor: open by default (as today). Customer:
   behind "Show N more details".
8. **Same in all N plans** card (n = 2: "Same in both plans"): grey "=" mark, label, value. First
   5, then "Show N more".
9. **Zero differences**: "These plans match on every main point" in place of the grid.
10. **extra** (advisor hospitals), whole: its head (city, name check form), its rows as a grid
    with the plan letters as column heads, its foot. Public pages pass none.
11. Hindi note (`engine_english`) and the footer line.

**Removed:** the "Which one to pick" insight cards (strongest at claim time, only one with,
watch out, read the papers). Board B has none, and "strongest" names a plan, which this look
does not do. Their content is still on screen: every mark is in the cards, and "read the
papers" becomes the ticket's "K to check in the policy papers".

**SIDE_PALETTE** becomes navy / teal / indigo / plum (as approved in October), so a plan colour
never reads as a mark. Blast radius: the plan picker cards on both catalogue pages,
InsurerScorecard, and the TEAL/AMBER upload slots on /agent/compare/quotes all recolour.

**Widths:** /agent/compare goes from max-w-4xl to max-w-6xl; /compare/report/:uuid from
max-w-4xl to max-w-5xl. /compare stays max-w-5xl; /agent/compare/quotes stays (2 plans).

**Not drawn because nothing is behind it:** the board's compare "Download PDF" (no compare PDF
exists) and "Read the policy's own words" link (the tap tooltip is the real thing, so the hint
says "Tap an answer to see the policy's own words"). ComparisonShareBar stays below the view.

## 4. Calculator: shared pieces (components/calculator/CoverLook.tsx)

**The tower, and when it may be drawn.** Input: `ledger` rows {label, amount} and the total T
(`coverageBreakdown.finalOptimal`).
- Draw only when the ledger is non-empty, its first row is positive, T > 0, and the rows sum to
  T exactly (within ₹1). Old public reports carry a 3-line fallback that does not sum, and some
  have no breakdown: those get the plain ledger list instead (no tower, no false picture).
- P = sum of the positive rows. Positive rows stack bottom-up in ledger order, each block's
  height = amount / P. Rows can be negative anywhere (city tier, posture, income, the cap); all
  negatives together = P - T, drawn as one striped part at the top with a dashed line at T/P,
  and the key says "The striped part is what the lines with a minus took off."
- Key beside the tower: the rows top-down (ledger reversed), each with its swatch (striped for
  a minus), its signed rupee amount, and the engine's own label. Labels are engine English; in
  Hindi the existing "shown in English" note shows.
- Slab rounding is just another row (positive or negative), so it needs no special case.

**Price cards** (overlapping the band's lower edge):
- `plans` and `hasSplit`: two cards, "One policy" (optimal) and "Base + super top-up"
  (efficient, "Saves N%" when N > 0).
- `plans` and not `hasSplit`: one card, "One policy".
- no `plans` (old reports): one card from `baseCover` / `superTopUp` / `premiumEstimate`.
- Public page cards also show the monthly range, as today.

## 5. Advisor calculator result (AgentCalculator + PlanMatch)

- On a result, the band replaces the page header and the customer chip: h1 "Cover
  calculator, for <customer>'s family" (no name when none is attached; city when known), the
  total in large type, one line built from the answers (family type label, ages), the cap note
  when the cap applied, and Adjust answers / New calculation.
- Price cards, then SeparatePolicyCard (unchanged component).
- PlanMatch (advisor only, never on the shared report or PDF) restyled: needs as chips with
  Must / Counts more; the family hospital box; pick cards with rank, insurer, plan, verdict
  pill, each need with a shaped mark (met = tick, add-on = !, unmet = cross, unclear = ?) and its
  detail line, the hospital count + name check, Completeness N; Compare these side by side; Why
  not the other N plans. Loading, failed, no-insurers, stars, unmatched and blocked states all
  kept. No "Open plan" button: there is no plan page to open.
- Riders as cards: priority tag, name, partner / gap tag, reason (kept, the advisor needs it).
- Why this amount (reasoning) kept as a card.
- Share bar on #134E4A: saved-to / save-to-customer select, Open full report, Download PDF,
  Copy share link, Send on WhatsApp. Same handlers as today.

## 6. Public calculator report

Disclaimer, Hindi note and saved banner stay on top. Then the band (heading, total, the
existing "designed for" sentence, Download PDF; no person's name anywhere), tower + key, price
cards with the cost note, corporate gap, SeparatePolicyCard, why, riders, the 5-year table,
mistakes + sensitivity, and the three next steps with the no-sell line, restyled to match. The
old "How we got there" list shows only when the tower cannot be drawn.

## 7. Claims Ledger

| Claim | Source |
|---|---|
| "Good for you on N of the M differences", ring | `toneOf()` on each plan's cell of `diffRows` |
| "K to check in the policy papers" | the same marks, tone "unknown" |
| "Cover ₹5L to ₹2Cr" | `sides[i].sum_insured_options`, shown only when present |
| Every answer line | the engine's cell `display` / `tone` / `optional` |
| Total, every tower block and key amount | `coverageBreakdown.finalOptimal` + `ledger` |
| Premium ranges, "Saves N%" | `plans.*.premiumEstimate`, `plans.efficientSavingPct` |
| Meets all / N of 4 needs, Completeness | server plan-match verdicts (unchanged) |
| Cashless hospitals | existing hospital checks, "on the list we hold" (unchanged) |

No new number is introduced. No plan is called best or a winner.

## 8. Blast radius

- Every compare page changes at once (one component). The upload slots and picker cards change
  colour with SIDE_PALETTE.
- The insight cards leave all four compare pages.
- /calculator/report is what an advisor's "Open full report" and every shared link open.
- No backend, schema, PDF or share-link change.

## 9. Unhappy paths to walk

2 plans and 4 plans; an old saved comparison with no tones (no ring); zero differences; many
unknowns; a row only one plan has data for; Hindi; 375px; a calculator run with a negative
posture or city step and slab rounding; a run with no split; an old report uuid without a
ledger or plans; PlanMatch failing; no city; an advisor with no customers.

## 10. Reversibility

Display only. Nothing is written or deleted that was not before. Each surface is a separate
local commit, so any one can be reverted alone.

## 11. Founder decisions

None open. Removing the insight cards follows the approved board and is reported. Restyling the
calculator question steps would need a board first (offered, not done).
