#!/usr/bin/env node
/**
 * env-contract.mjs: every setting the code reads must be listed in .env.example.
 *
 * Written 2026-12-01 (infra plan, Phase 1 step 5). About 35 of the backend's ~60 settings were
 * undocumented, and a missing one falls back silently to a default. This keeps the list complete.
 *
 *   node checks/env-contract.mjs      # exit 1 if the code reads a setting .env.example lacks
 *
 * Reads: process.env.X / process.env["X"] in backend/server and shared (tests excluded), and
 * import.meta.env.VITE_X in frontend/client/src. Listed = a `NAME=` line in .env.example.
 */
import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(fileURLToPath(new URL(".", import.meta.url)), "..");

function walk(dir, out = []) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name === "node_modules" || e.name === "tests" || e.name.startsWith(".")) continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.(ts|tsx|mjs|js)$/.test(e.name) && !/\.test\.tsx?$/.test(e.name)) out.push(p);
  }
  return out;
}

const read = new Map(); // name -> first file that reads it
function collect(dirs, re) {
  for (const d of dirs) {
    for (const f of walk(join(ROOT, d))) {
      for (const m of readFileSync(f, "utf8").matchAll(re)) {
        if (!read.has(m[1])) read.set(m[1], relative(ROOT, f).replaceAll("\\", "/"));
      }
    }
  }
}
collect(["backend/server", "shared"], /process\.env(?:\.|\[\s*["'])([A-Z][A-Z0-9_]*)/g);
collect(["frontend/client/src"], /import\.meta\.env\.(VITE_[A-Z0-9_]+)/g);

const listed = new Set(
  readFileSync(join(ROOT, ".env.example"), "utf8")
    .split(/\r?\n/)
    .map((l) => l.match(/^([A-Z][A-Z0-9_]*)=/)?.[1])
    .filter(Boolean),
);

const missing = [...read].filter(([name]) => !listed.has(name)).sort(([a], [b]) => a.localeCompare(b));
const unused = [...listed].filter((name) => !read.has(name)).sort();

console.log(`[env-contract] code reads ${read.size} settings, .env.example lists ${listed.size}`);
if (unused.length) console.log(`[env-contract] listed but not read by backend/frontend code (fine if intended): ${unused.join(", ")}`);
if (missing.length) {
  for (const [name, file] of missing) {
    console.log(`[env-contract] MISSING ${name} (read in ${file})`);
    if (process.env.GITHUB_ACTIONS) console.log(`::error file=${file},title=Setting not in .env.example::${name} is read by the code but not listed in .env.example`);
  }
  console.log("[env-contract] add each one to .env.example with a comment saying what it does");
  process.exit(1);
}
console.log("[env-contract] ok");
