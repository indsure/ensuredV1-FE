// Shared helpers for the local dev database scripts. LOCAL ONLY.
//
// Every value comes from `supabase status` (the local stack). Nothing here reads
// the repo's .env files, and nothing here ever holds the shared prod database URL.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const DEVDB_DIR = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(DEVDB_DIR, "../..");
const CLI = path.join(DEVDB_DIR, "node_modules", ".bin", process.platform === "win32" ? "supabase.cmd" : "supabase");

// Anything that looks like the shared (beta + prod) Supabase project or any hosted Supabase.
export const PROD_MARKERS = [/khxbabotbvnyjwvqtumt/i, /\.supabase\.co\b/i, /pooler\.supabase\.com/i, /api\.indsure\.in/i];

export function die(msg) {
  console.error(`\n[dev-db] STOP: ${msg}\n`);
  process.exit(1);
}

export function supabase(args, opts = {}) {
  if (!existsSync(CLI)) die("Supabase CLI missing. Run: npm install --prefix scripts/dev-db");
  const banned = ["link", "push", "--linked", "--db-url", "repair", "--debug"];
  if (args.some((a) => banned.includes(a))) die(`refusing to run "supabase ${args.join(" ")}" from a dev-db script`);
  return execFileSync(CLI, [...args, "--workdir", ROOT], {
    encoding: "utf8",
    shell: process.platform === "win32",
    stdio: opts.inherit ? "inherit" : ["ignore", "pipe", "pipe"],
  });
}

export function isLoopback(urlStr) {
  try {
    const h = new URL(urlStr).hostname;
    return h === "127.0.0.1" || h === "localhost" || h === "[::1]";
  } catch {
    return false;
  }
}

/** Read the running local stack's URLs and keys. Stops if it is not running. */
export function localStack() {
  let out;
  try {
    out = supabase(["status", "-o", "env"]);
  } catch {
    die("the local database is not running. Start Docker Desktop, then run: npm run db:start");
  }
  const env = {};
  for (const line of out.split(/\r?\n/)) {
    const m = line.match(/^([A-Z_]+)="?(.*?)"?$/);
    if (m) env[m[1]] = m[2];
  }
  const need = ["API_URL", "DB_URL", "ANON_KEY", "SERVICE_ROLE_KEY"];
  for (const k of need) if (!env[k]) die(`supabase status did not report ${k}`);
  if (!isLoopback(env.API_URL) || !isLoopback(env.DB_URL)) die("supabase status reported a non-local address");
  return env;
}

/** Refuse if a value anywhere in this env looks like a hosted / prod address. */
export function assertNoProd(env, label) {
  for (const [k, v] of Object.entries(env)) {
    if (typeof v !== "string") continue;
    if (PROD_MARKERS.some((re) => re.test(v))) die(`${label}: ${k} points at a hosted/prod address`);
  }
}

/**
 * The repo-root .env/.env.local are loaded by backend/server/loadEnv.ts for any key
 * we do not set. In this worktree they must not exist, or must hold nothing hosted.
 */
export function assertRootEnvFilesSafe() {
  for (const f of [".env", ".env.local"]) {
    const p = path.join(ROOT, f);
    if (!existsSync(p)) continue;
    const txt = readFileSync(p, "utf8");
    if (PROD_MARKERS.some((re) => re.test(txt))) {
      die(`${f} in ${ROOT} contains a hosted/prod address. Local runs read it for any unset key. Remove it from this folder.`);
    }
  }
}
