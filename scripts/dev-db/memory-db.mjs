// The whole database structure (supabase/migrations) on a Postgres that lives in memory: no Docker,
// no network, gone when the script ends. For checking SQL and the server's store functions when the
// local stack (npm run db:start) is not running.
//
// Needs the PGlite package, which this repo does not depend on. Tell it where one is installed:
//   PGLITE_FROM=E:/Indsurefi/_pgtest/package.json
import { createRequire } from "node:module";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

/** What Supabase has before our first migration, as far as our migrations need it. */
const SUPABASE = `
CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; CREATE ROLE supabase_admin;
CREATE ROLE supabase_auth_admin; CREATE ROLE authenticator;
CREATE SCHEMA auth; CREATE SCHEMA extensions; CREATE SCHEMA storage; CREATE SCHEMA graphql_public; CREATE SCHEMA realtime; CREATE SCHEMA vault;
CREATE TABLE auth.users (id uuid PRIMARY KEY, email text, phone text, raw_user_meta_data jsonb, raw_app_meta_data jsonb,
  created_at timestamptz DEFAULT now(), email_confirmed_at timestamptz, last_sign_in_at timestamptz);
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS 'select null::uuid';
CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS 'select null::text';
CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS 'select null::jsonb';
CREATE FUNCTION auth.email() RETURNS text LANGUAGE sql STABLE AS 'select null::text';
CREATE TABLE storage.buckets (id text PRIMARY KEY, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
CREATE TABLE storage.objects (id uuid, bucket_id text, name text, owner uuid);
CREATE FUNCTION storage.foldername(name text) RETURNS text[] LANGUAGE sql AS 'select string_to_array(name, ''/'')';
CREATE FUNCTION extensions.uuid_generate_v4() RETURNS uuid LANGUAGE sql AS 'select gen_random_uuid()';
CREATE FUNCTION extensions.gen_random_bytes(int) RETURNS bytea LANGUAGE sql AS 'select decode(substr(repeat(md5(random()::text), 40), 1, $1 * 2), ''hex'')';
CREATE PUBLICATION supabase_realtime;`;

/** Statements the in-memory Postgres (one version older, no extensions) does not know. */
const plain = (sql) => sql
  .replace(/^CREATE EXTENSION.*$/gim, "").replace(/^COMMENT ON EXTENSION.*$/gim, "").replace(/^\\(un)?restrict.*$/gim, "")
  .replace(/^CREATE SCHEMA IF NOT EXISTS.*$/gim, "").replace(/,MAINTAIN\b/g, "").replace(/^SET transaction_timeout.*$/gim, "");

/** Every migration in supabase/migrations, or only those before `before` (a file name). */
export async function openMemoryDb({ before } = {}) {
  const from = process.env.PGLITE_FROM;
  if (!from) throw new Error("Set PGLITE_FROM to a package.json next to an installed @electric-sql/pglite.");
  const { PGlite } = await import("file:///" + createRequire(from).resolve("@electric-sql/pglite").replace(/\\/g, "/").replace(/\.cjs$/, ".js"));
  const db = new PGlite();
  await db.exec(SUPABASE);
  const dir = path.join(ROOT, "supabase/migrations");
  for (const f of readdirSync(dir).sort()) {
    if (before && f >= before) break;
    try { await db.exec(plain(readFileSync(path.join(dir, f), "utf8"))); } catch (e) { throw new Error(`${f}: ${e.message}`); }
    await db.exec("RESET ALL; SET search_path = public, extensions;");
  }
  return db;
}

/** The same shape the server's pg pool gives: { rows, rowCount }. */
export const asPg = (db) => ({
  async query(sql, params = []) {
    const r = await db.query(sql, params);
    return { rows: r.rows, rowCount: r.rows.length || r.affectedRows || 0 };
  },
});

/** The server's runTx (services/bookRoutes.ts): a refusal undoes everything. */
export const asRunTx = (db) => async (fn) => {
  await db.query("BEGIN");
  try {
    const out = await fn(asPg(db));
    await db.query((out?.status ?? 200) >= 400 ? "ROLLBACK" : "COMMIT");
    return out;
  } catch (e) {
    await db.query("ROLLBACK").catch(() => {});
    throw e;
  }
};
