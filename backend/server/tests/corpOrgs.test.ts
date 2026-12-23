// @ts-nocheck: a plain script, run as one test.
// The real routes on a real Postgres engine (PGlite): migrations 036 to 041 in order, sign-ins, invites, and
// one organisation trying everything to reach another's records. Made-up names only.
import { PGlite } from "@electric-sql/pglite";
import express from "express";
import fs from "node:fs";
import crypto from "node:crypto";
import { test } from "node:test";
import assert from "node:assert/strict";

test("commercial logins and organisations on the real routes", async () => {
process.env.CORP_LOGIN_EMAIL = "legacy@example.test";
process.env.CORP_SESSION_SECRET = "test-secret-test-secret";
process.env.CORP_FEEDBACK_TO = "reports@example.test";
process.env.DATABASE_URL = "postgres://127.0.0.1:1/none";
const { registerCorporateRoutes, sendDueReminders } = await import("../corporateRoutes");
const auth = await import("../services/corpAuth");
process.env.CORP_LOGIN_HASH = auth.hashSecret("legacy-password");
const failed: string[] = []; const check = (n: string, ok: any, x: any = "") => { if (!ok) failed.push(`${n}${x !== "" ? " :: " + JSON.stringify(x).slice(0, 300) : ""}`); };
const MIG = new URL("../../../migrations/", import.meta.url).pathname.replace(/^\/([A-Z]:)/, "$1");
const pg = new PGlite();
// PGlite is one connection, so a transaction holds it until released.
let gate: Promise<void> = Promise.resolve();
const raw = async (sql: string, params: any[] = []) => { const r = await pg.query<any>(sql, params); return { rows: r.rows, rowCount: r.rows.length || r.affectedRows || 0 }; };
const take = async () => { let free!: () => void; const prev = gate; gate = new Promise<void>((r) => (free = r)); await prev; return free; };
const pool = { query: async (s: string, p?: any[]) => { const f = await take(); try { return await raw(s, p); } finally { f(); } }, connect: async () => { const f = await take(); return { query: raw, release: f }; } };
const mails: any[] = []; const sendMail = async (m: any) => { mails.push(m); return true; };
const bucket = new Map<string, Buffer>();
const storage = () => ({ getBucket: async () => ({ data: {} }), from: () => ({ upload: async (p: string, b: Buffer) => { bucket.set(p, b); return {}; }, download: async (p: string) => bucket.has(p) ? { data: { arrayBuffer: async () => bucket.get(p)! } } : { error: new Error("none") } }) });
for (const f of ["036_corporate_portal", "037_corporate_logins_feedback", "038_corporate_doc_text"]) await pg.exec(fs.readFileSync(`${MIG}${f}.sql`, "utf8"));
let KEY = "";
let ip = 1; // a fresh address per call unless a test says otherwise
const mk = (): Promise<[any, (m: string, path: string, body?: any, token?: string, from?: string) => Promise<any>]> => new Promise((ok) => {
  const app = express(); app.set("trust proxy", true);
  registerCorporateRoutes(app, { pool, sendMail, storage });
  const srv = app.listen(0, () => { const port = (srv.address() as any).port; ok([srv, async (m, path, body, token, from) => {
    const buf = Buffer.isBuffer(body);
    const r = await fetch(`http://127.0.0.1:${port}/api/corp${path}`, { method: m, headers: { "x-corp-admin": KEY, "x-forwarded-for": from || `10.${(ip >> 16) & 255}.${(ip >> 8) & 255}.${ip++ & 255}`, ...(body ? { "content-type": buf ? "application/octet-stream" : "application/json" } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? (buf ? body : JSON.stringify(body)) : undefined });
    const t = await r.text(); let j: any = null; try { j = JSON.parse(t); } catch { j = t; } return { s: r.status, b: j };
  }]); });
});
const BOOK = (name: string) => ({ version: 2, customers: [{ id: "C1", name, cse: "X" }], policies: [], terms: [], documents: [], insurers: [], team: [], audit: [] });

// ---- before 041: the new backend must still serve today's logins and records
let [srv, api] = await mk();
let r = await api("POST", "/login", { email: "legacy@example.test", password: "legacy-password" }); const L = r.b.token;
check("before 041: email login works", r.s === 200 && r.b.user.role === "admin", r);
check("before 041: save, read, versions", (await api("PUT", "/book", { baseVersion: 0, db: BOOK("Old client") }, L)).s === 200 && (await api("GET", "/book", undefined, L)).b.db.customers[0].name === "Old client" && (await api("GET", "/versions", undefined, L)).b.length === 1 && (await api("GET", "/versions/1", undefined, L)).s === 200);
check("before 041: org sign-in refused, not an error", (await api("POST", "/login", { org: "IC10001", password: "x" })).s === 401);
check("before 041: team says not set up", (await api("GET", "/team", undefined, L)).s === 503);
await api("POST", "/users", { email: "staff@example.test", name: "Staff One", role: "admin", password: "staff-password" }, L);

// ---- 041
await pg.exec(fs.readFileSync(`${MIG}041_corporate_orgs.sql`, "utf8")); await pg.exec(fs.readFileSync(`${MIG}041_corporate_orgs.sql`, "utf8"));
check("041 runs, and runs again safely", true);
// the OLD backend's own statements still work after 041 (deploy order: SQL first)
await raw("INSERT INTO corp_book_versions (version, data, saved_at, note) VALUES (2, '{}'::jsonb, now(), 'old backend')"); await raw("DELETE FROM corp_book_versions WHERE version = 2");
await raw("INSERT INTO corp_doc_text (id, lines) VALUES ('DOC1', '[\"org one text\"]'::jsonb) ON CONFLICT (id) DO UPDATE SET lines = EXCLUDED.lines");
check("the backend running today keeps working after 041", true);
srv.close(); [srv, api] = await mk();
check("after 041: email login and records unchanged", (await api("GET", "/book", undefined, L)).b.db.customers[0].name === "Old client" && (await api("GET", "/versions", undefined, L)).b.length === 1);
const SL = (await api("POST", "/login", { email: "staff@example.test", password: "staff-password" })).b.token;
check("after 041: staff email login works", (await api("GET", "/book", undefined, SL)).s === 200);

// ---- organisations and owners
const A = await auth.createOrg(pool, "Alpha Broking", "Owner.A@example.test"), B = await auth.createOrg(pool, "Beta Broking", "owner.b@example.test");
check("orgs get their own OrgID and a link after the #", /^IC\d{5}$/.test(A.code) && A.code !== B.code && A.link.includes("#join="));
const stored = await raw("SELECT token_hash FROM corp_invites"); check("the link's token is never stored", stored.rows.every((x: any) => !A.link.includes(x.token_hash)));
check("an owner cannot sign in before setting a password", (await api("POST", "/login", { org: A.code, password: "" })).s === 401);
r = await api("POST", "/join/look", { token: A.token }); check("the link shows which org", r.s === 200 && r.b.orgName === "Alpha Broking" && r.b.kind === "owner" && !("id" in r.b), r.b);
check("a short password is refused and the link survives", (await api("POST", "/join", { token: A.token, name: "Anil", password: "short" })).s === 400);
r = await api("POST", "/join", { token: A.token, name: "Anil Owner", password: "alpha-password-1" }); const OA = r.b.token; check("owner A set up and signed in", r.s === 200 && r.b.user.kind === "owner" && r.b.user.code === A.code, r);
check("the link works once", (await api("POST", "/join", { token: A.token, name: "X", password: "another-password" })).s === 410);
const OB = (await api("POST", "/join", { token: B.token, name: "Bina Owner", password: "beta-password-1" })).b.token;
check("owner signs in with OrgID and password only", (await api("POST", "/login", { org: ` ${A.code.toLowerCase()} `, password: "alpha-password-1" })).s === 200);
check("owner A's password does not open org B", (await api("POST", "/login", { org: B.code, password: "alpha-password-1" })).s === 401);

// ---- employees
r = await api("POST", "/team/invite", { email: "Sita@example.test", role: "ops" }, OA); const tok = r.b.link.split("#join=")[1];
check("owner invites by email", r.s === 200 && r.b.emailed && mails.at(-1).to === "sita@example.test" && mails.at(-1).text.includes(tok), r);
check("an email Admin of organisation 1 may invite, but not an Admin", (await api("POST", "/team/invite", { email: "x@example.test", role: "ops" }, SL)).s === 200 && (await api("POST", "/team/invite", { email: "y@example.test", role: "admin" }, SL)).s === 403);
const P = { token: tok, name: "Sita Rao", designation: "Executive", departments: ["Health", "Motor"], pin: "482915" };
check("profile needs name, designation, a real department and a decent PIN", (await api("POST", "/join", { ...P, name: " " })).s === 400 && (await api("POST", "/join", { ...P, designation: "" })).s === 400 && (await api("POST", "/join", { ...P, departments: [] })).s === 400 && (await api("POST", "/join", { ...P, departments: ["Space"] })).s === 400 && (await api("POST", "/join", { ...P, pin: "123456" })).s === 400 && (await api("POST", "/join", { ...P, pin: "111111" })).s === 400 && (await api("POST", "/join", { ...P, pin: "48291" })).s === 400);
r = await api("POST", "/join", { ...P, role: "admin", org: 1 }); const SA = r.b.token, SITA = r.b.userCode;
check("employee joins with the invited role, whatever they send", r.s === 200 && /^SITA\d{5}$/.test(SITA) && r.b.user.role === "ops" && r.b.user.departments.length === 2, r);
check("UserID and OrgID are emailed, the PIN is not", mails.at(-1).text.includes(SITA) && mails.at(-1).text.includes(A.code) && !mails.at(-1).text.includes("482915"));
const pinRow = (await raw("SELECT pin_hash FROM corp_members")).rows[0].pin_hash; check("the PIN is stored only as a peppered hash", !pinRow.includes("482915") && !auth.secretMatches("482915", pinRow));
check("employee signs in with UserID, OrgID and PIN", (await api("POST", "/login", { org: A.code, user: SITA, pin: "482915" })).s === 200);
check("all three must be right, with one answer", (await Promise.all([{ org: B.code, user: SITA, pin: "482915" }, { org: A.code, user: "NOBO12345", pin: "482915" }, { org: A.code, user: SITA, pin: "482916" }].map((x) => api("POST", "/login", x)))).every((x) => x.s === 401 && x.b.error === "wrong details"));
check("an employee cannot sign in as the owner with a PIN", (await api("POST", "/login", { org: A.code, password: "482915" })).s === 401);
check("the same email can work in two orgs, with different UserIDs", await (async () => { const i = await api("POST", "/team/invite", { email: "sita@example.test", role: "accounts" }, OB); const j = await api("POST", "/join", { ...P, token: i.b.link.split("#join=")[1], pin: "739150" }); return j.s === 200 && j.b.userCode !== SITA; })());
check("inviting someone already in the org is refused", (await api("POST", "/team/invite", { email: "sita@example.test", role: "ops" }, OA)).s === 409);

// ---- one organisation trying to reach another's records
await api("PUT", "/book", { baseVersion: 0, db: BOOK("Alpha client"), org: undefined }, OA); await api("PUT", "/book", { baseVersion: 0, db: BOOK("Beta client") }, OB);
check("each org sees only its own book", (await api("GET", "/book", undefined, SA)).b.db.customers[0].name === "Alpha client" && (await api("GET", "/book", undefined, OB)).b.db.customers[0].name === "Beta client" && (await api("GET", "/book", undefined, L)).b.db.customers[0].name === "Old client");
check("versions are separate, and the same number means a different book", (await api("GET", "/versions/1", undefined, OB)).b.db.customers[0].name === "Beta client" && (await api("GET", "/versions/1", undefined, L)).b.db.customers[0].name === "Old client");
await api("POST", "/doctext", { items: [{ id: "DOC1", lines: ["alpha text"] }] }, OA);
check("document text with the same id stays apart", (await api("GET", "/doctext?ids=DOC1", undefined, OA)).b.DOC1[0] === "alpha text" && !(await api("GET", "/doctext?ids=DOC1", undefined, OB)).b.DOC1 && (await api("GET", "/doctext?ids=DOC1", undefined, L)).b.DOC1[0] === "org one text");
const spell = encodeURIComponent(`o2~DOC1,o3~DOC1`);
check("the prefix cannot be spelled from outside", Object.keys((await api("GET", `/doctext?ids=${spell}`, undefined, L)).b).length === 0 && (await api("POST", "/doctext", { items: [{ id: "o2~DOC1", lines: ["hacked"] }] }, L)).s === 400);
const pdf = Buffer.from("%PDF-1.4 same file"); const fa = (await api("POST", "/files?name=alpha-secret.pdf", pdf, OA)).b.id; const keyOf = async (o: any) => (await api("POST", "/login", o)).b.fileKey;
const KA = await keyOf({ org: A.code, password: "alpha-password-1" }), KB = await keyOf({ org: B.code, password: "beta-password-1" }), KL = await keyOf({ email: "legacy@example.test", password: "legacy-password" });
check("another org cannot open a file even knowing its id", (await api("GET", `/files/${fa}?t=${encodeURIComponent(KA)}`)).s === 200 && (await api("GET", `/files/${fa}?t=${encodeURIComponent(KB)}`)).s === 404 && (await api("GET", `/files/${fa}?t=${encodeURIComponent(KL)}`)).s === 404);
const fb = (await api("POST", "/files?name=beta.pdf", pdf, OB)).b.id; check("the same file in two orgs is two copies with their own names", fa === fb && bucket.size === 2 && (await raw("SELECT name FROM corp_files ORDER BY name")).rows.map((x: any) => x.name).join() === "alpha-secret.pdf,beta.pdf");
check("a session token is not a file key, nor the reverse", (await api("GET", `/files/${fa}?t=${encodeURIComponent(OA)}`)).s === 401 && (await api("GET", "/book", undefined, KA)).s === 401);
check("a window still holding another org's records cannot save them", (await api("PUT", "/book", { baseVersion: 1, db: BOOK("Alpha client"), org: 2 }, OB)).s === 403);
const [hdr] = OB.split("."); const forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(hdr, "base64url").toString()), org: 2, user: { kind: "owner", org: 2, uid: "owner:2", pv: "x" } })).toString("base64url");
check("a forged session is refused", (await api("GET", "/book", undefined, `${forged}.${OB.split(".")[1]}`)).s === 401);
const realToken = (user: any) => { const body = Buffer.from(JSON.stringify({ scope: "session", exp: Date.now() + 1e6, user, org: user.org })).toString("base64url"); return `${body}.${crypto.createHmac("sha256", process.env.CORP_SESSION_SECRET!).update(body).digest("base64url")}`; };
check("an employee id from one org with another org's number is refused", (await api("GET", "/book", undefined, realToken({ kind: "member", org: 3, uid: "1", pv: "x" }))).s === 401);
check("the owner sees only their own people", (await api("GET", "/team", undefined, OA)).b.members.length === 1 && (await api("GET", "/team", undefined, OB)).b.members.length === 1 && (await api("GET", "/team", undefined, SA)).s === 403);
const sitaId = (await api("GET", "/team", undefined, OA)).b.members[0].id;
check("another owner cannot change, reset or cancel across orgs", (await api("PATCH", `/team/${sitaId}`, { active: false }, OB)).s === 404 && (await api("POST", `/team/${sitaId}/new-pin`, {}, OB)).s === 404 && await (async () => { const i = await api("POST", "/team/invite", { email: "late@example.test", role: "ops" }, OA); return (await api("POST", `/team/invite/${i.b.id}/cancel`, {}, OB)).s === 404; })());
check("the email logins are not visible outside organisation 1, even to an owner", (await api("GET", "/users", undefined, OA)).s === 403 && (await api("POST", "/users", { email: "n@example.test", name: "N", role: "admin", password: "12345678" }, OA)).s === 403);
await api("POST", "/feedback", { kind: "problem", message: "alpha problem" }, SA); check("a report is marked with its org", (await raw("SELECT org_id FROM corp_feedback ORDER BY id DESC LIMIT 1")).rows[0].org_id === 2);
const due = new Date(Date.now() + 20 * 864e5).toISOString().slice(0, 10); const rb = (n: string, to: string) => ({ ...BOOK(n), team: [{ code: "X", email: to }], policies: [{ id: "P1", customerId: "C1", type: "Fire" }], terms: [{ id: "T1", policyId: "P1", status: "confirmed", outcome: "Open", values: { riskEnd: due, policyNo: "1" } }] });
await api("PUT", "/book", { baseVersion: 1, db: rb("Alpha client", "csca@example.test") }, OA); await api("PUT", "/book", { baseVersion: 1, db: rb("Beta client", "cscb@example.test") }, OB);
mails.length = 0; await sendDueReminders({ pool, sendMail }, true); await sendDueReminders({ pool, sendMail }, true);
check("reminders go out for every org, once each, though the record ids match", mails.length === 2 && new Set(mails.map((m) => m.to)).size === 2, mails.map((m) => m.to));
check("each org sees only its own reminders", (await api("GET", "/reminders", undefined, OA)).b.length === 1 && (await api("GET", "/reminders", undefined, OA)).b[0].key.startsWith("T1:") && (await api("GET", "/reminders", undefined, L)).b.length === 0);

// ---- locks, switching off, new PINs
for (let i = 0; i < 5; i++) await api("POST", "/login", { org: A.code, user: SITA, pin: "000001" });
check("five wrong PINs lock the account, even for the right PIN, from any address", (await api("POST", "/login", { org: A.code, user: SITA, pin: "482915" })).s === 401);
check("a lock does not end someone already signed in", (await api("GET", "/book", undefined, SA)).s === 200);
await raw("UPDATE corp_members SET locked_until = now() - interval '1 minute' WHERE user_code = $1", [SITA]);
check("the lock ends after its time", (await api("POST", "/login", { org: A.code, user: SITA, pin: "482915" })).s === 200);
const burst = await Promise.all(Array.from({ length: 30 }, (_, i) => api("POST", "/login", { org: A.code, user: SITA, pin: String(500000 + i) }))); const tried = (await raw("SELECT count(*)::int AS n FROM corp_auth_events WHERE event = 'Sign-in failed' AND org_id = 2")).rows[0].n;
check("thirty tries at once: only five are ever compared", burst.every((x) => x.s === 401) && tried <= 5 + 5 + 1, tried);
check("one address guessing many accounts is stopped", (await (async () => { let last: any; for (let i = 0; i < 25; i++) last = await api("POST", "/login", { org: A.code, user: `NOBO${10000 + i}`, pin: "135790" }, undefined, "203.0.113.9"); return last.s; })()) === 429);
r = await api("POST", `/team/${sitaId}/new-pin`, {}, OA); const pinTok = r.b.link.split("#join=")[1];
check("owner sends a new-PIN link; it keeps the UserID and clears the lock", (await api("POST", "/join", { token: pinTok, pin: "620417" })).b.userCode === SITA && (await api("POST", "/login", { org: A.code, user: SITA, pin: "620417" })).s === 200);
check("a new PIN ends the old sign-ins at once", (await api("GET", "/book", undefined, SA)).s === 401 && (await api("POST", "/login", { org: A.code, user: SITA, pin: "482915" })).s === 401);
const S2 = (await api("POST", "/login", { org: A.code, user: SITA, pin: "620417" })).b.token;
r = await api("POST", "/me/secret", { current: "620417", next: "915274" }, S2); check("employee changes their own PIN and stays signed in", r.s === 200 && (await api("GET", "/book", undefined, r.b.token)).s === 200 && (await api("GET", "/book", undefined, S2)).s === 401, r);
const S3 = r.b.token; check("the wrong current PIN is refused", (await api("POST", "/me/secret", { current: "111112", next: "620417" }, S3)).s === 403);
check("a changed role applies at once, and read-only cannot save", (await api("PATCH", `/team/${sitaId}`, { role: "readonly" }, OA)).s === 200 && (await api("PUT", "/book", { baseVersion: 2, db: BOOK("x") }, S3)).s === 403);
check("a person cannot change themselves", (await api("PATCH", `/team/${sitaId}`, { role: "admin" }, S3)).s === 403);
const S3K = (await api("POST", "/login", { org: A.code, user: SITA, pin: "915274" })).b.fileKey; const canOpen = (await api("GET", `/files/${fa}?t=${encodeURIComponent(S3K)}`)).s === 200;
check("switched off means signed out now and no way back in", (await api("PATCH", `/team/${sitaId}`, { active: false }, OA)).s === 200 && (await api("GET", "/book", undefined, S3)).s === 401 && (await api("POST", "/login", { org: A.code, user: SITA, pin: "915274" })).s === 401);
check("and their PDF links stop too", canOpen && (await api("GET", `/files/${fa}?t=${encodeURIComponent(S3K)}`)).s === 401);
r = await api("POST", "/me/secret", { current: "alpha-password-1", next: "alpha-password-2" }, OA); check("owner changes the password; the old one and old sign-ins stop", r.s === 200 && (await api("POST", "/login", { org: A.code, password: "alpha-password-1" })).s === 401 && (await api("GET", "/book", undefined, OA)).s === 401 && (await api("GET", "/team", undefined, r.b.token)).s === 200);
const OA2 = r.b.token;
r = await api("POST", "/team/invite", { email: "gita@example.test", role: "ops" }, OA2); const g1 = r.b.link.split("#join=")[1]; r = await api("POST", "/team/invite", { email: "gita@example.test", role: "accounts" }, OA2); const g2 = r.b.link.split("#join=")[1];
check("inviting again replaces the first link", (await api("POST", "/join/look", { token: g1 })).s === 410 && (await api("POST", "/join/look", { token: g2 })).b.role === "accounts");
check("a cancelled link stops", (await api("POST", `/team/invite/${r.b.id}/cancel`, {}, OA2)).s === 200 && (await api("POST", "/join/look", { token: g2 })).s === 410);
r = await api("POST", "/team/invite", { email: "gita@example.test", role: "ops" }, OA2); await raw("UPDATE corp_invites SET expires_at = now() - interval '1 second' WHERE id = $1", [r.b.id]);
check("an expired link stops", (await api("POST", "/join", { ...P, token: r.b.link.split("#join=")[1] })).s === 410);
r = await api("POST", "/team/invite", { email: "meera@example.test", role: "ops" }, OA2); const race = await Promise.all([1, 2, 3].map(() => api("POST", "/join", { ...P, token: r.b.link.split("#join=")[1], name: "Meera" })));
check("the same link used three times at once makes one person", race.filter((x) => x.s === 200).length === 1 && (await raw("SELECT count(*)::int AS n FROM corp_members WHERE email = 'meera@example.test'")).rows[0].n === 1, race.map((x) => x.s));
check("email logins still work, and organisation 1's owner can manage its own team", (await api("POST", "/login", { email: "legacy@example.test", password: "legacy-password" })).s === 200 && (await api("GET", "/team", undefined, L)).b.org.code === "IC10001" && (await api("POST", "/team/invite", { email: "new@example.test", role: "ops" }, L)).s === 200);
check("a history of sign-ins and changes is kept per org", (await raw("SELECT count(*)::int AS n FROM corp_auth_events WHERE org_id = 2")).rows[0].n > 10);
// ---- before 042: everything above ran on the new server without it
check("before 042: built-in roles and no teams; role and team routes say not set up", (await api("GET", "/me", undefined, OA2)).b.roles.length === 4 && (await api("POST", "/roles", {}, OA2)).s === 503 && (await api("POST", "/teams", {}, OA2)).s === 503 && (await api("GET", "/team", undefined, OA2)).b.access === false);
await pg.exec(fs.readFileSync(`${MIG}042_corporate_roles_teams.sql`, "utf8")); await pg.exec(fs.readFileSync(`${MIG}042_corporate_roles_teams.sql`, "utf8")); check("042 runs, and runs again safely", true);
const mkUser = async (email: string, role: string, pin: string, name: string, extra: any = {}) => { const i = await api("POST", "/team/invite", { email, role, ...extra }, OA2); if (i.s !== 200) return i; const j = await api("POST", "/join", { token: i.b.link.split("#join=")[1], name, designation: "X", departments: ["Fire"], pin }); return { ...j, id: String((await raw("SELECT id FROM corp_members WHERE email = $1 AND org_id = 2", [email])).rows[0].id), tok: j.b.token }; };
const AD: any = await mkUser("adm@example.test", "admin", "915260", "Adi Admin"), AD2: any = await mkUser("adm2@example.test", "admin", "915261", "Second Admin"), OP: any = await mkUser("op@example.test", "ops", "915262", "Om Ops");
check("an Admin invites and manages others", (await api("POST", "/team/invite", { email: "n@example.test", role: "ops" }, AD.tok)).s === 200 && (await api("PATCH", `/team/${OP.id}`, { role: "accounts" }, AD.tok)).s === 200 && (await api("PATCH", `/team/${OP.id}`, { role: "ops" }, AD.tok)).s === 200);
check("an Admin cannot make an Admin, or change, reset or switch off one, or itself", (await api("POST", "/team/invite", { email: "m@example.test", role: "admin" }, AD.tok)).s === 403 && (await api("PATCH", `/team/${OP.id}`, { role: "admin" }, AD.tok)).s === 403 && (await api("PATCH", `/team/${AD2.id}`, { active: false }, AD.tok)).s === 403 && (await api("POST", `/team/${AD2.id}/new-pin`, {}, AD.tok)).s === 403 && (await api("PATCH", `/team/${AD.id}`, { role: "ops" }, AD.tok)).s === 403);
r = await api("POST", "/team/invite", { email: "adm3@example.test", role: "admin" }, OA2); check("an Admin cannot cancel an Admin's invite; the owner can", (await api("POST", `/team/invite/${r.b.id}/cancel`, {}, AD.tok)).s === 404 && (await api("POST", `/team/invite/${r.b.id}/cancel`, {}, OA2)).s === 200);
check("others manage nobody", (await api("GET", "/team", undefined, OP.tok)).s === 403 && (await api("POST", "/team/invite", { email: "q@example.test", role: "ops" }, OP.tok)).s === 403 && (await api("POST", "/teams", { name: "T", members: [] }, OP.tok)).s === 403);
const RB = { name: "Claims desk", pages: ["customers", "register"], actions: ["addDoc"] };
check("only the owner edits roles", (await api("POST", "/roles", RB, AD.tok)).s === 403 && (await api("POST", "/roles", RB, OP.tok)).s === 403);
r = await api("POST", "/roles", RB, OA2); const RK = r.b.key; check("the owner adds a role", r.s === 200 && /^r[0-9a-f]{10}$/.test(RK), r);
check("bad roles are refused", (await api("POST", "/roles", RB, OA2)).s === 409 && (await api("POST", "/roles", { ...RB, name: "admin" }, OA2)).s === 409 && (await api("POST", "/roles", { ...RB, name: "Z", pages: ["home"] }, OA2)).s === 400 && (await api("POST", "/roles", { ...RB, name: "Z", actions: ["*"] }, OA2)).s === 400 && (await api("POST", "/roles/admin", { ...RB, name: "Z" }, OA2)).s === 403 && (await api("POST", "/roles/rffffffffff", { ...RB, name: "Z" }, OA2)).s === 404);
check("another organisation cannot use or change it", (await api("POST", `/roles/${RK}`, RB, OB)).s === 404 && (await api("POST", "/team/invite", { email: "o@example.test", role: RK }, OB)).s === 400 && !JSON.stringify((await api("GET", "/me", undefined, OB)).b).includes("Claims desk"));
const CL: any = await mkUser("cl@example.test", RK, "915263", "Cleo Claims"); r = await api("GET", "/me", undefined, CL.tok);
check("a person with it signs in and is told only their own role", CL.s === 200 && r.b.role === RK && r.b.roles.length === 1 && r.b.roles[0].actions[0] === "addDoc", r);
const bk = (await api("GET", "/book", undefined, CL.tok)).b; const put = async (tk: string) => { const c = (await api("GET", "/book", undefined, tk)).b; return (await api("PUT", "/book", { baseVersion: c.version ?? 0, db: c.db || BOOK("Seed") }, tk)).s; };
check("it may save while it can change something", (await put(CL.tok)) === 200);
await api("POST", `/roles/${RK}`, { ...RB, actions: ["export", "backup"] }, OA2); check("made view only, its next save is refused at once", (await put(CL.tok)) === 403 && (await api("POST", "/doctext", { items: [] }, CL.tok)).s === 403);
check("a role in use cannot be deleted", (await api("POST", `/roles/${RK}/remove`, {}, OA2)).s === 409); await api("PATCH", `/team/${CL.id}`, { role: "readonly" }, OA2);
check("read-only still cannot save", (await put(CL.tok)) === 403); check("unused, it can be deleted", (await api("POST", `/roles/${RK}/remove`, {}, OA2)).s === 200 && (await api("PATCH", `/team/${CL.id}`, { role: RK }, OA2)).s === 400);
check("a built-in role can be changed and put back", (await api("POST", "/roles/ops", { name: "Ops", pages: ["register"], actions: [] }, OA2)).s === 200 && (await put(OP.tok)) === 403 && (await api("POST", "/roles/ops/remove", {}, OA2)).s === 200 && (await put(OP.tok)) === 200);
r = await api("POST", "/teams", { name: "Marine desk", members: [OP.id, CL.id], lead: OP.id }, AD.tok); check("an Admin makes a team", r.s === 200, r);
const TM = (await api("GET", "/team", undefined, OA2)).b.teams[0]; check("with its people and lead", TM.lead_name === "Om Ops" && TM.members.length === 2, TM);
check("bad teams are refused", (await api("POST", "/teams", { name: "marine desk", members: [] }, OA2)).s === 409 && (await api("POST", "/teams", { name: "X", members: [OP.id], lead: CL.id }, OA2)).s === 400 && (await api("POST", "/teams", { name: "X", members: ["999999"] }, OA2)).s === 400);
check("another organisation cannot touch or join it", (await api("POST", `/teams/${TM.id}`, { name: "Z", members: [] }, OB)).s === 404 && (await api("POST", `/teams/${TM.id}/remove`, {}, OB)).s === 404 && (await api("POST", "/teams", { name: "Z", members: [OP.id] }, OB)).s === 400 && (await api("POST", "/team/invite", { email: "zz@example.test", role: "ops", teams: [TM.id] }, OB)).s === 400);
await api("PATCH", `/team/${OP.id}`, { staff_code: "CSC1" }, OA2); r = await api("GET", "/me", undefined, OP.tok); check("everyone gets team names and codes for filters, and which are theirs", r.b.teams[0].mine === true && r.b.teams[0].codes[0] === "CSC1" && r.b.teams[0].lead === "Om Ops" && !JSON.stringify(r.b).includes("@"), r.b);
const NT: any = await mkUser("nt@example.test", "ops", "915264", "Nita Team", { teams: [TM.id] }); check("invited into a team, joins it", (await api("GET", "/team", undefined, OA2)).b.teams[0].members.some((m: any) => m.name === "Nita Team"), NT);
await api("PATCH", `/team/${OP.id}`, { teams: [] }, OA2); r = (await api("GET", "/team", undefined, OA2)).b.teams[0]; check("a lead who leaves the team stops leading it", r.lead_id === null && !r.members.some((m: any) => m.name === "Om Ops"));
check("a refused change changes nothing", (await api("PATCH", `/team/${NT.id}`, { designation: "Changed", teams: ["999999"] }, OA2)).s === 400 && (await raw("SELECT designation FROM corp_members WHERE id = $1", [NT.id])).rows[0].designation === "X");
check("a team is deleted, its people stay", (await api("POST", `/teams/${TM.id}/remove`, {}, AD.tok)).s === 200 && (await api("GET", "/book", undefined, NT.tok)).s === 200);
check("042 undoes cleanly, and back on", await (async () => { await pg.exec(fs.readFileSync(`${MIG}042_corporate_roles_teams_down.sql`, "utf8")); await pg.exec(fs.readFileSync(`${MIG}042_corporate_roles_teams.sql`, "utf8")); return true; })());
// ---- Logs
const lg = async (q = "", tk = OA2) => (await api("GET", "/logs" + q, undefined, tk));
check("logs: owner only", (await lg()).s === 200 && (await lg("", AD.tok)).s === 403 && (await lg("", OP.tok)).s === 403 && (await api("GET", "/logs")).s === 401 && (await lg("", SL)).s === 403);
const sv = async (tk: string, f: (d: any) => void) => { const c = (await api("GET", "/book", undefined, tk)).b, d = structuredClone(c.db); f(d); return (await api("PUT", "/book", { baseVersion: c.version, db: d }, tk)).s; };
const entry = (id: string, x: any = {}) => ({ id, at: "2026-11-24T09:30:00", who: "Somebody Else", uid: "owner:2", action: "Policy confirmed", detail: "Line " + id, policyId: "P9", customerId: "C9", ...x });
check("a save is logged under who really saved", (await sv(OP.tok, (d) => d.audit.push(entry("L1"), entry("L2")))) === 200 && (r = (await lg("?kind=records")).b.rows, r.filter((x: any) => /Line L[12]/.test(x.detail)).length === 2 && r.every((x: any) => x.who !== "Somebody Else" || false) && r[0].who === "Om Ops" && r[0].policyId === "P9"), r);
check("saving again adds nothing", (await sv(OP.tok, () => {})) === 200 && (await lg("?kind=records&q=Line%20L1")).b.rows.length === 1);
check("Operations cannot erase the history", (await sv(OP.tok, (d) => { d.audit = []; })) === 403);
check("an Admin erasing the history is itself logged, and what was logged stays", (await sv(AD.tok, (d) => { d.audit = []; })) === 200 && (await lg("?kind=records&q=put%20back")).b.rows.length === 1 && (await lg("?q=Line%20L2")).b.rows.length === 1);
check("person filter", (await lg("?person=m:" + OP.id)).b.rows.every((x: any) => x.who === "Om Ops") && (await lg("?person=m:" + OP.id)).b.rows.length > 2);
check("bad filters are harmless", (await lg("?from=zz&to=2026-99-99&after=x&person=m:abc&kind=q")).s === 200 && (await lg("?q=%25%27%3B--")).s === 200);
await sv(OA2, (d) => { for (let i = 0; i < 250; i++) d.audit.push(entry("B" + i)); }); const p1 = (await lg("?kind=records&q=Line%20B")).b, p2 = (await lg("?kind=records&q=Line%20B&after=" + encodeURIComponent(p1.next))).b, p3 = (await lg("?kind=records&q=Line%20B&after=" + encodeURIComponent(p2.next))).b;
check("pages join up with nothing lost or twice", p1.rows.length === 100 && p3.next === null && new Set([...p1.rows, ...p2.rows, ...p3.rows].map((x: any) => x.id)).size === 250);
check("a very large save is cut with a note", (await sv(OA2, (d) => { for (let i = 0; i < 400; i++) d.audit.push(entry("H" + i)); })) === 200 && (await lg("?q=more%20changes")).b.rows.some((x: any) => x.detail.startsWith("100 more")));
check("another organisation sees none of it", !JSON.stringify((await lg("", OB)).b).includes("Line "));
check("organisation 1: its older history opens its log, once", (r = (await lg("", L)).b, r.rows.length > 0) && (await lg("?kind=records", L)).b.rows.length === (await lg("?kind=records", L)).b.rows.length);
check("email sign-ins are logged", (await api("POST", "/login", { email: "legacy@example.test", password: "legacy-password" })).s === 200 && (await lg("?kind=signins&q=Email", L)).b.rows.length > 0);
// ---- IndSure's admin portal
const A_ = "/admin/orgs"; check("admin routes are off without a server key", (await api("GET", A_)).s === 503);
process.env.CORP_ADMIN_TOKEN = "k".repeat(40); check("no key or a wrong key is refused", (await api("GET", A_)).s === 401 && ((KEY = "wrong"), (await api("POST", A_, { name: "X", email: "x@example.test" })).s === 401));
KEY = ""; check("an owner's own sign-in does not open them", (await api("GET", A_, undefined, OA2)).s === 401);
KEY = "k".repeat(40); r = await api("POST", A_, { name: " Gamma  Brokers ", email: "Own@Gamma.test" }); const G = r.b;
check("create gives OrgID, link, and emails the owner", r.s === 200 && /^IC\d{5}$/.test(G.code) && G.emailed && G.name === "Gamma Brokers" && mails.at(-1).to === "own@gamma.test" && mails.at(-1).text.includes(G.link), r);
check("same name refused, bad email refused", (await api("POST", A_, { name: "gamma brokers", email: "o@x.test" })).s === 409 && (await api("POST", A_, { name: "Q", email: "no" })).s === 400);
const g_ = (l: string) => l.split("#join=")[1]; r = await api("POST", `${A_}/${G.code}/owner`, { email: "right@gamma.test" });
check("a new owner link stops the first, even for another email", r.s === 200 && (await api("POST", "/join/look", { token: g_(G.link) })).s === 410);
const J = await api("POST", "/join", { token: g_(r.b.link), name: "Gam Owner", password: "gamma-password-1" }); check("owner sets up and signs in", J.s === 200 && (await api("GET", "/book", undefined, J.b.token)).s === 404, J);
for (let i = 0; i < 5; i++) await api("POST", "/login", { org: G.code, password: "bad" });
const row = async () => (await api("GET", A_)).b.orgs.find((o: any) => o.code === G.code);
check("locked shows, unlock lets the owner in", (await row()).locked && (await api("POST", `${A_}/${G.code}/unlock`, {})).s === 200 && (await api("POST", "/login", { org: G.code, password: "gamma-password-1" })).s === 200);
check("rename", (await api("POST", `${A_}/${G.code}/rename`, { name: "Gamma Two" })).s === 200 && (await row()).name === "Gamma Two");
check("off signs out at once, and links wait for on", (await api("POST", `${A_}/${G.code}/off`, {})).s === 200 && (await api("GET", "/book", undefined, J.b.token)).s === 401 && (await api("POST", `${A_}/${G.code}/owner`, { email: "a@b.test" })).s === 409);
check("on again", (await api("POST", `${A_}/${G.code}/on`, {})).s === 200 && (await row()).active === true);
check("organisation 1 cannot be switched off; unknown org and action 404", (await api("POST", A_ + "/IC10001/off", {})).s === 409 && (await api("POST", A_ + "/IC99998/on", {})).s === 404 && (await api("POST", `${A_}/${G.code}/drop`, {})).s === 404);
r = await api("GET", A_); check("history lists each change, newest first; no hash or record leaves", r.b.history[0].event === "Organisation switched on" && r.b.history.some((h: any) => h.event === "Organisation created") && !/hash|customers|password/i.test(JSON.stringify(r.b)), r.b.history);
await raw("UPDATE corp_orgs SET active = false WHERE id = 3"); check("an org switched off: everyone is out at once", (await api("GET", "/book", undefined, OB)).s === 401 && (await api("POST", "/login", { org: B.code, password: "beta-password-1" })).s === 401);
await pg.exec(fs.readFileSync(`${MIG}042_corporate_roles_teams_down.sql`, "utf8"));
let undone = true; try { await pg.exec(fs.readFileSync(`${MIG}041_corporate_orgs_down.sql`, "utf8")); } catch { undone = false; await pg.exec("ROLLBACK"); }
check("undoing 041 refuses while another org has records", !undone && (await raw("SELECT count(*)::int AS n FROM corp_book")).rows[0].n === 3);
await raw("DELETE FROM corp_book WHERE id <> 1"); await raw("DELETE FROM corp_book_versions WHERE org_id <> 1"); await pg.exec(fs.readFileSync(`${MIG}041_corporate_orgs_down.sql`, "utf8"));
check("with only organisation 1, 041 undoes cleanly and its records stay", (await raw("SELECT data->'customers'->0->>'name' AS n FROM corp_book")).rows[0].n === "Old client");
srv.closeAllConnections(); srv.close(); await pg.close();
assert.deepEqual(failed, []);
});
