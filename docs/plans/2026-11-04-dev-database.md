# Dev database, Phase 1 (T2)

Status: CRITIQUED, see section 12, which overrides anything above it. Branch `devdb-phase1-2026-11-03`, worktree `E:/_wtdevdb`.

**BUILT 2026-11-28 (after the DB password was rotated). How-to: `scripts/dev-db/README.md`.** Differences from this plan:
- Scripts are Node (`scripts/dev-db/*.mjs`), not `.sh`. No `.env.dev.example` (the launcher takes every value from
  `supabase status`), no `rollbacks/` yet. Supabase CLI 3.4.0 is pinned in `scripts/dev-db/package.json`, never
  in the root package.json that EC2 installs. Config is `supabase/config.jsonc` (CLI v3).
- Privileges: pg_dump emits only grants, so the extras migration revokes all from the API roles and replays prod's
  exact grants. `db:diff` then reported "matches prod exactly" for the `public` schema. Storage policies and
  buckets are copied but not part of that comparison.
- Seed: two local auth logins plus the portal playground's invented demo book, re-keyed onto them.
  `calculator_reports` are not seeded (demo rows lack `result_data`). Reference tables (`policy_catalog`,
  `reserved_slugs`) are copied to `E:/Indsurefi/dev-db-data`, outside git, because the repo is public.
- Verified: rebuild from zero, login, dashboard/customers/policies/leads/corporate pages load with only
  127.0.0.1 hosts, 0 backend connections off the laptop, prod vite build carries no trace of the dev switch,
  data survives db:stop/db:start.
- Not pushed: pushing makes the full schema public (decision 10.2).

## 1. Goal

A developer can run one command and get a local Supabase with prod's schema and only fake data,
wipe it, and rebuild it, so nobody has to test against the database that beta and prod share.

## 2. Claims Ledger

No user-visible claims. Nothing here reaches a page, a customer or an advisor.
One internal claim: "dev schema equals prod". Source of truth: `npm run db:diff` output.

## 3. What gets built

| Path | What it is |
|---|---|
| `supabase/config.toml` | CLI config. Postgres major version matches prod. Project is never linked. |
| `supabase/migrations/<ts>_baseline.sql` | Schema-only snapshot of prod (see section 4) |
| `supabase/rollbacks/` | `_down` files. NOT in `migrations/`, because the CLI would run them as forward migrations |
| `supabase/seed/` + `scripts/dev-db/seed.mjs` | Fake advisors, families, policies, leads, claims, buckets |
| `scripts/dev-db/dump-baseline.sh` | Rebuilds the baseline from prod, schema only |
| `scripts/dev-db/diff.sh` | Schema-only dump of dev and prod, normalised, then diffed |
| `.env.dev.example` | Root env template for local. Paid services blank |
| `backend/server/lib/db.ts` | Turns SSL off for a loopback host only, if the local test proves it is needed |

`migrations/001` to `035` stay where they are, as history. They cannot build from empty, and the
baseline already contains their result. New migrations go in `supabase/migrations`.

## 4. Baseline contents

- `public` schema with `pg_dump --schema-only --no-owner`.
- Privileges are KEPT. 026 and 029 lock browser access using grants and revokes, so
  `--no-privileges` would produce a dev database that is more open than prod and hide real bugs.
- `pg_dump` skips objects we own in schemas it is told not to dump, so these are captured by query:
  triggers on `auth.users`, RLS policies on `storage.objects`, and the `storage.buckets` rows
  (config only, no customer data). Extensions are listed explicitly.
- Reads no table rows. Uses `--schema-only`, never the 30 Sep `_beta-db/dump/public.sql`, which
  holds real customer data.

## 5. Safety rails

- Never run `supabase link`. `db reset` and `db push` then have no remote to hit.
- `seed.mjs` refuses to run unless the database and Supabase hosts are `127.0.0.1` or `localhost`.
- The prod URL is read only by `dump-baseline.sh` and `diff.sh`, which run `pg_dump` and nothing else.
- Before committing, the baseline is scanned for secrets, emails, phones and hard-coded keys in
  function bodies. The repo is PUBLIC.
- The worktree `.env.local` points at local. The main checkout's `.env.local` points at the shared
  database, so the seed guard matters if someone runs from the wrong folder.

## 6. Dev settings for paid services

| Service | Local setting | Check |
|---|---|---|
| Gemini | `GEMINI_API_KEY` blank. Never the founder's key | AI routes fail cleanly, no billable call |
| Cashfree | App ID and secret blank until sandbox keys exist | `services/payments.ts:92` treats it as off |
| Email | `MAIL_SMTP_HOST` blank, app mail is a no-op. Auth mail goes to the local Supabase inbox | `lib/mailer.ts:25` |
| WhatsApp bot | Not started, `WA_BOT_KEY` blank | Bot routes refuse |

## 7. Blast radius

- Only `lib/db.ts` is shared with prod. The change must leave behaviour unchanged for every
  non-loopback host, and it needs an EC2 deploy only when the file next ships.
- `.claude/skills`, `WORKFLOW.md` and existing `migrations/` are untouched.
- Docs that say "no sandbox DB" go stale. Memory `project-local-run-notes` is updated on finish.

## 8. Unhappy paths

- Docker not running: `db:*` scripts stop with a plain message.
- Baseline fails to apply on empty Supabase, for example missing extension or a role reference:
  fix in the dump script, not by hand-editing the snapshot.
- Prod moves after the baseline: `db:diff` shows it, then a new migration is written.
- C: fills up: Docker data is on E:, but `npx` cache and temp files are on C:, 2.8 GB free. Point
  the npm cache and temp at E: for these scripts.
- Backend startup jobs (retention, reminders) run against seed data only, and mail is off.

## 9. Reversibility

Everything is additive and local. `supabase stop --no-backup` removes the containers and volumes.
Prod is read twice with `pg_dump --schema-only`, with no writes.

## 10. Founder decisions (escalate, do not guess)

1. CI schema diff against prod needs the prod DB URL as a GitHub secret on a public repo, and that
   password is still unrotated. Proposal: local `npm run db:diff` now, CI rebuild-from-zero with no
   prod access, and the CI prod diff only after rotation.
2. The schema becomes public in the baseline file. Most of it is already public through
   `migrations/`. Proposal: commit it after the scan, and show the founder anything unexpected.
3. Cashfree sandbox keys: only the founder can provide them. Payments stay off locally until then.

## 11. Done when

`supabase db reset` rebuilds from zero, `db:diff` is empty or every line is explained, the backend
connects and serves a seeded advisor login locally, a scan finds no real data in the seed, and
`npm run guard` is reported as it stands.

## 12. Finalize: critique results (2026-11-04)

The critic's verdict was that the plan fails as written. Items 1, 2, 3, 9 and 10 were re-checked by
the builder against the code. The rest are taken from the critic's file references.

| # | Failure | Resolution |
|---|---|---|
| 1 | `frontend/client/src/lib/supabase.ts:6-9` hard-codes the shared project, so a local browser login reaches prod | Fixed: allow an env override only when `import.meta.env.DEV`. Production builds cannot change, even if Vercel sets the variable |
| 2 | Blank `SUPABASE_URL` falls back to prod (`routes.ts:52`, `whatsapp/edits.ts:1305`) | Fixed: a dev launcher refuses to start the backend unless `DATABASE_URL` and `SUPABASE_URL` are both loopback |
| 3 | `.gitignore:27` ignores `.env.dev.example` | Fixed: add a negation below the rule |
| 4 | Schema-only leaves `policy_catalog`, `reserved_slugs` and `invite_codes` empty | Fixed: copy `policy_catalog` and `reserved_slugs` rows by explicit allowlist after checking they hold no personal data. Fake rows for `invite_codes` |
| 5 | SSL is also forced in `checks/*` and `scripts/ops/*` | `db.ts` fixed for loopback. Accepted for ops scripts, they are not part of local runs. Catalogue loading must not depend on them |
| 6 | Plain `pg_dump` output may not apply on Supabase | Fixed: use `supabase db dump` on session port 5432, then let the diff check privileges survived |
| 7 | Seed is undesigned | Fixed: design it from the real baseline. Create users through the local auth admin API, not raw inserts |
| 8 | "One command" is unbuilt | Fixed: add `db:reset`, `db:seed` and `db:diff` to `package.json` |
| 9 | Scan is unspecified, and `scripts/ops/add_invite.mjs:9` holds the same password as the root `.env` in a tracked file | Scan: named regex list with an allowlist. Password: ESCALATED, see below |
| 10 | Retention runs at boot+30s with no host gate (`index.ts:888-891`) | Accepted: it can only touch local data. Seed dates are relative to now, and `db:reset` restores them |

Escalated to the founder: rotate the database password, remove it from `add_invite.mjs`, and decide
whether the baseline dump waits for rotation.
