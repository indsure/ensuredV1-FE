// Signed-in people on the real server code (backend.ts): two saving at once, a role refused, cancelling, 3,000 policies.
import { createRequire } from "node:module"; import { spawn } from "node:child_process"; 
const { chromium } = createRequire(new URL("../../../package.json", import.meta.url))("playwright"); 
const srv = spawn(process.execPath, ["--import", "tsx", "backend.ts"], { stdio: ["ignore", "pipe", "pipe"] }); srv.stderr.resume(); await new Promise((r) => srv.stdout.on("data", (d) => String(d).includes("ready") && r()));
const T = "http://127.0.0.1:5540", APP = "http://localhost:5512/corporate?api=" + T, J = { "content-type": "application/json" };
const call = async (m, p, b, t) => { const r = await fetch(T + "/api/corp" + p, { method: m, headers: { ...J, ...(t ? { authorization: "Bearer " + t } : {}) }, body: b && JSON.stringify(b) }); let j = {}; try { j = await r.json(); } catch {} return { s: r.status, b: j }; };
const check = (n, ok, x = "") => console.log(`${ok ? "PASS" : "FAIL"} ${n}${x !== "" ? " :: " + (typeof x === "string" ? x : JSON.stringify(x)).slice(0, 400) : ""}`);
const b = await chromium.launch(), errs = [];
const win = async () => { const c = await b.newContext({ viewport: { width: 1440, height: 950 } }), p = await c.newPage(); p.setDefaultTimeout(9000); p.on("pageerror", (e) => errs.push(e.message)); p.sizes = []; p.on("request", (r) => r.method() === "PUT" && r.url().endsWith("/book") && p.sizes.push((r.postData() || "").length)); return p; };
const tk = (l) => l.split("#join=")[1];
try {
  const A = await (await fetch(T + "/test/org", { method: "POST", headers: J, body: JSON.stringify({ name: "Alpha Broking", email: "o@a.test" }) })).json();
  const O = (await call("POST", "/join", { token: tk(A.link), name: "Anil Owner", password: "alpha-password-1" })).b.token;
  const mk = async (email, role, name, pin) => { const i = await call("POST", "/team/invite", { email, role }, O), k = await call("POST", "/join", { token: tk(i.b.link), name, designation: "Exec", departments: ["Fire"], pin }); return { code: k.b.userCode, pin, t: k.b.token }; };
  const op = await mk("op@a.test", "ops", "Om Ops", "915262"), op2 = await mk("op2@a.test", "ops", "Ola Ops", "915265"), ac = await mk("ac@a.test", "accounts", "Asha Accounts", "915266");
  const d0 = await win(); await d0.goto("http://localhost:5512/corporate?demo"); await d0.waitForSelector(".sidenav"); const base = await d0.evaluate(async () => (await import("/src/pages/corporate/data.js")).seed()); await d0.close();
  check("owner saves the first book", (await call("PUT", "/book", { baseVersion: 0, db: base }, O)).s === 200);
  const signIn = async (p, u) => { await p.goto(APP); if (u.pw) { await p.click("#cl-as-owner"); await p.fill("#cl-org", A.code); await p.fill("#cl-password", u.pw); } else { await p.fill("#cl-user", u.code); await p.fill("#cl-org", A.code); await p.fill("#cl-pin", u.pin); } await p.getByRole("button", { name: "Sign in", exact: true }).click(); await p.waitForSelector(".sidenav"); };
  const nav = async (p, n) => { await p.locator(".sidenav").getByRole("button", { name: n, exact: true }).click(); await p.waitForTimeout(200); };
  const book = async () => (await call("GET", "/book", undefined, O)).b;
  const p1 = await win(), p2 = await win(); await Promise.all([signIn(p1, op), signIn(p2, op2)]); await p1.waitForTimeout(800);
  // Both edit customers without seeing each other's change.
  const edit = async (p, name, field, v) => { await nav(p, "Customers"); await p.fill("#cs-q", name); await p.locator("main tbody tr").first().click(); await p.getByRole("button", { name: "Edit details and team" }).click(); await p.waitForTimeout(150);
    const id = await p.evaluate((f) => [...document.querySelectorAll("main input")].map((x) => x.id).find((i) => i.toLowerCase().endsWith(f)) || [...document.querySelectorAll("main input")].map((x) => x.id).join(), field); await p.fill("#" + id, v); await p.getByRole("button", { name: /^Save/ }).first().click(); };
  const [c0, c1] = base.customers;
  await edit(p1, c0.name, "phone", "9000000001"); await p1.waitForTimeout(900);
  await edit(p2, c1.name, "phone", "9000000002"); await p2.waitForTimeout(1800);
  let g = await book(); check("two people, two customers: both changes are saved", g.db.customers[0].phone === "9000000001" && g.db.customers[1].phone === "9000000002", [g.db.customers[0].phone, g.db.customers[1].phone]);
  check("the second person is told, and nothing else", (await p2.locator(".modal").count()) === 0 && (await p2.locator(".toasts").innerText()).includes("Both sets of changes are kept"));
  // p1 has not reloaded: same field on the customer p2 changed.
  await edit(p1, c1.name, "phone", "9000000003"); await p1.waitForTimeout(1800);
  g = await book(); check("same field: the first save stands", g.db.customers[1].phone === "9000000002", g.db.customers[1].phone);
  check("same field: the other person sees what was not kept", (await p1.locator(".modal").innerText().catch(() => "")).includes("9000000003"));
  check("and it is in the history", g.db.audit.some((a) => a.action === "Change not kept")); await p1.getByRole("button", { name: "I have seen this" }).click();
  check("saves are small", Math.max(...p1.sizes, ...p2.sizes) < 20000, { sizes: [...p1.sizes, ...p2.sizes], book: JSON.stringify(g.db).length });
  // Cancelling a policy on screen, as Operations.
  const t = g.db.terms.find((x) => x.status === "confirmed" && !x.nextTermId && x.values.currency === "INR" && !g.db.terms.some((y) => y.prevTermId === x.id)); const pol = g.db.policies.find((x) => x.id === t.policyId);
  await nav(p1, "Policy register"); await p1.fill("#rg-q", pol.controlNo); await p1.locator("main tbody tr").first().click(); await p1.getByRole("button", { name: "Cancel policy" }).click(); await p1.waitForTimeout(200);
  await p1.fill("#cx-date", "01/12/2026"); const rs = p1.locator("#cx-reason"); await rs.selectOption({ index: 1 }).catch(async () => rs.fill("Sold")); for (const [k, v] of [["#cx-ref", "END/77"], ["#cx-prem", "1000"], ["#cx-gst", "180"], ["#cx-brok", "100"]]) await p1.fill(k, v); await p1.keyboard.press("Tab");
  const btn = p1.locator("main").getByRole("button", { name: /Check|Next|Continue|Cancel this policy/ }).first(); await btn.click(); await p1.waitForTimeout(200);
  const go = p1.getByRole("button", { name: "Cancel this policy" }); if (await go.count()) await go.click(); await p1.waitForTimeout(1300);
  g = await book(); const ct = g.db.terms.find((x) => x.id === t.id); check("Operations cancels a policy and the server takes it", ct.cancelled === true && ct.cancellation?.premiumBack === 1000, ct.cancellation || (await p1.locator("main").innerText()).slice(0, 500));
  await p1.locator("main").getByRole("button", { name: "Undo cancellation" }).click(); await p1.getByRole("button", { name: "Undo", exact: true }).click(); await p1.waitForTimeout(1200); { const u = (await book()).db.terms.find((x) => x.id === t.id); check("undo puts it back and keeps what was undone", !u.cancelled && u.cancellationHistory?.length === 1, u.cancellationHistory); }
  g = await book();
  // Through the screen's own code, a change the role may not make.
  const own = await win(); await signIn(own, { pw: "alpha-password-1" });
  check("a refused save is said on screen, with a way back", await (async () => { const pa = await win(); await signIn(pa, ac); await pa.waitForTimeout(600); await call("PUT", "/book", { baseVersion: g.version, patch: { set: { settings: { ...g.db.settings, x: 1 } }, drop: [], rows: {} } }, O);
    // The owner takes "Record payments" away while Accounts is still signed in.
    const r = await call("POST", "/roles/accounts", { name: "Accounts", pages: ["customers", "register", "brokerage"], actions: ["addDoc"] }, O); await nav(pa, "Brokerage received");
    await pa.getByRole("button", { name: "Record payment" }).first().click(); await pa.waitForTimeout(200); const ids = await pa.evaluate(() => [...document.querySelectorAll("main input")].map((x) => x.id)); await pa.fill("#" + ids.find((i) => /ref/i.test(i)), "UTR1"); await pa.locator("main input[inputmode=decimal]").first().fill("10").catch(() => {});
    await pa.getByRole("button", { name: /Save payment|Record$|^Save/ }).first().click(); await pa.waitForTimeout(1500); const s = await pa.locator("body").innerText(); const ok = s.includes("Your role cannot record payments"); if (!ok) console.log("  roles", r.s, ids.join().slice(0, 200)); if (ok) { await pa.getByRole("button", { name: "Go back to the saved records" }).click(); await pa.waitForTimeout(600); } return ok && !(await pa.locator("body").innerText()).includes("NOT saved"); })());
  // Large book.
  g = await book(); const big = structuredClone(g.db), tpl = big.terms.filter((x) => x.status === "confirmed" && !x.nextTermId && !x.prevTermId);
  for (let i = 0; i < 3000; i++) { const x = structuredClone(tpl[i % tpl.length]), p = structuredClone(g.db.policies.find((q) => q.id === x.policyId)); p.id = "BP" + i; x.id = "BT" + i; x.policyId = p.id; p.termIds = [x.id]; p.controlNo = "CN-" + (5000 + i); x.values.policyNo = "BIG/" + i; big.policies.push(p); big.terms.push(x); }
  let t0 = Date.now(); const w = await call("PUT", "/book", { baseVersion: g.version, db: big }, O); check("3,000 policies saved", w.s === 200, `${(JSON.stringify(big).length / 1e6).toFixed(1)} MB in ${Date.now() - t0} ms`);
  const L = await win(); t0 = Date.now(); await signIn(L, { pw: "alpha-password-1" }); console.log("  opens in", Date.now() - t0, "ms");
  for (const n of ["Policy register", "Business report", "Brokerage received", "Renewals due", "Renewals report", "Customers", "Reminders", "Today"]) { t0 = Date.now(); await L.locator(".sidenav").getByRole("button", { name: n, exact: true }).click(); await L.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))); { const rows = await L.locator("main tbody tr").count(), ms = Date.now() - t0; check(`3,000 policies: ${n} draws a part of the list`, rows <= 200, `${rows} rows, ${ms} ms`); } }
  await nav(L, "Policy register"); t0 = Date.now(); await L.locator("#rg-q").pressSequentially("BIG/29"); await L.evaluate(() => new Promise((r) => requestAnimationFrame(r))); console.log("   typing", Math.round((Date.now() - t0) / 6), "ms a key"); check("search finds across all, not only the rows shown", (await L.locator("main").innerText()).includes("BIG/2999") || (await L.locator("main tbody tr").count()) > 50);
  await edit(L, c0.name, "phone", "9000000009"); t0 = Date.now(); await L.waitForTimeout(400); for (let i = 0; i < 40 && (await book()).db.customers[0].phone !== "9000000009"; i++) await L.waitForTimeout(100); check("a change to a large book is saved", (await book()).db.customers[0].phone === "9000000009", `sent ${L.sizes.at(-1)} bytes, within ${Date.now() - t0} ms`);
} catch (x) { check("ran to the end", false, x.message.slice(0, 700)); }
check("no page errors", !errs.length, [...new Set(errs)].slice(0, 8)); await b.close(); srv.kill();
