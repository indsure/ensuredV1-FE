// Compare the structure of the local dev database with prod. Read-only on both sides.
//   PROD_DB_URL='postgresql://...pooler.supabase.com:5432/postgres' npm run db:diff
// Empty output (or only explained lines) means local matches prod.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { DEVDB_DIR, ROOT, die } from "./env.mjs";

const raw = process.env.PROD_DB_URL || die("set PROD_DB_URL (5432 session pooler) in this shell only");
const u = new URL(raw);
if (!/\.pooler\.supabase\.com$/.test(u.hostname)) die("PROD_DB_URL must be the Supabase pooler host");
u.port = "5432"; u.search = "";
const prod = u.toString();
const mask = (s) => s.split(prod).join("<prod-url>").split(decodeURIComponent(u.password)).join("<pw>");

const CLI = path.join(DEVDB_DIR, "node_modules", ".bin", process.platform === "win32" ? "supabase.cmd" : "supabase");
const tmp = mkdtempSync(path.join(os.tmpdir(), "devdb-diff-"));
function dump(args, file) {
  try {
    execFileSync(CLI, ["db", "dump", ...args, "--schema", "public", "-f", file, "--workdir", ROOT], {
      stdio: ["ignore", "pipe", "pipe"], shell: process.platform === "win32", encoding: "utf8",
    });
  } catch (e) { die("dump failed: " + mask(String(e.stderr || e.message)).slice(0, 600)); }
  return readFileSync(file, "utf8");
}
const norm = (s) => s.split(/\r?\n/).map((l) => l.trimEnd()).filter((l) => l && !l.startsWith("--") && !/^SET |^SELECT pg_catalog\.set_config/.test(l));

const a = new Set(norm(dump([`--remote=${prod}`], path.join(tmp, "prod.sql"))));
const b = new Set(norm(dump([], path.join(tmp, "local.sql"))));
const onlyProd = [...a].filter((l) => !b.has(l));
const onlyLocal = [...b].filter((l) => !a.has(l));
writeFileSync(path.join(tmp, "diff.txt"), [...onlyProd.map((l) => "PROD  " + l), ...onlyLocal.map((l) => "LOCAL " + l)].join("\n"));
if (!onlyProd.length && !onlyLocal.length) console.log("[diff] local structure matches prod exactly");
else {
  console.log(`[diff] ${onlyProd.length} line(s) only in prod, ${onlyLocal.length} only in local:`);
  for (const l of onlyProd.slice(0, 40)) console.log("  PROD  " + l);
  for (const l of onlyLocal.slice(0, 40)) console.log("  LOCAL " + l);
  console.log(`  full list: ${path.join(tmp, "diff.txt")}`);
  process.exitCode = 2;
}
