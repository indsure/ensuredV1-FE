// Bulk upload, Drafts and document text kept apart, against a stand-in server with test values and test files.
import http from "node:http";
import { createRequire } from "node:module";
const require = createRequire(new URL("../../../package.json", import.meta.url));
const { chromium } = require("playwright");
let fails = 0; const check = (n, ok, extra = "") => { console.log(`${ok ? "PASS" : "FAIL"} ${n}${extra ? " :: " + extra : ""}`); if (!ok) fails++; };
let book = null, version = 0, largestPut = 0; const texts = {}, files = {}; let fileNo = 0;
const srv = http.createServer((req, res) => {
  const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "content-type, authorization", "access-control-allow-methods": "GET, PUT, POST, PATCH" };
  const send = (c, o) => { res.writeHead(c, { ...cors, "content-type": "application/json" }); res.end(JSON.stringify(o)); };
  if (req.method === "OPTIONS") { res.writeHead(204, cors); return res.end(); }
  const chunks = []; req.on("data", (d) => chunks.push(d)); req.on("end", () => {
    const body = Buffer.concat(chunks); const url = new URL(req.url, "http://x");
    if (url.pathname === "/api/corp/login") return send(200, { token: "T1", fileKey: "F1", exp: Date.now() + 3600000, user: { email: "a@example.test", name: "Asha Admin", role: "admin" } });
    if (url.pathname.startsWith("/api/corp/files/")) { const f = files[url.pathname.split("/").pop()]; if (!f) return send(404, {}); res.writeHead(200, { ...cors, "content-type": "application/pdf" }); return res.end(f); }
    if (req.headers.authorization !== "Bearer T1") return send(401, {});
    if (url.pathname === "/api/corp/book" && req.method === "GET") return book ? send(200, { version, savedAt: new Date().toISOString(), db: book }) : send(404, {});
    if (url.pathname === "/api/corp/book" && req.method === "PUT") { const b = JSON.parse(body); if (b.baseVersion !== version) return send(409, {}); version++; book = b.db; largestPut = Math.max(largestPut, body.length); return send(200, { version, savedAt: new Date().toISOString() }); }
    if (url.pathname === "/api/corp/doctext" && req.method === "GET") { const out = {}; for (const id of (url.searchParams.get("ids") || "").split(",").filter(Boolean)) if (texts[id]) out[id] = texts[id]; return send(200, out); }
    if (url.pathname === "/api/corp/doctext" && req.method === "POST") { for (const it of JSON.parse(body).items) texts[it.id] = it.lines; return send(200, { ok: true }); }
    if (url.pathname === "/api/corp/files") { const id = String(++fileNo).padStart(32, "a"); files[id] = body; return send(200, { id, size: body.length }); }
    send(200, []);
  });
}).listen(5433);
const b = await chromium.launch(); const ctx = await b.newContext({ viewport: { width: 1366, height: 1000 } }); const page = await ctx.newPage();
const errs = []; page.on("pageerror", (e) => errs.push(e.message));
const nav = async (n) => { await page.locator(".sidenav").getByRole("button", { name: n, exact: true }).click(); await page.waitForTimeout(250); };
const main = () => page.locator("main").innerText();
await page.goto("http://localhost:5512/corporate?api=http://127.0.0.1:5433"); await page.waitForSelector("#cl-user, #cl-email"); await page.locator("#cl-legacy").click({ timeout: 400 }).catch(() => {}); await page.waitForSelector("#cl-email");
await page.fill("#cl-email", "a@example.test"); await page.fill("#cl-password", "x"); await page.keyboard.press("Enter"); await page.waitForSelector(".sidenav");
await nav("Lists and team"); await page.getByRole("tab", { name: "Team" }).click();
await page.fill("#ms-tc", "CSC001"); await page.fill("#ms-tn", "Test Person"); await page.locator(".card", { hasText: "Add team member" }).getByRole("button", { name: "Add", exact: true }).click(); await page.waitForTimeout(500);

await nav("Bulk upload");
await page.setInputFiles("#bulk-files", ["pdfs/policy-label.pdf", "pdfs/policy-newco.pdf", "pdfs/scanned.pdf", "pdfs/not-a-pdf.txt"]);
await page.waitForSelector("text=Finished", { timeout: 120000 });
const up = await main();
check("each file reports its result", up.includes("3 added to Drafts") && up.includes("1 could not be read") && up.includes("Failed"), up.slice(0, 0));
await page.waitForTimeout(1200);
check("document text stored apart, not in the book", Object.keys(texts).length === 3 && !JSON.stringify(book.inbox).includes('"lines"') && book.inbox.length === 3);
check("no customer created by uploading", book.customers.length === 0);

await page.reload(); await page.waitForSelector(".sidenav");
await nav("Drafts"); await page.waitForSelector("text=Waiting");
const d1 = await main();
check("drafts come back after reload with their text", (d1.includes("Harbour Test Traders") || d1.includes("Lakeview")) && d1.includes("Read from a scan"));
check("scan is never ready to approve", (await page.locator("tr", { hasText: "scanned.pdf" }).getByRole("checkbox").count()) === 0);
// Add the insurer from the draft, as a person would.
const addBtn = page.locator("button.linkbtn", { hasText: "to your list" });
for (let i = 0; i < 4 && await addBtn.count(); i++) { await addBtn.first().click(); await page.waitForTimeout(250); }
const dd = await page.locator("tbody").innerText();
console.log("STATE:", dd.replace(/\n/g, " | ").slice(0, 420));
const ready = await page.getByRole("button", { name: /Tick all/ }).count();
check("clean drafts become ready once the insurer is listed", ready === 1);
if (ready) {
  await page.getByRole("button", { name: /Tick all/ }).click(); await page.waitForTimeout(100);
  await page.getByRole("button", { name: /Approve \d+ ticked/ }).click();
  check("approving asks the batch questions first", (await main()).includes("are these policies renewable"));
  await page.selectOption("#bd-ren", "Yes");
  if (await page.locator("#bd-csc").count()) { await page.fill("#bd-csc", "CSC001"); await page.waitForTimeout(150); await page.keyboard.press("ArrowDown"); await page.keyboard.press("Enter"); }
  if (await page.locator("#bd-rate").count()) await page.fill("#bd-rate", "12.5");
  await page.check("#bd-ok");
  const n = +(await page.getByRole("button", { name: /Approve \d+ ticked/ }).innerText()).match(/\d+/)[0];
  await page.getByRole("button", { name: /Approve \d+ ticked/ }).click(); await page.waitForTimeout(1500);
  check("approve together creates the policies and customers", book.policies.length === n && book.customers.length >= 1 && book.terms.every((t) => t.status === "confirmed" && t.brokerageConfirmed && t.values.bookDate === t.values.issueDate), `policies ${book.policies.length}`);
  check("approved drafts leave the list", book.inbox.length === 3 - n);
  await nav("Policy register"); await page.waitForTimeout(200);
  await page.locator("table.register tbody tr").first().click(); await page.waitForTimeout(400);
  await page.getByRole("button", { name: "View document" }).click(); await page.waitForTimeout(400);
  check("approved policy still shows its document text", (await page.locator(".modal").innerText()).includes("Policy No"));
  await page.getByRole("button", { name: "Close" }).click();
}
// Open the scan and approve it by hand.
await nav("Drafts"); await page.waitForTimeout(400);
await page.locator("tr", { hasText: "scanned.pdf" }).getByRole("button", { name: "Open" }).click();
await page.waitForSelector("text=Check what we read", { timeout: 20000 });
const op = await main();
check("opened draft shows its place and text", op.includes("of 1: scanned.pdf") && op.includes("SCAN/2026/0001"));
check("original file available from a saved draft", await page.getByRole("button", { name: "Original file" }).count() === 1);
await page.getByRole("button", { name: "Back to Drafts" }).click(); await page.waitForTimeout(200);
await page.locator("tr", { hasText: "scanned.pdf" }).getByRole("button", { name: "Delete" }).click();
await page.getByRole("button", { name: "Delete", exact: true }).last().click(); await page.waitForTimeout(800);
check("a draft can be deleted", !book.inbox.some((x) => x.fileName === "scanned.pdf"));
// Add a policy whose number is already in the register: refused, with a link to it.
await page.locator(".sb-cta").click();
await page.setInputFiles("#ap-file", "pdfs/policy-label.pdf");
await page.waitForSelector("text=Check what we read", { timeout: 30000 });
await page.getByRole("button", { name: "Next: check the figures" }).click(); await page.waitForTimeout(400);
check("duplicate policy number is stopped", (await main()).includes("already in your register"));
await page.fill("#rv-share", "70"); await page.fill("#rv-coBrokerShare", "60"); await page.waitForTimeout(100);
check("shares over 100% are refused", (await main()).includes("cannot be more than 100%"));
await page.fill("#rv-share", ""); await page.fill("#rv-coBrokerShare", "");
await page.fill("#rv-sumInsured", "15000000"); await page.waitForTimeout(80);
check("sum insured shows Indian commas while typing", (await page.inputValue("#rv-sumInsured")) === "1,50,00,000");
check("payment can be recorded with the policy", (await page.locator("#rv-paid-full").count()) === 1);
await page.check("#rv-noend"); await page.waitForTimeout(80);
check("no fixed end date clears the end date", (await page.inputValue("#rv-riskEnd")) === "");
await page.getByRole("button", { name: "Cancel" }).first().click(); await page.waitForTimeout(150);
const disc = page.getByRole("button", { name: "Discard" }); if (await disc.count()) await disc.click();
// Old books with text inside are moved out on the next save, and a backup holds everything.
const before = largestPut;
check("saves stay small", before < 60000, `largest save ${before} bytes`);
check("no page errors", errs.length === 0, errs.join("; ").slice(0, 200));
await b.close(); srv.close();
console.log(fails ? `${fails} FAILED` : "ALL PASSED"); process.exit(fails ? 1 : 0);
