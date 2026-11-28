# Local dev database

A private copy of IndSure's database on this laptop: the same structure and
permissions as the live database, filled with **fake** data only. Use it to test
anything without touching the database that beta and indsure.in share.

## Everyday use

Docker Desktop must be running first.

| Command | What it does |
|---|---|
| `npm run db:start` | Start the local database |
| `npm run dev:local` | Start the app against it. Open http://127.0.0.1:5412 |
| `npm run db:reset` | Wipe it and rebuild from zero with fresh fake data |
| `npm run db:stop` | Stop it (data is kept until the next reset) |

Local test login (works only on this laptop's database):

- Advisor: `advisor@example.test` / `indsure-dev-local-1`
- Admin: `admin@example.test` / `indsure-dev-local-1`
- Invite code for testing sign-up: `DEVINVITE`

Emails the app sends locally land in the local inbox at http://127.0.0.1:54324,
never a real mailbox. Database browser: http://127.0.0.1:54323

## Safety rails

- `dev:local` refuses to start unless every database setting points at this laptop,
  and switches Gemini, Cashfree, mail, WhatsApp and Mixpanel off.
- The website code can switch to the local database only in a dev run, and only to a
  local address. Production builds cannot change.
- `seed.mjs` refuses to run against anything but the local database.
- Never run `supabase link` here. With no linked project, reset and push have no
  remote to touch.

## Keeping it in step with the live database (structure only)

These are the only scripts that read the live database, and they only read structure
or the two reference tables. Set `PROD_DB_URL` in the shell for that one command.

| Command | What it does |
|---|---|
| `npm run db:diff` | Compare local structure with live. "matches prod exactly" = in step |
| `npm run db:baseline` | Re-copy the live structure into `supabase/migrations` |
| `node scripts/dev-db/copy-reference.mjs` | Re-copy the plan catalogue + reserved slugs to `E:/Indsurefi/dev-db-data` (outside git: the repo is public) |

The fake families, policies and leads come from the portal playground demo data
(`frontend/client/src/lib/playground/seed.ts`), re-keyed onto the local advisor login.
