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

- Slash, dash and dot dates are day first. A two-digit year is never guessed: blank, words shown.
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
