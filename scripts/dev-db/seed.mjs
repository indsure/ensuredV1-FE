// Fill the LOCAL dev database with fake data.   npm run db:seed   (db:reset runs it too)
//
// 1. Two logins through the local auth admin API (never raw inserts into auth.users):
//      advisor@example.test  and  admin@example.test   password: see README.md (local only)
// 2. Reference rows (plan catalogue, reserved slugs) from E:/Indsurefi/dev-db-data, made by
//    copy-reference.mjs. Optional: skipped with a note if the folder is missing.
// 3. The portal playground's invented demo book (36 families, 113 policies, leads ...),
//    re-keyed onto the local advisor login. Every name, phone and email there is fake.
// Refuses to run unless the database is on this laptop.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { ROOT, localStack, isLoopback, die } from "./env.mjs";

const require = createRequire(path.join(ROOT, "package.json"));
const pg = require("pg");

const s = localStack();
if (!isLoopback(s.DB_URL) || !isLoopback(s.API_URL)) die("seed only runs against the local database");

export const DEV_PASSWORD = "indsure-dev-local-1"; // local test value, documented in README.md
const USERS = {
  advisor: { email: "advisor@example.test", name: "Rajesh Kumar (dev)" },
  admin: { email: "admin@example.test", name: "Dev Admin" },
};
const REF_DIR = process.env.DEVDB_DATA_DIR || "E:/Indsurefi/dev-db-data";

const db = new pg.Client({ connectionString: s.DB_URL, ssl: false });
await db.connect();

const { rows: [{ n }] } = await db.query("select count(*)::int as n from public.agents");
if (n > 0 && !process.argv.includes("--force")) die("the local database already has advisors. Run: npm run db:reset (wipes and reseeds)");

// ---- 1. logins ---------------------------------------------------------------------
async function authUser(email, name) {
  const h = { apikey: s.SERVICE_ROLE_KEY, Authorization: `Bearer ${s.SERVICE_ROLE_KEY}`, "Content-Type": "application/json" };
  const r = await fetch(`${s.API_URL}/auth/v1/admin/users`, {
    method: "POST", headers: h,
    body: JSON.stringify({ email, password: DEV_PASSWORD, email_confirm: true, user_metadata: { full_name: name } }),
  });
  if (r.ok) return (await r.json()).id;
  const { rows } = await db.query("select id from auth.users where email = $1", [email]);
  if (rows[0]) return rows[0].id;
  die(`could not create ${email}: ${r.status} ${await r.text()}`);
}
const advisorId = await authUser(USERS.advisor.email, USERS.advisor.name);
const adminId = await authUser(USERS.admin.email, USERS.admin.name);

// ---- 2. reference rows ---------------------------------------------------------------
for (const t of ["policy_catalog", "reserved_slugs"]) {
  const f = path.join(REF_DIR, `${t}.csv`);
  if (!existsSync(f)) { console.log(`[seed] ${t}: no ${f}, skipped (run copy-reference.mjs to add it)`); continue; }
  await db.query(`truncate public.${t} cascade`);
  // Generated columns (e.g. policy_catalog.plan_key) cannot be COPYed into, so load a
  // plain scratch copy of the table first, then insert the writable columns.
  const { rows: writable } = await db.query(
    `select column_name from information_schema.columns where table_schema = 'public' and table_name = $1 and is_generated = 'NEVER' order by ordinal_position`, [t]);
  const list = writable.map((r) => `"${r.column_name}"`).join(",");
  execFileSync("docker", ["cp", f, `supabase_db_indsure-dev:/tmp/${t}.csv`], { stdio: "ignore" });
  execFileSync("docker", ["exec", "-i", "supabase_db_indsure-dev", "psql", "-U", "postgres", "-X", "-q", "-v", "ON_ERROR_STOP=1",
    "-c", `create temp table _ld (like public.${t})`,
    "-c", `\\copy _ld from '/tmp/${t}.csv' with (format csv, header)`,
    "-c", `insert into public.${t} (${list}) select ${list} from _ld`], { stdio: ["ignore", "ignore", "inherit"] });
  const { rows: [{ c }] } = await db.query(`select count(*)::int as c from public.${t}`);
  console.log(`[seed] ${t}: ${c} rows`);
}

// ---- 3. fake demo book ---------------------------------------------------------------
const out = execFileSync(process.platform === "win32" ? "npx.cmd" : "npx",
  ["tsx", "--tsconfig", "frontend/tsconfig.json", "scripts/dev-db/playground-store.ts"],
  { cwd: ROOT, encoding: "utf8", shell: process.platform === "win32", maxBuffer: 128 * 1024 * 1024 });
const { demoAgentId, store } = JSON.parse(out);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const toUuid = (key) => {
  const h = createHash("sha256").update("indsure-dev:" + key).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
};
const ids = new Map();
for (const rows of Object.values(store)) for (const r of rows || []) if (r && typeof r.id === "string" && !UUID.test(r.id)) ids.set(r.id, toUuid(r.id));
ids.set(demoAgentId, advisorId); // last, so the demo agent row's own id cannot overwrite it
const remap = (v) => (typeof v === "string" && ids.has(v) ? ids.get(v) : v);

const cols = new Map();
for (const r of (await db.query(`select table_name, column_name, udt_name from information_schema.columns where table_schema = 'public'`)).rows) {
  if (!cols.has(r.table_name)) cols.set(r.table_name, new Map());
  cols.get(r.table_name).set(r.column_name, r.udt_name);
}

async function insert(table, rows, { upsert = false } = {}) {
  const tc = cols.get(table);
  if (!tc || !rows?.length) return;
  let ok = 0, firstErr = null, deferred = [];
  for (const raw of rows) {
    const row = {};
    for (const [k, v] of Object.entries(raw)) {
      if (!tc.has(k) || v === undefined) continue;
      let val = remap(v);
      // Demo placeholders like "demo-share-1" in a uuid column become a stable fake uuid.
      if (tc.get(k) === "uuid" && typeof val === "string" && !UUID.test(val)) val = toUuid(val);
      if ((tc.get(k) === "jsonb" || tc.get(k) === "json") && val !== null) val = JSON.stringify(val);
      row[k] = val;
    }
    if (table === "clients" && row.renewed_from) { deferred.push([row.id, row.renewed_from]); row.renewed_from = null; }
    const keys = Object.keys(row);
    const sql = `insert into public.${table} (${keys.map((k) => `"${k}"`).join(",")}) values (${keys.map((_, i) => `$${i + 1}`).join(",")})` +
      (upsert ? ` on conflict (id) do update set ${keys.filter((k) => k !== "id").map((k) => `"${k}" = excluded."${k}"`).join(",")}` : " on conflict do nothing");
    try { await db.query(sql, keys.map((k) => row[k])); ok++; }
    catch (e) { firstErr ??= e.message; }
  }
  for (const [id, from] of deferred) await db.query("update public.clients set renewed_from = $2 where id = $1", [id, from]).catch(() => {});
  console.log(`[seed] ${table}: ${ok}/${rows.length}${firstErr ? `  (first error: ${firstErr})` : ""}`);
}

const agent = { ...store.agents[0], id: advisorId, email: USERS.advisor.email, full_name: USERS.advisor.name, name: USERS.advisor.name, status: "active", consent_given_at: new Date().toISOString() };
await insert("agents", [agent], { upsert: true });
await insert("agents", [{ id: adminId, email: USERS.admin.email, full_name: USERS.admin.name, name: USERS.admin.name, role: "admin", status: "active", is_admin: true, plan: "agent", consent_given_at: new Date().toISOString() }], { upsert: true });

// calculator_reports: demo rows lack result_data (the real backend computes it). Make
// reports locally with the calculator instead of faking that shape.
const SKIP = new Set(["agents", "calculator_reports"]);
const ORDER = ["agent_credits", "agent_ocr_credits", "customers", "clients", "agent_leads", "lead_policies", "agent_pages", "agent_page_views"];
for (const t of [...ORDER, ...Object.keys(store).filter((t) => !SKIP.has(t) && !ORDER.includes(t))]) await insert(t, store[t]);

await db.query(
  `insert into public.invite_codes (code, is_active, expires_at, created_by_admin_id, max_uses, current_uses)
   values ('DEVINVITE', true, now() + interval '1 year', $1, 100, 0) on conflict do nothing`, [adminId]);
console.log("[seed] invite_codes: DEVINVITE");

await db.end();
console.log(`\n[seed] done. Log in at http://127.0.0.1:5412 as ${USERS.advisor.email} (password in scripts/dev-db/README.md)`);
