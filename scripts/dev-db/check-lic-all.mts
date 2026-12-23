// LIC sheets over HTTP: the real routes on a Postgres in memory, fed made-up PDFs shaped like a real
// advisor's (six due lists, the newest with one policy, one commission sheet). Made-up names only.
//   PGLITE_FROM=<package.json next to @electric-sql/pglite> npx tsx scripts/dev-db/check-lic-all.mts
import { createRequire } from "node:module";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { asPg, openMemoryDb, ROOT } from "./memory-db.mjs";

process.env.DATABASE_URL = "postgres://127.0.0.1:9/none"; // nothing here can reach a real database
const server = async (m: Promise<any>) => { const x = await m; return x.default ?? x; };
const { pool } = await server(import("../../backend/server/lib/db"));
const { registerLicRoutes } = await server(import("../../backend/server/licRoutes"));
const raw = await openMemoryDb();
const db: any = asPg(raw);
let tail: Promise<void> = Promise.resolve();
const take = async () => { const before = tail; let release = () => {}; tail = new Promise<void>((r) => { release = r; }); await before; return release; };
pool.connect = async () => { const release = await take(); return { query: db.query, release }; };
pool.query = async (sql: string, params?: any[]) => { const release = await take(); try { return await db.query(sql, params); } finally { release(); } };

const express = createRequire(path.join(ROOT, "backend/package.json"))("express");
const app = express();
app.use(express.json());
registerLicRoutes(app, async (req: any, res: any) => {
  const id = /^Bearer (.+)$/.exec(req.headers.authorization ?? "")?.[1];
  if (!id) { res.status(401).json({ error: "UNAUTHORIZED" }); return null; }
  return id;
});
const http = app.listen(0, "127.0.0.1");
await new Promise((r) => http.once("listening", r));
const BASE = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;
const A = "aaaaaaaa-0000-4000-8000-00000000000a", Z = "bbbbbbbb-0000-4000-8000-00000000000b";
await raw.exec([A, Z].map((id) => `INSERT INTO auth.users (id, email) VALUES ('${id}', '${id.slice(0, 1)}@example.test');
  INSERT INTO agents (id, name, email) VALUES ('${id}', 'Test', '${id.slice(0, 1)}@example.test') ON CONFLICT (id) DO NOTHING;`).join("\n"));

/** A one-page PDF with real text, one line under the other. */
function pdf(lines: string[], id = ""): Buffer {
  const esc = (s: string) => s.replace(/[\\()]/g, "\\$&");
  const text = `BT /F1 6 Tf 20 ${20 + lines.length * 10} Td 10 TL\n${lines.map((l) => `(${esc(l)}) Tj T*`).join("\n")}\nET`;
  const objs = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 900 ${60 + lines.length * 10}] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>`,
    `<< /Length ${text.length} >>\nstream\n${text}\nendstream`, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"];
  let out = `%PDF-1.4\n%${id}\n`;
  const at = objs.map((o, i) => { const p = out.length; out += `${i + 1} 0 obj\n${o}\nendobj\n`; return p; });
  const x = out.length;
  out += `xref\n0 6\n0000000000 65535 f \n${at.map((p) => `${String(p).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${x}\n%%EOF`;
  return Buffer.from(out, "latin1");
}
const no = (n: number) => String(880000000 + n);
const dueSheet = (month: string, ps: [n: number, fup: string, amount: number][], id = "") => pdf([
  `Premium Due List For The Agent LIC09999999 For ${month}`, "Agent Code : LIC09999999", "Branch Code: 900",
  ...ps.map(([n, fup, a], i) => `${i + 1} ${no(n)} TEST PERSON ${String.fromCharCode(64 + n)} 17/04/2020 945/70 Yly ${fup} ${a}.00 1 0.00 ${a} ${a / 20}.00`),
  `Grand Total Premium : ${ps.reduce((s, p) => s + p[2], 0)} GST : 0.00 Estimated Comn : ${ps.reduce((s, p) => s + p[2] / 20, 0)}.00`], id);
const cmSheet = pdf([
  "Agency Commission", "Agent Code : LIC09999999", "Summary of Premium and Commission of 01/2026 (1st batch)",
  `1 TEST PERSON R ${no(18)} 955-20 06/01/2026 06/01/2024 EPS1 04/01/2026 8900.00 445.00`,
  `2 TEST PERSON E ${no(5)} 945-20 17/01/2026 17/04/2020 EPS1 20/01/2026 2000.00 100.00`,
  "Grand Total Premium : 10900.00 Commission : 545.00"]);

const call = async (url: string, init: RequestInit = {}, who = A) => {
  const r = await fetch(BASE + url, { ...init, headers: { Authorization: `Bearer ${who}` }, signal: AbortSignal.timeout(10_000) });
  return { status: r.status, body: await r.json().catch(() => null) as any };
};
const upload = (kind: string, file: Buffer, who = A) => {
  const f = new FormData(); f.append("kind", kind); f.append("file", new Blob([new Uint8Array(file)], { type: "application/pdf" }), "s.pdf");
  return call("/api/lic/uploads", { method: "POST", body: f }, who);
};
let passed = 0, failed = 0;
const ok = (what: string, cond: unknown, info: unknown = "") => { if (cond) passed++; else { failed++; console.log("  FAIL", what, JSON.stringify(info)); } };
const tally = (r: any) => Object.fromEntries(["new", "updated", "kept"].map((k) => [k, (r.body.changes ?? []).filter((c: any) => c.change === k).length]));
const same = (what: string, a: unknown, b: unknown) => ok(what, JSON.stringify(a) === JSON.stringify(b), { got: a, want: b });

let r = await upload("commission", cmSheet);
ok("commission first: saved", r.status === 201, r); same("both are new", tally(r), { new: 2, updated: 0, kept: 0 });
r = await call("/api/lic/overview");
ok("commission only: its policies show", r.body.dueList === null && r.body.older.length === 2, r.body);

const range = (a: number, b: number, fup: string) => Array.from({ length: b - a + 1 }, (_, i) => [a + i, fup, 2000] as [number, string, number]);
const april = dueSheet("04/2026", range(1, 11, "04/2026"));
r = await upload("due", april); same("April: 10 new, 1 known from commission", tally(r), { new: 10, updated: 1, kept: 0 });
r = await upload("due", dueSheet("07/2026", range(3, 13, "04/2026"))); same("July: 9 updated, 2 new", tally(r), { new: 2, updated: 9, kept: 0 });
ok("updated from April", r.body.changes.find((c: any) => c.policyNo === no(3)).from === "2026-04", r.body.changes);
r = await upload("due", dueSheet("12/2026", [[5, "12/2026", 2000]])); same("December: 1 updated", tally(r), { new: 0, updated: 1, kept: 0 });
r = await upload("due", dueSheet("11/2026", [[5, "11/2026", 2000], [6, "11/2026", 3000], ...range(14, 17, "11/2026")]));
same("November after December: 1 kept, 1 updated, 4 new", tally(r), { new: 4, updated: 1, kept: 1 });
ok("kept says December", r.body.changes[0].from === "2026-12", r.body.changes[0]);

r = await call("/api/lic/overview");
const o = r.body;
ok("the newest list is still December with 1 policy", o.dueList.period === "2026-12" && o.rows.length === 1 && o.totals.notPaid.count === 1, o);
ok("its row says it was on November before", o.rows[0].previousPeriod === "2026-11", o.rows[0]);
ok("the other 17 show", o.older.length === 17, o.older.length);
ok("18 policies in all, none twice", new Set([...o.rows, ...o.older].map((x: any) => x.policyNo)).size === 18 && o.rows.length + o.older.length === 18);
const six = o.older.find((x: any) => x.policyNo === no(6));
ok("details come from the newest sheet", six.lastSheet.period === "2026-11" && six.instPrem === 3000 && six.sheetCount === 3, six);
ok("no paid or unpaid status on older ones", o.older.every((x: any) => x.status === undefined));

r = await upload("due", april);
ok("same file again: refused, says which and when, nothing changed", r.status === 409 && /Premium due list, April 2026, uploaded on \d/.test(r.body.message), r);
r = await call(`/api/lic/policies/${no(6)}`);
ok("an older policy opens (was 404)", r.status === 200 && r.body.policy === null && r.body.older.lastSheet.period === "2026-11", r);
r = await call(`/api/lic/policies/${no(5)}`); ok("a policy on the newest list opens as before", r.status === 200 && r.body.policy.policyNo === no(5) && r.body.older === null, r);
r = await call(`/api/lic/policies/${no(99)}`); ok("an unknown one is still 404", r.status === 404, r);
r = await call("/api/lic/overview", {}, Z); ok("another advisor sees none of it", r.body.older.length === 0 && r.body.rows.length === 0, r.body);
r = await call(`/api/lic/policies/${no(6)}`, {}, Z); ok("nor by policy number", r.status === 404, r);

const dec = o.uploads.find((u: any) => u.period === "2026-12");
r = await call(`/api/lic/uploads/${dec.id}`, { method: "DELETE" }); ok("remove December", r.status === 200, r);
r = await call("/api/lic/overview");
ok("November is the newest list again, still 18 in all", r.body.dueList.period === "2026-11" && r.body.rows.length === 6 && r.body.older.length === 12, [r.body.rows.length, r.body.older.length]);

console.log(`${passed} passed, ${failed} failed`);
http.close();
process.exit(failed ? 1 : 0);
