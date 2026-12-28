// The real commercial backend on PGlite for browser tests, port 5540. /test/* helpers exist only here.
import fs from "node:fs"; import { createRequire } from "node:module";
// Installed for the backend, not here.
const need = createRequire(new URL("../../../backend/package.json", import.meta.url)); const { PGlite } = need("@electric-sql/pglite"), express = need("express");
process.env.CORP_LOGIN_EMAIL = "legacy@example.test"; process.env.CORP_SESSION_SECRET = "test-secret"; process.env.CORP_PORTAL_URL = "http://localhost:5512/corporate?api=http://127.0.0.1:5540";
process.env.CORP_ADMIN_TOKEN = "t".repeat(40); process.env.DATABASE_URL = "postgres://127.0.0.1:1/none";
const { registerCorporateRoutes } = await import("../../../backend/server/corporateRoutes"); const auth = await import("../../../backend/server/services/corpAuth");
process.env.CORP_LOGIN_HASH = auth.hashSecret("legacy-password");
const pg = new PGlite(); for (const f of ["036_corporate_portal", "037_corporate_logins_feedback", "038_corporate_doc_text", "041_corporate_orgs", "042_corporate_roles_teams"]) await pg.exec(fs.readFileSync(new URL(`../../../migrations/${f}.sql`, import.meta.url), "utf8"));
let gate: Promise<void> = Promise.resolve(); const take = async () => { let free!: () => void; const prev = gate; gate = new Promise<void>((r) => (free = r)); await prev; return free; };
const raw = async (s: string, p: any[] = []) => { const r = await pg.query(s, p); return { rows: r.rows, rowCount: r.rows.length || r.affectedRows || 0 }; };
const pool = { query: async (s: string, p?: any[]) => { const f = await take(); try { return await raw(s, p); } finally { f(); } }, connect: async () => { const f = await take(); return { query: raw, release: f }; } };
let mailOn = true; const mails: any[] = []; const bucket = new Map<string, Buffer>();
const app = express(); app.set("trust proxy", 1);
app.use((req, res, next) => { res.set({ "access-control-allow-origin": "*", "access-control-allow-headers": "content-type, authorization", "access-control-allow-methods": "GET, PUT, POST, PATCH" }); if (req.method === "OPTIONS") return res.sendStatus(204); next(); });
app.post("/test/org", express.json(), async (req, res) => res.json(await auth.createOrg(pool, req.body.name, req.body.email)));
app.get("/test/mails", (_q, res) => res.json(mails)); app.post("/test/mail/:on", (q, res) => { mailOn = q.params.on === "on"; res.json({}); });
app.get("/test/books", async (_q, res) => res.json((await pool.query("SELECT id, data FROM corp_book ORDER BY id")).rows));
registerCorporateRoutes(app, { pool, sendMail: async (m: any) => { mails.push(m); return mailOn; }, storage: () => ({ getBucket: async () => ({ data: {} }), from: () => ({ upload: async (p: string, b: Buffer) => { bucket.set(p, b); return {}; }, download: async (p: string) => (bucket.has(p) ? { data: { arrayBuffer: async () => bucket.get(p)! } } : { error: new Error("none") }) }) }) });
app.listen(5540, () => console.log("ready"));
