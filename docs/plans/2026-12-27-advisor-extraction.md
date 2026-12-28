# Advisor portal: fix what we read from motor, term and life policies

Date: 2026-12-27. Tier T2 (saved policy data). Branch `fix/advisor-extraction-2026-12-27`, cut from
`pr-6` 39bf3ffe. Founder brief, four steps in order. **Stop after step 2 and show the results.**

Not in scope: health (its audit is a separate pipeline and is not touched), travel, property, fire,
marine, contractor's all risk and other (same data-entry lane, they keep the old value cleaner and
still have its faults), existing rows (nothing is rewritten), deploying.

## 1. Goal

A value from the document is stored right, or left blank with the document's own words shown. An
advisor can see what to check, does not pay for a read that found nothing, and does not lose
corrections by reading again.

## 2. Steps

1. **Numbers and dates.** One reader, `shared/readValues.ts` (the portal imports the same file),
   used by the document read, the shared columns, the save endpoint and the review form.
2. **Flags.** Required fields per type, "Please check" on missing or doubtful ones, an all-blank
   read fails and gives the check back, a re-read keeps the advisor's corrections.
3. **Prompts** (after the founder has seen the results of 1 and 2).
4. **Correction log** (needs a migration the founder runs).

## 3. Claims ledger

| Shown to the advisor | Source of truth |
|---|---|
| "The document says ..." | `_unparsed[field]`: the reader's own reply, or an old motor date stored as printed |
| "Please check" | `shared/readFlags.ts`, worked out each time the page opens; nothing stored on old rows |
| "Nothing is charged if the read fails" | the check is marked spent only after the save succeeds |
| corrections are kept | `_edited` in `extracted_data`, written by the save endpoint from this change on |

## 4. Rules that could surprise

- Slash, dash and dot dates are day first. A two-digit year is read on motor dates only ("07 Aug 25"
  is 2025). On term and life it is never guessed: blank, words shown.
- "N/A" is blank. "Nil" is blank with its words shown, except the no-claim bonus, where it is 0.
- `clients.expiry_date` is a real date column. Postgres reads 12/03/2026 as 3 December and refuses
  25/03/2026, which used to fail the whole save. Nothing but a real ISO date reaches it now.
- A field the advisor did not touch is sent back exactly as stored, so an old odd value never
  blocks a save.

- Policies read before this change have no list of corrections. If one may have been saved by hand
  (`_rev` above 0, or created before 2026-10-08 when saves began to be counted), a re-read keeps
  every value it holds, fills only the blanks, and shows the new reading beside each value that
  differs with a "Use this value" button. Amounts too small to be real are not kept.
- Read as a different type: noted corrections carry over; on an older policy the new reading wins.
- A failed re-read of a policy that already has details leaves it "done" with its details showing
  and a note that the re-read failed. It used to turn into an error and hide them.

## 5. Unhappy paths

- Reply is not JSON: one bare value on a line is quoted and tried again; otherwise the read fails.
- Save throws after the read: status error, check given back.
- Advisor saves while a re-read is running: the re-read uses the row as it is when it finishes.

## 6. Tests

`readValues.test.ts`, `readFlags.test.ts`, `rereadKeepsEdits.test.ts`, plus the existing extraction,
save and parity tests. The document reader is always stubbed: no test reaches it.

## 7. Results after step 2 (2026-12-27)

The document reader was not run, so this is **not** reading accuracy. It answers one question: if the
reader hands back a value exactly as the document prints it, what do we store? If the reader follows
our format instruction (plain number, YYYY-MM-DD), before and after are the same: all right. How often
it does not follow it is unknown, because no motor read was ever saved.

Number and date fields only. Right / wrong / blank. Text fields are not changed by steps 1 and 2.

| Set | Policies | Before | After |
|---|---|---|---|
| Motor, real | 8 | 8 / 0 / 31 | 39 / 0 / 0 |
| Term, real | 2 | 2 / 0 / 10 | 12 / 0 / 0 |
| Life, real (19 are LIC photos) | 21 | 85 / 0 / 55 | 140 / 0 / 0 |
| Motor, made up | 26 | 78 / 0 / 52 | 130 / 0 / 0 |
| Term, made up | 52 | 0 / 0 / 311 | 311 / 0 / 0 |
| Life, made up | 1 | 0 / 0 / 6 | 6 / 0 / 0 |

- Real motor "before": 5 of the 8 would have failed to save at all, which blanks every field. Two of
  those five fail only when the reader also copies the words "Midnight of".
- The printed values were typed in by hand for the real files and picked by pattern for the made-up
  ones. "Before" shows no wrong values only because none of these files prints the shapes behind the
  0.5 rupee and 3 December faults ("Rs. 5,00,000" on motor, a motor end date like 12/03/2026).
- Two formats (two-digit motor year, stray letter for the rupee sign) were added after seeing them in
  these files, so 100% here is partly by construction. A new insurer can still print something new.
- Real reads we do have: 10 saved term and life reads (6 of real policies, 4 of made-up ones), from
  2026-11-24. Main money, term and date fields were all right, before and after. The misses are
  blanks: maturity amount 1 of 4 life, last premium date 1 of 4 life and 2 of 2 real term, age 2 of 2
  real term.
- Extra cost per policy: $0. No reader call was added in steps 1 and 2.

**"Please check" flags on the 31 real policies** (values as printed, other required text present):

- Jeevan Tarang, 7 bonds: first run showed two false flags each (term, maturity date). It is a
  whole-life plan whose name does not say so. Fixed from our own LIC plan list; now none.
- Bundled motor with separate own-damage and third-party end dates: one false flag, fixed.
- Jeevan Anand, 7 bonds: maturity date still flagged. The bond does not print one, so the flag is
  true, but the advisor will have to work it out.
- Jeevan Saral, 1 bond: premium paying term flagged, not printed. One private life policy: maturity
  date flagged, not found.
- The rest come from two documents we hold or could read only in part.
- Not allowed for yet: pension plans filed under Life have no sum assured or maturity date and will
  be flagged for them.

**Files not scored:** 10 LIC pension photos, 5 rider pages, 3 cover letters, 2 signature pages, 3 LIC
agent lists, 3 password-locked PDFs, 2 files named .pdf that hold JSON, 1 made-up goods-carrier file
that is a transporter's liability policy, 1 cleaned scooter sample with no figures in it. The Tata
AIG car sample is pages 5 and 12 of 12 only. One made-up term file prints no premium after tax.

## 28 December 2026: flag fix on beta, record check, and the accuracy test on hold

**Flags**
- Required fields now depend on the plan type. Pension plans are not asked for a sum assured, a term or a maturity date.
- A maturity date that an old Jeevan Anand bond does not print shows "Not printed in document". It is not calculated.
- Amounts with paise were compared after rounding, so 16 of 59 saved term policies showed "Please check" on a premium that was right. Amounts are now compared as numbers. Saved term policies with a flag: 20 before, 4 after.
- Beta and the live site share one server, and the server half of this branch is not released. On beta the flags work. Reading a new file, saving it and reading it again still use the live server's older code. The wording that promises corrections are kept is held back with `REREAD_KEEPS_EDITS`.

**Saved motor policies, read-only:** 70 checked, none suspicious. One was first reported with an IDV of 0 and a two-year period; it is a long-term third-party-only two-wheeler policy, where an IDV of 0 is normal and a longer period is expected. The check had taken "Standalone Third Party" for own-damage cover. None had a premium under 100 or an end date before the start.

**Accuracy with the current prompts: not measured.** The founder withdrew the Gemini permission before any call was made. The prompts are unchanged, because they were to be measured first.

What could be checked without it, on nine real motor policies from six insurers:

| Check | Result |
|---|---|
| Printed values found in the text we extract | 7 policies with text: all found. 2 scans: no text at all |
| Printed numbers and dates turned into the right value by our code | 75 of 75 |
| Flags raised when every value is right | none |

This does not show how often the reader picks the wrong value. Only the full test does.

**Set aside, unopened:** one SBI General car, one Zuno scan and one Go Digit two-wheeler scan. Go Digit's cleaned car sample stays out of prompt writing too.

**Answer key:** typed by eye from page pictures, kept outside the repo, not yet checked by a person.

**Cost log:** `GEMINI_PRICE_INPUT_PER_M` and `GEMINI_PRICE_OUTPUT_PER_M` are not set, so every call is logged at $0 and `GEMINI_DAILY_USD_CEILING` can never trip.

## 28 December 2026: motor add-ons that were in the PDF and not on the card

An advisor's SBI General car policy printed three add-ons, each answered "Yes", and the card showed none. The same PDF was read in two accounts on 24 December, so this was the code and not the file. Checked against every motor PDF with text on hand, four of the seven that carry add-ons were read as having none.

| Layout | Why it was missed | Now |
|---|---|---|
| SBI General | "ADD ON DETAILS ... Opted (Yes/No)" was not a heading we knew, and its prices have no registration number beside them | 3 of 3, priced |
| HDFC ERGO, petrol | The premium table starts "Own Damage Premium(a)", which we did not recognise as the start | 4 of 4, priced |
| HDFC ERGO, electric | Same | 7 covers, priced |
| ICICI Lombard car | Names in one column, amounts in the next | 7 covers, no price each |

- SBI's "Third Party Basic Premium" was being taken as the own-damage basic premium. If the two totals had matched, every paid add-on would have been called absent. It is no longer read that way.
- A "Yes" beside a name we do not know is shown under its printed name, and nothing on that policy is then called absent.
- A motor score is no longer built only from what was found: five add-ons of nine would have come out as 100. HDFC ERGO and ICICI car schedules show their add-ons and no score.
- The two scans on hand have no text, so they were not checked.
- The detector runs on the server when a policy is read. Released on 28 December 2026, on its own: `main` 595f7240, `pr-6` 69caf977, and the two shared files on the server. The rest of the server half of this branch is still not released. Saved policies keep their old card until they are read again.
- Of 61 saved motor policies with an add-on card, 38 showed none found and none ruled out. Their PDFs were read on 28 December, without Gemini, and nothing was changed: 26 are made-up test documents (25 under ACKO's name, 1 under an invented insurer), 10 are real policies with no add-ons, and 2 are real policies whose add-ons are missing from the card (SBI General, 3; Tata AIG, 3 covers outside the checklist, saved before the October fix). The current code reads both correctly. The 23 cards that do show add-ons were not checked for a missing one.

## 28 December 2026, later: the other add-on cards, and a second look at every value

The document reader was not run. Everything below is code reading text we already have.

**Add-on cards already showing add-ons: 23 checked against their PDFs.** 14 right. 2 wrong (Go Digit: two covers
printed on page 2 were shown as "Not on this policy"). 7 incomplete: Tata AIG 5 (one or two covers left out, and the
printed prices not picked up), Royal Sundaram electric 1, ICICI Lombard car 1. New Zuno files would have been read
as having none.

**Add-on reader** (`shared/motorAddOns.ts`): Zuno's numbered table, Go Digit's list over a page break, Tata AIG codes
with a space and limits before the price, roadside assistance after Tata's total, Royal Sundaram electric, ICICI
Lombard rows from a scan. A list we cannot see the end of, or with a row we cannot name, proves nothing absent.

**What is saved today, against the PDFs.** 17 real motor policies with text: every saved value is printed in its
document, and premium, IDV, bonus and dates carry the right label. This is not all reader accuracy: most of one
account has no logged read, so those values were put in another way. Policies with a logged read: 9 different ones.
Wrong on those: end date (one two-wheeler policy, read several times, 2026 on some copies and 2030 on others), and on
scans the bonus, a chassis number and an engine number. One chassis number left blank.

Term: 53 files, all made up. Every value with a label we could match was right; 2 end dates blank. **We hold no real
term policy in the saved set, so nothing here says how term reads a real one.**

**Second look** (`shared/textCheck.ts`, stored as `_doubts`): each number, date and amount must be in the document
text; the premium must not be the figure before GST; the bonus must be one printed as this year's; an empty chassis or
engine box is marked when the document has the label. Shape rules in `readFlags.ts` also work on policies saved
before: a 17-character chassis number with I, O or Q, an unusual bonus, and a two-date policy without its dates.

| | Motor | Term |
|---|---|---|
| Policies checked | 51 (25 real, 17 of them different) | 53 (made up) |
| Right values marked by mistake | 0 | 0 |
| Wrong values planted, and marked | 379 of 391 | 207 of 210 |

Limits: a letter misread in a scan's text agrees with itself, so only the shape rules can catch it. The rules were
written while looking at these files, so a new insurer can still print something new. Extra cost per policy: $0.

Not released. The second look runs on the server and needs the unreleased server half of this branch.
