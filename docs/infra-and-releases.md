# Infrastructure: from laptop to production

Written 2026-11-30. Status: **proposal, nothing here is built yet.**

This explains how IndSure runs today, the setup we are moving to, and the concepts behind it.
Part A to C are for everyone. Part D is the build spec: enough detail for an engineer (or Claude
on another machine) to create the files.

Diagrams use Mermaid, which GitHub and VS Code render automatically.

---

# Part A: Today

## A1. The pieces

| Program | What it does | Folder | Runs in production on |
|---|---|---|---|
| Frontend | The website in the browser | `frontend/` | Vercel |
| Backend (API) | Logins, policy analysis, payments | `backend/server/` | AWS EC2 machine, `api.indsure.in`, under pm2 |
| WhatsApp bot | Answers advisors on WhatsApp | `whatsapp-bot/` | Same EC2 machine, under pm2 |
| Database | Stores everything | `migrations/`, `supabase/` | Supabase (hosted Postgres) |

**EC2** is a rented Linux computer on AWS. **pm2** keeps a program running and restarts it if it
crashes. **nginx** receives web traffic on the server and passes it to the backend.

## A2. How code reaches production

```mermaid
flowchart LR
  dev[Laptop] -->|git push| gh[GitHub]
  gh -->|"automatic: push to main"| vercel[Vercel production<br/>indsure.in]
  gh -->|"automatic: push to any other branch"| prev[Vercel preview<br/>beta = pr-6]
  dev -->|"hand-edited hunks over SSH"| ec2[EC2: backend + bot]
  dev -->|"SQL run by hand"| db[(Supabase prod)]
```

Only the frontend comes from git automatically, through Vercel's connection to the GitHub repo
(C8). The backend is changed by "splicing" edited
sections of files onto the server, so **the code running in production is not any commit in
git.** Database changes are also applied by hand.

## A3. Where local and production drift

1. **Production code is not in git** (A2). Nobody can say exactly what is live, and rollback means
   undoing hand edits.
2. **`npm run dev` uses the production database.** The root `.env` points at the real Supabase
   project. `npm run dev:local` is the safe path but it is opt-in.
3. **About 35 of the ~60 settings the backend reads are undocumented.** `.env.example` is
   incomplete, and missing settings fall back silently to weak defaults. For example, a missing
   `IP_HASH_SALT` falls back to a hardcoded value at `routes.ts:7140`.
4. **`NODE_ENV` means different things on different machines.** The code comments contradict each
   other about whether the server runs `production` or `development`. Error hiding and job cleanup
   depend on it.
5. **Ports and allowed origins in `.env.example` are wrong** (3000 and 5173, where the app uses
   5000 and 5412).
6. **No pinned Node.js version.** The backend uses compiled packages (Playwright, canvas, OCR)
   that can behave differently on a Mac and on Ubuntu.
7. **No automated tests on push.** There is no `.github/workflows/`.
8. **Two migration systems.** Local is copied from prod, prod is changed by hand (B3).

Good things to keep: the local Supabase stack (`npm run db:start`) with its safety guards, fake
seed data, `npm run db:diff`, and Vercel deploying from git.

---

# Part B: Concepts

## B1. Images and containers

An **image** is a sealed box holding a program and everything it needs to run: the operating
system libraries, the exact Node.js version, the npm packages and our code. It is built from a
recipe file called a **Dockerfile**. Once built, an image never changes.

A **container** is an image that is running. You can start many containers from one image, on any
machine with Docker installed.

```mermaid
flowchart LR
  df[Dockerfile<br/>the recipe] -->|docker build| img[Image<br/>sealed box, never changes]
  img -->|docker run| c1[Container on a laptop]
  img -->|docker run| c2[Container on EC2]
```

Why this helps us:

- **Same box everywhere.** The laptop and the server run the identical Node version, libraries
  and code. "It worked on my machine" stops being possible.
- **Tested means deployed.** The exact box that passed the tests is the one that goes live. Nothing
  is reinstalled or rebuilt on the server.
- **Rollback is instant.** Old images are kept. Going back means starting the previous one.
- **The server stays simple.** EC2 needs only Docker. No Node, no npm, no Playwright install.

What does **not** go in an image: secrets and settings. Those are handed to the container when it
starts (B2). That is what lets one image serve every environment.

## B2. Container registry

A **container registry** is a warehouse for images. You build an image once, **push** it to the
registry, and any machine with permission can **pull** it.

We will use **GitHub Container Registry (GHCR)**, which lives inside our GitHub account. Images
are addressed like this:

```
ghcr.io/<owner>/indsure-backend:v1.5.0
        └ owner  └ image name     └ tag
```

A **tag** is a label on an image. One image can carry several tags:

| Tag | Meaning |
|---|---|
| `sha-ab12cd3` | Built from git commit `ab12cd3`. Every image gets one. |
| `main` | The latest build from the `main` branch. Moves forward. |
| `v1.5.0` | A released version. Never moves once set. |

The registry must be **private**: the repo is public, but our images should not be.

## B3. Environments and settings

An **environment** is one place the app runs. We have:

| Environment | Who uses it | Database | How it is started |
|---|---|---|---|
| `local` | One developer | Local Supabase on the laptop, fake data | `npm run dev:local` |
| `production` | Customers | Supabase prod | GitHub Release |
| `beta` | Beta testers. Frontend only: its own Vercel preview, using the production backend (C6) | Supabase prod (shared) | `beta.yml` (C8) |

**Settings** (environment variables, or "env vars") are named values the program reads at start,
such as `DATABASE_URL` or `GEMINI_API_KEY`. They live outside the code in an **env file**.

The rule that keeps everything in sync:

> **Same image everywhere. Only the env file differs.**

```mermaid
flowchart TB
  img["Image indsure-backend:v1.5.0"]
  img --> L["local<br/>env: local Supabase, paid services off"]
  img --> P["production<br/>env: prod Supabase, real keys"]
```

Three supporting rules:

1. **`.env.example` lists every setting** the code reads, marked required or optional. A check in
   CI fails if code reads a setting that is not listed.
2. **The backend refuses to start** in production if a required setting is missing. No silent
   fallbacks.
3. **One setting says which environment this is:** `APP_ENV` = `local` or `production`. Behaviour
   branches on `APP_ENV`. `NODE_ENV` is always `production` inside the image. `DEPLOY_ENV` is
   removed.

## B4. Migrations

A **migration** is a small file that changes the database's shape, for example "add a column
`phone_verified` to `agents`". It does not touch the data itself. Migrations run in order, each
building on the last.

**Today**, prod is the original and local is a photocopy:

```mermaid
flowchart LR
  m["migrations/044.sql"] -->|"1. run by hand"| prod[(Prod)]
  prod -->|"2. snapshot (db:baseline)"| snap[baseline.sql]
  snap -->|"3. db:reset"| local[(Local)]
```

To test a new migration on your laptop, you must first apply it to the real database. That is
backwards.

**Target**: the migration files in git are the original, and both databases are built from them.
This is the standard Supabase CLI workflow.

```mermaid
flowchart LR
  files["supabase/migrations/*.sql<br/>(in git, reviewed)"]
  files -->|"supabase db reset"| local[(Local)]
  files -->|"CI: fresh database"| ci[(CI test DB)]
  files -->|"release, after approval:<br/>supabase db push"| prod[(Prod)]
```

Analogy: today we copy the real building to make a scale model. In future both are built from the
same blueprints, and changes are tried on the model first.

Day to day:

```bash
npx supabase migration new phone_verified   # creates supabase/migrations/<timestamp>_phone_verified.sql
# write the SQL
npm run db:reset                            # local rebuilt from all migrations + fake seed
# test, commit, open a pull request
```

Rules:

- **Never edit a migration after it has run on prod.** Write a new one.
- **Never change prod structure from the Supabase dashboard.** `npm run db:diff` stays as the
  alarm that catches it.
- **Write changes in two steps when removing things** ("expand, then contract"). Release 1 adds
  the new column and the code uses it. Release 2, later, removes the old column. This way the
  previous release still works against the new database, so a rollback is always safe.

What happens to existing files:

- `supabase/migrations/20261128000000_baseline.sql` and `..._extras.sql` become migration zero.
  Prod is told once that they are already applied (D8).
- `migrations/001` to `043` are frozen as history. They are already part of the baseline.
- `npm run db:baseline` (re-snapshot prod) is retired after the switch.

---

# Part C: The target setup

## C1. The whole picture

```mermaid
flowchart LR
  subgraph laptop[Laptop]
    code[Code + migrations]
  end
  subgraph github[GitHub]
    pr[Pull request<br/>CI: tests, migration check, image build]
    main[main branch<br/>image built once, pushed]
    rel[Release v1.5.0<br/>same image tagged, approved]
    betab[beta branch<br/>beta.yml]
    ghcr[(GHCR registry)]
  end
  subgraph prod[Production]
    db[(Supabase prod)]
    ec2[EC2: Docker Compose<br/>backend + bot]
    vercel[Vercel production<br/>frontend]
    vprev[Vercel preview<br/>beta frontend]
  end
  code --> pr --> main --> rel
  code --> betab
  main -->|push sha-abc| ghcr
  rel -->|tag v1.5.0| ghcr
  rel -->|1. migrations| db
  ghcr -->|2. pull image| ec2
  rel -->|"3. Vercel CLI: build + deploy --prod"| vercel
  betab -->|"Vercel CLI: build + deploy"| vprev
```

## C2. How local development works

```mermaid
flowchart TB
  browser[Browser 127.0.0.1:5412]
  subgraph mac[Laptop]
    vite[Vite dev server<br/>frontend, runs directly]
    subgraph docker[Docker]
      be[backend container<br/>same image as prod + live code]
      bot[bot container]
      subgraph sb[Supabase CLI stack]
        pg[(Postgres :54322)]
        api[Auth / Storage / API :54321]
        mail[Mail inbox :54324]
      end
    end
  end
  browser --> vite
  vite -->|/api| be
  browser -->|login| api
  be --> pg
  be --> api
  bot --> be
```

Steps:

```bash
npm run db:start     # Supabase stack (already exists today)
npm run dev:local    # backend + bot in Docker, frontend via Vite
```

- **Backend and bot** run in containers built from the **same Dockerfile as production**, so the
  Node version and system libraries match prod exactly. For fast editing, a dev-only file
  (`compose.dev.yaml`) mounts your source folders into the container and restarts on save. The
  environment is identical to prod; only the code is your working copy.
- **Frontend** keeps running through Vite directly on the laptop. It is a static site, Vercel
  builds it in production, and a container would only slow down editing.
- **Settings** come from `supabase status` (local keys) plus the local defaults, as `dev:local`
  does today. Paid services (Gemini, Cashfree, mail, WhatsApp, Mixpanel) stay off.
- To run the **exact production image** locally, for a final check before release:
  `IMAGE_TAG=sha-ab12cd3 docker compose up` (without the dev file).

## C3. From change to production

```mermaid
sequenceDiagram
  actor Dev as Developer
  participant GH as GitHub
  participant CI as GitHub Actions
  participant R as GHCR
  actor A as Approver
  participant DB as Supabase prod
  participant E as EC2
  participant V as Vercel

  Dev->>GH: Pull request
  GH->>CI: ci.yml: type check, tests, migrations on fresh DB, env check, image build
  CI-->>GH: pass / fail
  Dev->>GH: Merge to main
  Note over GH,V: Merging no longer deploys anything to Vercel
  GH->>CI: build.yml
  CI->>R: push indsure-backend:sha-abc, indsure-bot:sha-abc
  Dev->>GH: Publish release v1.5.0
  GH->>CI: release.yml
  CI->>R: tag sha-abc as v1.5.0 (no rebuild)
  CI->>A: Waiting for approval
  A-->>CI: Approve
  CI->>DB: supabase db push (new migrations only)
  CI->>E: pull v1.5.0, restart containers
  CI->>E: health check reports commit abc
  CI->>V: Vercel CLI: build at tag v1.5.0, deploy --prod
```

The key idea is **build once, promote**. The image is built a single time when code reaches
`main`. The release does not rebuild it; it only adds the version label to the image that already
exists. So production runs the exact bytes that CI tested.

## C4. GitHub Releases

A **tag** is a permanent label on one git commit, such as `v1.5.0`. A **GitHub Release** is a page
built on a tag, with notes on what changed. Publishing one starts `release.yml`.

To release:

1. Go to **Releases → Draft a new release**.
2. Create tag `v1.5.0` on `main`.
3. Click **Generate release notes**. Add a line for each new migration.
4. Publish. Then approve the deploy when GitHub asks.

Version numbers are `vMAJOR.MINOR.PATCH`: patch for fixes (`v1.4.1`), minor for new features
(`v1.5.0`), major for changes that need coordination (`v2.0.0`).

An **approval gate** comes from a GitHub **Environment** named `production`: a target with its
own secrets and a rule that a named person must click Approve before the job continues.

## C5. Production on EC2

```mermaid
flowchart LR
  internet((Internet)) -->|443| nginx[nginx on the host<br/>TLS, blocks /api/internal/]
  nginx -->|127.0.0.1:5000| be[backend container]
  bot[bot container<br/>shares backend's network] -->|127.0.0.1:5000| be
  be --> sb[(Supabase prod)]
  be --> ext[Gemini, Cashfree, SES]
  bot --> wa[WhatsApp]
  vol1[(wa-auth volume)] --- bot
  envf["/etc/indsure/backend.env"] -.-> be
  envb["/etc/indsure/bot.env"] -.-> bot
```

- nginx stays on the host as today.
- **Docker Compose** replaces pm2. It reads `/opt/indsure/compose.yaml`, which names the images
  and the version to run. `restart: unless-stopped` restarts crashed containers and starts them
  after a reboot.
- Deploying a version is two commands:
  `IMAGE_TAG=v1.5.0 docker compose pull && IMAGE_TAG=v1.5.0 docker compose up -d`.
- **Rollback** is the same command with the previous tag, about a minute. Database changes are
  not rolled back, which is why migrations follow the expand/contract rule (B4).

## C6. Beta shares production (decision: keep for now)

Beta testers use the same backend and database as customers. They see different frontend
features (a separate Vercel preview deploy, see C8), but every backend release reaches both at
once.

| Pros | Cons |
|---|---|
| One server, one database, one bill | A release cannot be tried on beta first: the backend goes to everyone at once |
| No data copying or second set of secrets | A bad migration affects real customers immediately |
| Beta testers see real data and real behaviour | Beta testers write test records into the real database |

What reduces the risk meanwhile: CI runs every migration on a fresh database, the approval gate,
expand/contract migrations, and running the exact release image locally (C2) before publishing.

When beta needs to be separate, add a staging environment: a second Supabase project, a second
backend container on EC2 with its own env file, and a `staging` GitHub Environment. The images
and workflows stay the same; only another env file is added.

## C7. Where secrets live

| What | Where | Who can read it |
|---|---|---|
| Server settings (DB URL, Gemini key, salts) | `/etc/indsure/backend.env` and `bot.env` on EC2, mode 600 | root on EC2 |
| Deploy credentials (SSH key, `PROD_DB_URL` for migrations, `VERCEL_TOKEN`, `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID`) | GitHub → Settings → Environments → `production` | Workflows only, after approval |
| Frontend settings (`VITE_*`) | Vercel dashboard, fetched at build time by `vercel pull` | Vercel project members |
| Registry read token for EC2 | `docker login ghcr.io` on EC2 once | root on EC2 |

Never in the image, never in the repo. `.dockerignore` excludes every `.env*` file.

## C8. Frontend on Vercel Hobby, without auto-deploy

**Decision:** stay on the free Hobby plan, switch off Vercel's Git auto-deploy for every branch,
and deploy only through the Vercel CLI from GitHub Actions.

**How Vercel deploys today.** Nothing in the code triggers it. The Vercel project is connected to
the GitHub repo in the Vercel dashboard. GitHub notifies Vercel of every push. A push to `main`
becomes a production deploy, and any other branch becomes a preview. `frontend/vercel.json` only
says how to build (command, output folder, redirects), not when.

**Why change it.** Hobby cannot build from Git when the repo is **private** and owned by an
organisation (`indsure`). The repo had to be made public for beta to build again. The CLI does not
have this limit: it uploads the site directly, so the repo can be private on any plan. It also
puts the frontend under the same release and approval process as the backend.

```mermaid
flowchart LR
  rel[GitHub Release v1.5.0] --> a1["release.yml<br/>vercel pull / build / deploy --prod"]
  a1 -->|upload built site| prod[Vercel production<br/>indsure.in]
  beta[Push to the beta branch<br/>or Run workflow] --> a2["beta.yml<br/>vercel build / deploy"]
  a2 -->|upload built site| prev[Vercel preview]
  prev -->|alias| bdom[beta domain]
  push[Any git push] -. no longer deploys .-> prod
  push -. no longer deploys .-> prev
```

What each command does:

| Command | What it does |
|---|---|
| `vercel pull --yes --environment=production` | Downloads the project settings and the `VITE_*` values from Vercel |
| `vercel build --prod` | Builds the site on the GitHub runner into `.vercel/output` |
| `vercel deploy --prebuilt --prod` | Uploads only the built site and makes it live |

Settings that stay in the Vercel dashboard and must not change:

- **Root Directory = `frontend`.** The CLI reads it from the project.
- **"Include files outside the root directory in the Build Step" = on.** The frontend build imports
  `shared/`, `whatsapp-bot/src` and `backend/server/whatsapp` (`vite.config.ts`). The CLI must be
  run from the **repo root** for the same reason.

**Manual deploy from a laptop** (fallback if GitHub Actions is down):

```bash
git checkout v1.5.0                            # never deploy uncommitted work
vercel pull --yes --environment=production
vercel build --prod
vercel deploy --prebuilt --prod
```

Avoid plain `vercel deploy --prod`: it uploads the working folder as it is, including uncommitted
changes and local files.

**Rollback:** in the Vercel dashboard, open an earlier production deploy and choose **Promote**
(or run `vercel rollback`). No rebuild is needed.

**Hobby caveat.** Vercel's Hobby terms are for personal, non-commercial use, and IndSure is
commercial. Vercel can pause such projects. Moving to Pro later needs no change to this setup:
the same workflows keep working.

---

# Part D: Build spec

Reference for whoever implements this. Facts below were checked against the code on 2026-11-30.

## D1. Files to create or change

| File | Purpose |
|---|---|
| `.nvmrc` | `22` (matches local Node 22.12) |
| `.dockerignore` | Keep secrets and bulk out of images |
| `backend/Dockerfile` | Backend image |
| `whatsapp-bot/Dockerfile` | Bot image |
| `compose.yaml` | Base services, used locally and on EC2 |
| `compose.dev.yaml` | Local-only overrides: source mounts, watch mode |
| `deploy/compose.prod.yaml` | Production overrides, copied to EC2 as `/opt/indsure/compose.yaml` |
| `.github/workflows/ci.yml`, `build.yml`, `release.yml` | C3 |
| `.github/workflows/beta.yml` | Beta frontend deploy via the Vercel CLI (C8) |
| `checks/env-contract.mjs` | Fails if code reads an env var missing from `.env.example` |
| `backend/server/loadEnv.ts` | Required-variable check when `APP_ENV=production` |
| `.env.example` | Complete list, grouped required/optional, correct ports |
| `scripts/dev-db/launch.mjs` | Start containers via compose, not `tsx` on the host |
| `frontend/vercel.json` | Turn off Git auto-deploy for every branch |
| `.gitignore` | Add `.vercel/` (created by `vercel link` / `vercel pull`, holds project ids and pulled env values) |
| `package.json` | `dev` becomes the safe local path; prod-DB dev renamed `dev:against-prod` |

## D2. Facts that shape the images

- **Build context must be the repo root.** The backend imports from `shared/` and from
  `frontend/client/src/lib/` (about 10 files, e.g. `exactMath`, `compareInsights`). The bot imports
  `backend/server/whatsapp/understand.js`. Copy only those folders, not the whole repo.
- **Working directory must be `backend/`.** `routes.ts` writes temp files to the relative path
  `uploads/`, `index.ts` creates `backend/uploads`, and `aiService.ts:164` resolves
  `process.cwd()/server/data/mocks`.
- **Playwright is locked at 1.58.2** (`backend/package-lock.json`). Use base image
  `mcr.microsoft.com/playwright:v1.58.2-noble`, which includes Chromium and its system libraries.
  Confirm its bundled Node major is 22; if not, install Node 22 in the image. Bump both together.
- Native packages: `@napi-rs/canvas` 1.0.9, `tesseract.js` 6.0.1 (+ `@tesseract.js-data/eng`).
  Both have prebuilt Linux binaries; `npm ci` inside the image is enough.
- **The code runs from TypeScript via `tsx`** (there is no compile step). Keep that: the command is
  `npx tsx server/index.ts`. Install with `npm ci` including dev dependencies, since `tsx` is one.
- **The bot's internal API only accepts loopback callers.** `backend/server/whatsapp/routes.ts:72`
  requires `req.socket.remoteAddress` to be `127.0.0.1`. Run the bot with
  `network_mode: "service:backend"` so it shares the backend's network and reaches it at
  `http://127.0.0.1:5000`. Do not loosen the check.
- nginx forwards to `127.0.0.1:5000`. Publish the backend as `127.0.0.1:5000:5000`, never
  `0.0.0.0`. `trust proxy 1` (`index.ts:309`) stays correct.
- **CPU architecture.** Macs with Apple Silicon are `arm64`. Check EC2 with `uname -m`. Build
  multi-platform images (`linux/amd64,linux/arm64`) so one tag works on both.
- **Bake the commit into the image** (`ARG GIT_SHA` → `ENV APP_COMMIT`), and have `/api/health`
  return it. The version tag is added after the build, so the commit is what the release checks.

## D3. Image specs

**`.dockerignore`**: `**/node_modules`, `**/.env*` (but keep `.env.example`), `.git`,
`**/uploads`, `test_policies`, `policyfiles`, `downloads`, `load-test`, `docs`, `admin-app`,
`frontend/dist`, `*.log`.

**`backend/Dockerfile`**:
- `FROM mcr.microsoft.com/playwright:v1.58.2-noble`
- `WORKDIR /app/backend`, copy `backend/package.json` + lock, `npm ci`
- Copy `backend/server`, `backend/catalog_entry_ages.json`, `shared/` to `/app/shared`, and the
  imported `frontend/client/src/lib/*.ts` files to `/app/frontend/client/src/lib/` (keeping
  relative paths intact)
- `ENV NODE_ENV=production PORT=5000`, plus `APP_COMMIT` from the build arg
- Run as the image's non-root user (`pwuser`); make `/app/backend/uploads` writable by it
- `HEALTHCHECK` on `http://127.0.0.1:5000/api/health`
- `CMD ["npx", "tsx", "server/index.ts"]`

**`whatsapp-bot/Dockerfile`**:
- `FROM node:22-bookworm-slim`
- `WORKDIR /app/whatsapp-bot`, `npm ci` from its own lock, copy `whatsapp-bot/src`,
  `whatsapp-bot/scripts`, and `backend/server/whatsapp/` to `/app/backend/server/whatsapp/`
- `WA_AUTH_DIR=/data/wa-auth` (a volume), `WA_TMP_DIR=/tmp/indsure-wa`
- `CMD ["npx", "tsx", "src/index.ts"]`

## D4. Compose specs

**`compose.yaml`** (base):
- `backend`: image `ghcr.io/<owner>/indsure-backend:${IMAGE_TAG:-main}`, port
  `127.0.0.1:5000:5000`, `env_file` given by the override, `restart: unless-stopped`, logging
  `json-file` with `max-size: 10m`, `max-file: 5` (otherwise logs fill the disk)
- `bot`: image `ghcr.io/<owner>/indsure-bot:${IMAGE_TAG:-main}`, `network_mode: "service:backend"`,
  `depends_on: backend`, volume `wa-auth:/data/wa-auth`, `BACKEND_URL=http://127.0.0.1:5000`

**`compose.dev.yaml`** (local only):
- Add `build:` sections (context `.`, the Dockerfiles above) so local builds the same recipe
- Mount `backend/server`, `shared`, `frontend/client/src/lib`, `whatsapp-bot/src` read-only
- Backend command `npx tsx watch server/index.ts`
- `extra_hosts: ["host.docker.internal:host-gateway"]`; the backend reaches local Supabase at
  `http://host.docker.internal:54321` and Postgres at `host.docker.internal:54322`
- `APP_ENV=local`, env generated by `dev:local` from `supabase status`, paid services blank

Local gotchas:
- `scripts/dev-db/env.mjs` `isLoopback()` must accept `host.docker.internal` as local.
- Any Supabase URL the backend hands to the browser (e.g. signed storage links) will contain
  `host.docker.internal`, which a Mac browser cannot resolve by default. Add
  `127.0.0.1 host.docker.internal` to `/etc/hosts` once, and note it in the dev-db README.

**`deploy/compose.prod.yaml`** (EC2): no `build:`, `env_file: /etc/indsure/backend.env` and
`/etc/indsure/bot.env`, `APP_ENV=production`. The bot's volume maps to the existing
`/home/ubuntu/wa-auth` so the WhatsApp login survives the move.

## D5. Environment variables

- `.env.example`: one entry per variable the code reads (backend ~60, list via
  `grep -rhoE 'process\.env\.[A-Z0-9_]+' backend/server shared`), each with a comment and
  `# required in production` where it applies. Ports `5000` and `5412`.
- Required in production at minimum: `DATABASE_URL`, `SUPABASE_URL`, `SUPABASE_ANON_KEY`,
  `SUPABASE_SERVICE_ROLE_KEY`, `GEMINI_API_KEY`, `IP_HASH_SALT`, `USAGE_HASH_SALT`,
  `CORP_SESSION_SECRET`, `CORS_ORIGIN`, `PUBLIC_APP_ORIGIN`, `MAIL_SMTP_*`, `CASHFREE_*`,
  `WA_BOT_KEY`. Confirm the final list against the live EC2 env file.
- Remove the hardcoded fallback salt at `routes.ts:7140` and the empty-string fallback at
  `corporateRoutes.ts:51` once the startup check exists.
- Replace `NODE_ENV` branches meant to mean "is this production" (`index.ts:396`, `index.ts:861`,
  `routes.ts:1682`) with `APP_ENV === "production"`. Drop `DEPLOY_ENV`.
- `whatsapp-bot/.env.example` is already complete; keep it in step.

## D6. Workflow specs

**`ci.yml`**, on every pull request:
1. `npm ci` in root, `backend/`, `frontend/`, `whatsapp-bot/`, `scripts/dev-db/`
2. `npm run check`, `npm test`, `npm run build --prefix frontend`, bot `check` and `test`
3. `node checks/env-contract.mjs`
4. `npx supabase start` then `npx supabase db reset` (proves all migrations apply to an empty
   database; GitHub's Ubuntu runners have Docker). Seeding is skipped: reference data lives
   outside git.
5. Build both images without pushing

**`build.yml`**, on push to `main`:
- `docker/setup-buildx-action`, `docker/login-action` to `ghcr.io` with `GITHUB_TOKEN`
- Build multi-platform, push tags `sha-<short>` and `main`, pass `GIT_SHA`
- Permissions: `packages: write`

**`release.yml`**, on `release: published`:
1. Resolve the tag's commit; fail if `sha-<short>` images do not exist (commit was not built on
   `main`)
2. Retag without rebuilding:
   `docker buildx imagetools create -t ghcr.io/<owner>/indsure-backend:v1.5.0 ghcr.io/<owner>/indsure-backend:sha-<short>`
   (same for the bot)
3. `environment: production` (approval gate) on all later steps
4. Migrations: `npx supabase db push --db-url "$PROD_DB_URL" --dry-run`, print the list, then run
   without `--dry-run`. Use the 5432 session pooler URL.
5. Deploy over SSH as a dedicated `deploy` user:
   `cd /opt/indsure && IMAGE_TAG=v1.5.0 docker compose pull && IMAGE_TAG=v1.5.0 docker compose up -d`.
   Restrict the EC2 security group, or use AWS SSM Run Command instead of SSH to avoid opening
   port 22.
6. Poll `https://api.indsure.in/api/health` until `commit` matches; fail otherwise
7. Frontend, checked out at the release tag, run from the repo root:
   `npx vercel pull --yes --environment=production --token "$VERCEL_TOKEN"`,
   `npx vercel build --prod --token ...`, `npx vercel deploy --prebuilt --prod --token ...`.
   Job env: `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID` (from `.vercel/project.json` after a local
   `vercel link`). Pin the CLI version (`npx vercel@<version>`).

**`beta.yml`**, on push to the beta branch (today `pr-6`) and on `workflow_dispatch`:
- `npx vercel pull --yes --environment=preview`, `npx vercel build`, then
  `url=$(npx vercel deploy --prebuilt)` and `npx vercel alias set "$url" <beta-domain>`
- Set `VERCEL_ENV=preview` explicitly in the job env: `vite.config.ts` switches the corporate
  portal on only when `VERCEL_ENV` is `preview`, and Git-triggered builds used to set it for us
- No approval gate. Uses a `beta` GitHub Environment holding the same three Vercel secrets
- The beta domain is the one currently attached to `pr-6` in the Vercel dashboard (check it there)

**`frontend/vercel.json`**: add `"git": { "deploymentEnabled": false }`. Pushes to any branch stop
deploying. Every deploy then comes from `release.yml`, `beta.yml` or a manual CLI run.

The dev-db scripts keep their ban on `supabase push`, `link` and `--db-url`. Only `release.yml`
holds the prod database URL.

## D7. Other fixes

- `scripts/dev-db/seed.mjs:28` and `copy-reference.mjs:14` default to `E:/Indsurefi/dev-db-data`
  (Windows). Default to `~/.indsure/dev-db-data` instead.
- Root `package.json` and `backend/package.json` list different dependencies. The image uses
  `backend/package.json` only; that file must stay complete (it is, as of 2026-09-01).
- `launch-indsure.bat` and the README should point to the safe local command.

## D8. One-time switchover, in order

1. **Reconcile EC2 with git.** Copy the live backend and bot folders off the server and diff them
   against `main`. Commit anything that exists only on the server. **Skipping this means the first
   release deletes those changes.**
2. Copy the live EC2 env files; use them to complete `.env.example` (names only, no values).
3. Run `npm run db:diff` and confirm prod matches the baseline. Then mark the baseline as applied
   in prod, once:
   `npx supabase migration repair --status applied 20261128000000 20261128000001 --db-url "$PROD_DB_URL"`
4. **Vercel.** Locally, from the repo root: `vercel link` to the production project, copy the ids
   from `.vercel/project.json` into the `production` and `beta` GitHub Environments, and create a
   `VERCEL_TOKEN` (Vercel → Account Settings → Tokens). In the dashboard, confirm Root Directory is
   `frontend`, the "include files outside the root directory" setting is on, and note the beta
   domain. Remove the stale projects (`ensured-fe`, `ensured-v1-fe`, `ensured-v1-fe-ykha`,
   `extraordinary-surprise`) if they still exist.
5. Merge the files from D1. Let `build.yml` produce the first images. From this merge on, pushes
   no longer deploy the frontend; production stays on its last deploy until the first release.
6. On EC2: install Docker and the compose plugin, `docker login ghcr.io` with a read-only token,
   create `/etc/indsure/*.env`, place `/opt/indsure/compose.yaml`.
7. Cut over during a quiet hour: `pm2 stop all`, `docker compose up -d`, check `/api/health`, test
   a login and an upload, check the bot replies. Keep pm2 installed for a week as the fallback.
8. Run `beta.yml` once by hand and check the beta domain shows the new deploy.
9. Publish the first release (`v1.0.0`) to prove the pipeline end to end.
