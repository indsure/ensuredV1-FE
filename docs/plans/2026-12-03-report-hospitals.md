# Report: "Where can you go cashless?" + shared hospital panel (T2)

Date: 2026-12-03. Branch: feat/hospital-locator-2026-12-01 (worktree E:/Indsurefi/_wt-hosp).
Mockup: canvas Km6N7r3NzSqoJungKiUu4Q, page "Advisor portal", boards AdvPanel + AdvPhone.

## 1. Goal

A person reading a health policy report (shared link, consumer app, advisor portal) can see how many
hospitals in their city take this policy cashless, check their own hospital by name, and open the
full list, without leaving the report.

## Scope

- `components/hospitals/HospitalPanel.tsx` (new): one reusable panel. Props: insurer slug(s), city,
  open/onClose, optional starting query. Slide-over from the right at >=640px, bottom sheet below.
  Inside: name/area search, Widely accepted toggle, kinds of care, paged list (25, the server page size; "Show more"),
  each row: kind + area, name, "on N of our 15 lists", Directions (Google Maps search URL, new tab),
  Details (/find-provider/h/:id, new tab). Footer: Share on WhatsApp (wa.me, text + finder URL),
  Open full finder (/find-provider?insurer=..&city=.., new tab).
- `components/PolicyAuditReport.tsx`: new sub-section inside answer 2 ("What would a claim cost?"),
  after "How far this cover goes": heading "Where can you go cashless?", two facts (insurer count in
  city, city total on any list) under a line with the list date, "Is your hospital on the list?" input that opens
  the panel with that query, a list of 5 named hospitals in the city on this insurer's list (general hospitals, kind=general, most widely
  accepted first; the whole list if fewer than 5 general ones), each with kind, area and Directions, and a
  "See all N hospitals" button. Founder ask 2026-12-03: "show like 3/5 names", not only the count.
- The old network card in "The full picture" keeps the policy's own named hospitals and the
  reimbursement line; its two counts move to the new block (no duplicate numbers). When the block is hidden, the
  policy's own count (hospital_count_in_zone, only a real number) shows there.
- i18n: every new string in en.json and hi.json.
- NOT in scope: the PDF, compare, calculator, customer page, claims desk, portal Tools page.

Why not a numbered "question 3" as in the mockup: PolicyPDFDocument.tsx:833 prints "Your policy in
four answers" numbered to match the web (rpt.q1-q4, PolicyPDFDocument.tsx:514). A fifth web answer
would make the web and PDF numbering disagree.

## 2. Claims Ledger

| Claim shown to user | Source of truth | Verified |
|---|---|---|
| "384 hospitals in Pune take Star Health" | GET /api/hospitals/search?city=&insurer= -> total | live API 2026-12-03 |
| "1,597 on any insurer's list" | same call -> totalAnyInsurer | live API 2026-12-03 |
| "Star Health's list dated 8 Dec 2025" | GET /api/hospitals/meta -> insurers[].listDate | live API 2026-12-03 |
| "Widely accepted" | engine: on >= 12 of 15 lists (WIDELY_ACCEPTED_MIN) | filter_engine.ts |
| "On N of our 15 lists" | hospital.insurers.length | API row |
| Insurer of this policy | identity.insurer_name, else pdfMeta.insurer, mapped by INSURER_SLUGS | PolicyAuditReport.tsx:61 |
| City | identity.city (first part before a comma) | report payload |

Wording rule: never "covered" or "not covered". Always "on <insurer>'s list we hold, dated X". No
match for a typed name = "We could not find it on this list. Names vary, try part of the name, or
ask the insurer." Plus the existing finder disclaimer: call the insurer before a planned stay.

## 3. Blast Radius

- Four pages render PolicyAuditReport: SharedReport (customer link), app/policy-detail (consumer),
  agent/PolicyDetail (advisor), report.tsx. All get the block; all are fine to show it.
- "four answers" copy (PolicyPDFDocument.tsx, comments) stays true: no new numbered answer.
- The old /api/hospitals/filter call in the report goes away; /filter stays on the server (prod main's
  old pages may still call it).
- No public marketing page describes the report's network section (searched "four answers").

## 4. Unhappy paths

- Insurer not one of our 15 (New India, United, Oriental, National, unknown): block hidden.
- City missing, or unknown to the API (400): block hidden.
- API slow or down: block shows nothing until data arrives; failure = hidden, no error text.
- Typed hospital not found: honest "could not find" copy (above), never "not covered".
- 375px: bottom sheet, 44px targets, no horizontal scroll.
- Back button with the panel open: closes the panel? Accepted: Back leaves the page as today (no
  history entry); Escape and the close button close it.
- Hindi: all labels translated; hospital names stay as listed.
- Print / PDF: the block is hidden in print (print:hidden), PDF unchanged.

## 5. Reversibility

Read-only feature. No writes, no storage (no localStorage/sessionStorage). Undo = revert the commit.

## 6. Founder decisions

None. Placement inside answer 2 instead of a new numbered answer is decided from the code (PDF match).

## 7. Critic decision log (critic run 2026-12-03)

| # | Finding | Decision |
|---|---|---|
| 1 | Server ignores limit, block showed 25 names | FIXED: slice to 5; panel PAGE = 25 |
| 2 | First 5 names were eye clinics (ties on 15 of 15) | FIXED: names from kind=general, fallback to the whole list under its own heading |
| 3 | "Hospitals", "Pvt", "Ltd" in a typed name gave a false "not found" | FIXED in the panel: filler words dropped before the search (client side; finder page unchanged) |
| 4 | Not found ignored totalAnyInsurer | FIXED: "in our data, on other insurers' lists, not on X's list we hold" |
| 5 | Address-only match shown as found | FIXED client side: if no row's name has every word, say the rows mention it in their address |
| 6 | Titles and WhatsApp text said "take X"; n was the filtered total | FIXED: "on X's list", "match your filters" when filtered, share text carries the list date and the call-first note |
| 7 | Insurers we hold no list for lost their count | FIXED partly: the policy's own count returns when the block is hidden. The any-list city total is NOT restored for them (it is not their network) |
| 8 | Life insurers, TATA-AIG, Apollo Munich, previous insurer | FIXED: life names return null, tata[\s-]*aig, apollo munich maps to hdfc_ergo, pdfMeta dropped when it equals previous_insurer |
| 9 | City shapes | FIXED: trailing pincode and Suburban/Urban/District stripped. ACCEPTED: identity.city may be an office city; the panel has no city change (the full finder link covers it) |
| 10 | Show more race | FIXED: loading set at keystroke, ok check, dedupe by id |
| 11 | Focus, stale title | FIXED: focus goes to the search box when opened with a name; title shows the loading text while loading |
| 12 | dvh, 13px text, disabled share link | FIXED |
| 13 | Plan text vs code | FIXED in the sections above |

## 8. Founder change 2026-12-03

After seeing it on beta: "remove the where can you go cashless and put it under network and access". The block now sits at the top of the Network & Access card in the policy details (compact: no own box, smaller heading). Answer 2 no longer has it. The policy details section is folded by default, so readers open it to see the block.
