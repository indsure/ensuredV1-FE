# Dead code cleanup: beta to indsure.in (2026-12-22)

Tier: **T2** (goes to prod, and deletes things).
Beta: `pr-6` 483de273, live since 2026-12-22. This plan was written after the beta push, not before it as this file's process asks.
Candidate for `main`: local branch `cleanup/main-trial-2026-12-22` (tip in section 10), six commits on `origin/main` b561504a, not pushed.

## 1. Goal

Nothing changes for users. The repo stops carrying files, code, translations and packages that nothing uses.

The sample policy wording was already deleted from the live server on 2026-12-22, with a backup. Pushing `main` only removes it from git, so it cannot come back.

## 2. What the candidate contains

| Commit | What it removes |
|---|---|
| 1687f60a | Raw hospital-list PDFs and text, test policies, unused images, out-of-date docs |
| c7657910 | Unused frontend functions and imports, 84 translations per language |
| f496e223 | 12 server endpoints, one-off scripts, unused prompts |
| 7a13ddea | Packages nothing imports |
| ab2a95c5 | The sample policy wording file |
| last | Fixes from the review (section 10) |

Differences from beta, on purpose:
- The bot plan-list commit is left out. `main`'s own source list does not have that function, so the commit would put the copy out of step.
- `LicSheetPDF.tsx` does not exist on `main`, so its edit is dropped.
- The two "keep translations" commits are folded into the frontend commit.

## 3. Claims Ledger

No new text is shown to users.

| Statement | Source of truth | Verified |
|---|---|---|
| No removed translation is reachable on `main` | Scan of literal, run-time and plural keys in `main`'s frontend | 2026-12-22, 0 hits of 84 |
| No page on `main` calls a removed endpoint | `git grep` on origin/main (frontend, admin, bot) | 2026-12-22 |
| Nobody calls them on the live server | Web server log 8 to 22 Dec: 0 calls. App log from 6 Jul: `hospitals/filter` and `hospitals/samples` were last called 3 Dec, the day the new hospital finder went live | 2026-12-22 |
| README no longer says user data is not stored | README.md, compared with the code that stores uploads | 2026-12-22 |

## 4. Blast radius

- Pushing `main` deploys the website, and may redeploy the admin app, which has its own Vercel settings. The server is separate and keeps all 12 endpoints until step 3 below.
- These public addresses stop working: the ReAssure 3.0 PDF, three persona images, ten help screenshots. No page links to them; outside links or search results might.
- Rebuilding the hospital data now needs the folder of insurer lists, kept outside the repo (`_archive/cleanup-2026-12-22/backend/server/data/insurance_networks/raw_text`). The script now stops if any list is missing.
- Unfinished branches: family portal gets one more merge conflict, the phone app two.

## 5. Unhappy paths

| Path | Result |
|---|---|
| An old browser tab calls a removed endpoint | The server still has them. After step 3: the four batch ones answer 410, the rest 404 |
| Fresh install with the smaller package list | Passed (`npm ci` in root, backend, frontend, bot) |
| Hindi pages | 35 advisor pages opened in Hindi on the beta version, no missing text |
| A removed help screenshot is requested | 404 |

## 6. Checks on the candidate

- Backend tests 1163 pass, 0 fail, 1 skipped. Bot tests 399 pass, 0 fail.
- Backend and bot type checks pass. Frontend has 2 type errors, the count known before the cleanup.
- Admin app: type check passes, no removed package is imported, and its build passed with placeholder settings. CI does not cover it.
- guard and env-contract pass. Production build and prerender pass.
- On the beta version: old and new server compared on one local database. Reads matched except the 3 removed addresses. Upload, report, share, claim and consumer flows matched. The AI was a stand-in.

- Real AI read on beta: one health policy uploaded by the founder on 2026-12-22. The report and its share link open with no errors, and the main facts match the PDF.

Not tested: a real motor upload on beta.

## 7. Reversibility

- Website: revert the commits, or promote the previous Vercel deployment.
- Files: in git history, and copied outside the repo. That also means anything sensitive in a deleted file is still in the history, see D3.
- Server step: per-file backup before each splice.
- No migration and no customer data is touched.

## 8. Steps to prod

1. Founder checks beta. Upload, report and share link: done 2026-12-22. Home and policy list: founder to confirm.
2. Re-fetch `main`. If it moved, rebuild the candidate and rerun section 6. Push the six commits to `main`, fast-forward only. Check CI, the website and admin deployments, and 15 public pages.
3. Later, separately, on the server. The order matters, because the old `routes.ts` imports code this change removes. Any other order stops the server at its next restart:
   1. Back up each file, then splice `routes.ts` (its version differs from `pr-6`, never copy it across).
   2. Then `filter_engine.ts`.
   3. Only then delete `policyExtractionPrompt.ts` and the other unused files.
   4. Test that the server starts on a spare port before restarting the live process.

   Until 3.1 is done, **no deploy may copy `filter_engine.ts` or delete `policyExtractionPrompt.ts`**.

## 9. Founder decisions

- D1. OK for the ReAssure 3.0 PDF address to stop working?
- D2. Do step 3? Recommended. The batch endpoints already answer 410, so they are not the reason. Fewer unused public endpoints means less to attack and maintain. Details are kept in the founder's private notes.
- D3. Change the passwords of, or delete, the test accounts named in the deleted scripts. Independent of this push.
- D4. `DATA_PROTECTION.md` section 4 says raw PDFs are not kept. The code does keep them, in private storage. This is a public promise about data, so the founder decides the wording. It predates this change.

## 10. Review log

Independent critic, 2026-12-22, on ab2a95c5. Verdict: safe to push, no blocker. It found nothing removed that `main` still uses.

| Finding | Result |
|---|---|
| Server files are tied to the old `routes.ts` | Fixed: order added to step 3. Confirmed on the live server |
| Passwords stay in git history | Escalated: D3 |
| D2 gave the wrong reason | Fixed: reworded |
| Goal credited the push with a server change | Fixed: section 1 |
| README pointed to a document with a false line | Fixed in README. The document itself: D4 |
| Admin app missing from the checks | Fixed: section 6 |
| Hospital script accepted a partial folder | Fixed in code: it stops before writing |
| Stale comments and notes | Fixed: `rules.md`, `routes.ts`. Accepted: a comment in `shared/policy.ts`, a hint in the parked `backend/src`, empty headings in one marketing file. No effect |
| Plan not committed | Fixed: committed with the review fixes |

## 11. Rebuilt on new main (2026-12-23)

`main` moved to 3c059bde (LIC release), so the candidate was rebuilt as `release/prod-cleanup-2026-12-23`: the same six commits, no conflicts.

- Removed translations (84 per language), files (101), endpoints (12) and packages scanned again: nothing on the new `main` uses them.
- Backend tests 1252 pass, 0 fail, 1 skipped. Bot tests 399 pass. Type checks, guard, env-contract and production build pass.
- Every prerendered page has the same content as the build of 3c059bde. The only public files gone are the PDF, three images and ten help screenshots in section 4.
- Demo portal: 34 addresses in English and 14 in Hindi open with no page errors.
- Not repeated: the admin app build. Its files are the same as in the first candidate.

## 12. Rebuilt on new main (2026-12-28)

`main` moved to 2905713a (LIC delete, motor and term reading, share link fix, heading and blog fixes), so the candidate was rebuilt as `release/prod-cleanup-2026-12-28`: the same commits, no conflicts. Not pushed.

- The newer `main` commits touch none of the 101 deleted files, and use none of the 84 removed translations or 12 removed endpoints.
- Backend tests 1378 pass, 0 fail, 1 skipped. Bot tests 399 pass. Backend and bot type checks, guard, env-contract and production build pass. Frontend has the same 2 known type errors.
- Every prerendered page matches a build of 2905713a. The sitemap has the same addresses with newer dates. The only public files gone are the 14 in section 4.
- All 214 public pages open at phone width with no script errors. Demo portal: 32 pages in English and Hindi show the same text in both builds, with no errors.
- Server web log 17 to 24 Dec onwards: no calls to the endpoints checked, apart from our own four tests on 28 Dec.
- Before the push, `main` moved once more to a4a93def (security headers, two files, no overlap). Rebased, and tests, type checks, build and page comparison repeated.
- Not repeated: the admin app build (its folder is identical to the one on beta) and the old-server/new-server comparison. The server step still needs its own start-up test.
