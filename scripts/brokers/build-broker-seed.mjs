#!/usr/bin/env node
/**
 * Builds migrations/050_broker_seed.sql from the IRDAI public register of insurance brokers
 * (https://irdai.gov.in/brokers). Plain parsing, no model.
 *
 *   node scripts/brokers/build-broker-seed.mjs                 # fetches the register
 *   node scripts/brokers/build-broker-seed.mjs saved-page.html # reads a saved copy
 *
 * Keeps only what the broker list needs: registration number, name and category.
 * The register also lists principal officers' names, phones and emails; those are never kept.
 * Fails (and writes nothing) if the page looks wrong: too few rows, a repeated or empty
 * registration number, an empty name, or Hindi text left in a name.
 */
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

const URL = "https://irdai.gov.in/brokers";
const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), "../../migrations/050_broker_seed.sql");
// Column order as rendered by IRDAI, December 2026.
const COLUMNS = ["sl", "cor", "name", "address", "phone", "category", "officer", "validFrom", "validTo", "email"];
const MIN_ROWS = 700;

const ENTITIES = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'", "&apos;": "'", "&nbsp;": " " };
const decode = (s) =>
  s.replace(/&(?:amp|lt|gt|quot|#39|apos|nbsp);/g, (m) => ENTITIES[m]).replace(/&#(\d+);/g, (_, d) => String.fromCharCode(+d));
const DEVANAGARI = /[ऀ-ॿ]/;

/** IRDAI writes bilingual cells as "<hindi> / <english>". Keeps the English part. */
function english(raw) {
  const v = decode(raw.replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();
  const i = v.indexOf(" / ");
  if (i >= 0 && DEVANAGARI.test(v.slice(0, i))) return v.slice(i + 3).trim();
  if (!DEVANAGARI.test(v)) return v;
  const last = v.search(/[ऀ-ॿ](?![\s\S]*[ऀ-ॿ])/);
  return v.slice(last + 1).replace(/^[\s,.\-:;]+/, "").trim();
}

const SMALL = new Set(["and", "of", "the", "for", "in"]);
const KEEP_UPPER = new Set(["LLP", "UK", "US", "USA", "AON", "IIFL", "HDFC", "ICICI", "SBI", "LIC", "IDBI", "PNB", "IFFCO", "J", "B", "K", "M", "R", "S", "P", "A"]);

/** "LET'S SECURE INSURANCE BROKERS PRIVATE LIMITED" -> "Let's Secure Insurance Brokers". */
export function displayName(legal) {
  let s = legal.replace(/\s+/g, " ").trim();
  s = s.replace(/[\s,.]*\b(private|pvt\.?)\s*(limited|ltd\.?)[\s.]*$/i, "");
  s = s.replace(/[\s,.]*\b(limited|ltd\.?)[\s.]*$/i, "");
  s = s.replace(/[\s,.]+$/, "");
  const shouting = s === s.toUpperCase();
  if (shouting) {
    s = s
      .split(" ")
      .map((w, i) => {
        const bare = w.replace(/[^A-Za-z]/g, "");
        if (KEEP_UPPER.has(bare) || /\d/.test(w)) return w;
        const lower = w.toLowerCase();
        if (i > 0 && SMALL.has(lower)) return lower;
        return lower.replace(/(^|[(\-/&])([a-z])/g, (_, p, c) => p + c.toUpperCase());
      })
      .join(" ");
  }
  return s || legal;
}

export function parseRegister(html) {
  const table = html.match(/<table[^>]*id=["']brokersList["'][\s\S]*?<\/table>/i);
  if (!table) throw new Error("table #brokersList not found: the IRDAI page has changed");
  const rows = [];
  for (const [, tr] of table[0].matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const cells = [...tr.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((m) => english(m[1]));
    if (!cells.length) continue;
    const rec = {};
    COLUMNS.forEach((c, i) => { rec[c] = cells[i] ?? ""; });
    rows.push({ cor: rec.cor.trim(), legal: rec.name.trim(), category: rec.category.trim() });
  }
  return rows;
}

export function check(rows) {
  const problems = [];
  if (rows.length < MIN_ROWS) problems.push(`only ${rows.length} rows (expected at least ${MIN_ROWS})`);
  const seen = new Set();
  for (const r of rows) {
    if (!r.cor) problems.push(`empty registration number for "${r.legal}"`);
    else if (!/^[0-9A-Za-z/.\- ]{1,20}$/.test(r.cor)) problems.push(`odd registration number "${r.cor}"`);
    else if (seen.has(r.cor)) problems.push(`registration number ${r.cor} appears twice`);
    seen.add(r.cor);
    if (!r.legal) problems.push(`empty name for ${r.cor}`);
    if (DEVANAGARI.test(r.legal) || DEVANAGARI.test(r.category)) problems.push(`Hindi text left in ${r.cor}`);
    if (r.legal.length > 200) problems.push(`name too long for ${r.cor}`);
  }
  return problems;
}

const q = (s) => (s ? `'${String(s).replace(/'/g, "''")}'` : "NULL");

export function toSql(rows, fetchedOn) {
  const values = rows
    .map((r) => `  (${q(displayName(r.legal))}, ${q(r.legal)}, ${q(r.cor)}, ${q(r.category)}, 'irdai')`)
    .join(",\n");
  return `-- 050_broker_seed.sql: the IRDAI register of insurance brokers, ${rows.length} rows, read ${fetchedOn}.
-- Made by scripts/brokers/build-broker-seed.mjs from ${URL}. Do not edit by hand: run the script again.
-- Only registration number, name and category. No officer names, phones or emails.
-- Run after 050_broker_tagging.sql. Safe to run twice: a registration number already present is skipped.

BEGIN;

INSERT INTO brokers (name, legal_name, irdai_reg_no, category, source) VALUES
${values}
ON CONFLICT (irdai_reg_no) DO NOTHING;

COMMIT;

-- Check: SELECT count(*) FROM brokers WHERE source = 'irdai';  -- ${rows.length} on a fresh database
`;
}

async function main() {
  const file = process.argv[2];
  const html = file
    ? await readFile(file, "utf8")
    : await (async () => {
        const res = await fetch(URL, { headers: { "User-Agent": "Mozilla/5.0 (compatible; indsure-broker-list/1.0)" } });
        if (!res.ok) throw new Error(`${URL} returned HTTP ${res.status}`);
        return res.text();
      })();
  const rows = parseRegister(html);
  const problems = check(rows);
  if (problems.length) {
    console.error("Not written. Problems:\n- " + problems.slice(0, 30).join("\n- "));
    process.exit(1);
  }
  rows.sort((a, b) => displayName(a.legal).localeCompare(displayName(b.legal), "en"));
  const today = new Date().toISOString().slice(0, 10);
  await writeFile(OUT, toSql(rows, today), "utf8");
  console.log(`Wrote ${rows.length} brokers to ${path.relative(process.cwd(), OUT)}`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main().catch((e) => { console.error(e.message); process.exit(1); });
}
