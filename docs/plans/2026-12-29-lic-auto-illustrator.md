# LIC illustrator that opens by itself (T1, one existing surface)

**Goal.** For any Jeevan Tarang (178) or Jeevan Umang (745, 845, 945) policy on the agent's LIC sheets, "Show this to the
client" works at once. The agent types the sum assured OR the yearly income; every figure moves as they type; PDF and link as today.

**Founder's words:** "the illustrator should work ... automatic moving forward ... we dont have the amount of what we will
receive, but agent can put it, and the illustrator adjusts, and this is also exportable".

## Claims ledger
| Claim | Source |
|---|---|
| Tarang: 5.5% of basic sum assured each year | printed on real bonds (form 178/25000/7.06) |
| Tarang: first income = start + accumulation + 1 year | bond: start 12/10/2009, 15 years, first survival benefit 12/10/2025 |
| Tarang: bonuses paid in one sum when the accumulation period ends; on death before that sum assured + bonuses; after that sum assured + loyalty addition; the same at 100 | same bond, "Events on the happening of which benefits are payable" |
| Umang: first income = start + premium term | bond 845: start 19/09/2019, 15 years, first survival benefit 19/09/2034 |
| Umang: 8% of basic sum assured, till the anniversary before 100 | shared/licPlans.ts (845, 945), LIC's 745 terms as reported by taxguru; NOT read on an 845/945 bond's own page |
| Umang: on death at least the basic sum assured; bonuses stay till death or 100 | same |
| "term" on the Premium Due sheet = 100 - age at entry | 915131531: sheet 81, bond age 19, bond term 81 |
| Commission sheet "term" = premium paying term | 845 rows show 15 / 20, the only terms sold with it |

## Rules
1. `shared/licAuto.ts`: the four plans, their rate, first-income gap, premium terms. `fillAuto(facts)` fills ONLY empty
   boxes: kind, amount, dates, "at least" the sum assured on death and at 100. Typed values always win.
2. `licSheet` for these plans: income not started yet is allowed; "at least" on death still draws the years ahead (the sum
   assured is a floor that does not fall); the slider stops at 99. Everyone else's rules are unchanged.
3. Bonus typed ("bonus added so far", saved in accrued_*): Tarang adds it to "received" when the accumulation period ends and to
   the death amount before it; Umang adds it to the death amount throughout. Not typed = a note says bonuses are left out.
4. No date of birth: age comes from the sheet's term; a note says it can be out by a year. Never saved as a date of birth.
5. Age now under 8: no page (cover may not have begun). Single premium or a premium term not on the list: not automatic.
6. Premium term: from the commission sheet or typed details; else two or three buttons, leaving out terms already over
   while LIC still asks for premiums.
7. PDF needs no saving. "Make a link" saves the details first (existing routes). No SQL, no new route.

## Unhappy paths
Nothing typed: the box and what we know, no invented figure. Overdue or lapsed: agent sees a warning; the client page says
figures assume every premium is paid. Old server + new page: PDF works, link answers "not ready". Refresh loses unsaved
typing: a line says so and offers Save. 375px. Hindi and English.

## Release
Website + server (shared/licIllustration.ts is read by licShareRoutes.ts). Server first. Each needs the founder's yes.

## After the critique (this wins over the text above)
- Treated as T2. The critique was one independent review of the plan before code.
- Umang's 8% is not on any LIC paper we hold: the agent page says "We use 8% ... Please check it on the bond."
- Only sheet facts and typed amounts are saved, never the worked-out income, dates or death amount. `fillAuto` runs inside
  `licStatement`, `licIncoming`, `licSheet` and the "What this policy pays" card. A route test proves link == page.
- "At least" is in the column heads (page and PDF). The old at-least rule is unchanged for every other plan.
- More than 50 years ahead: ten-year rows, so the PDF stays on one page.
- **Blast radius:** saved policies of these four plans marked "Yearly income" with empty boxes now show figures instead of
  "missing". Nothing else changes. **Undo:** revert the commit; no SQL, and saved rows stay valid.
- **Founder decisions before release:** (1) showing "at least the sum assured" on death, worked out by us; (2) showing the
  page when no bonus is typed, with a note that bonuses are left out; (3) 8% for Umang.
