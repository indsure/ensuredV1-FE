// Copy REFERENCE tables (no personal data) from prod into a folder OUTSIDE the repo.
//   PROD_DB_URL='...pooler.supabase.com:5432/postgres' node scripts/dev-db/copy-reference.mjs
//
// Explicit allowlist only. Each table was checked on 2026-11-28 for personal data:
//   policy_catalog  insurer plan wordings (insurer, plan, features). No people.
//   reserved_slugs  words advisors cannot use as page names.
// The output stays out of git because the repo is PUBLIC and the catalogue is our own work.
// Read-only on prod (COPY ... TO STDOUT).
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { die } from "./env.mjs";

export const REF_DIR = process.env.DEVDB_DATA_DIR || "E:/Indsurefi/dev-db-data";
export const REFERENCE_TABLES = ["policy_catalog", "reserved_slugs"];

const raw = process.env.PROD_DB_URL || die("set PROD_DB_URL (5432 session pooler) in this shell only");
const u = new URL(raw);
if (!/\.pooler\.supabase\.com$/.test(u.hostname)) die("PROD_DB_URL must be the Supabase pooler host");
u.port = "5432"; u.search = "";
const url = u.toString();
const mask = (s) => s.split(url).join("<prod-url>").split(decodeURIComponent(u.password)).join("<pw>");

mkdirSync(REF_DIR, { recursive: true });
for (const t of REFERENCE_TABLES) {
  let csv;
  try {
    csv = execFileSync("docker", ["exec", "-i", "supabase_db_indsure-dev", "psql", url, "-X", "-q", "-v", "ON_ERROR_STOP=1",
      "-c", `\\copy (select * from public.${t}) to stdout with (format csv, header)`], { encoding: "utf8", maxBuffer: 256 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] });
  } catch (e) { die(`copy ${t} failed: ` + mask(String(e.stderr || e.message)).slice(0, 500)); }
  writeFileSync(path.join(REF_DIR, `${t}.csv`), csv);
  console.log(`[ref] ${t}: ${csv.split("\n").length - 2} rows -> ${REF_DIR}/${t}.csv`);
}
