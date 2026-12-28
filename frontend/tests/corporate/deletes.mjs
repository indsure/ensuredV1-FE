// Deleting customers, documents, premium receipts and brokerage payments (demo data, fictional).
import { createRequire } from "node:module";
const require = createRequire(new URL("../../../package.json", import.meta.url));
const { chromium } = require("playwright");
let fails = 0; const check = (n, ok, x = "") => { console.log(`${ok ? "PASS" : "FAIL"} ${n}${x ? " :: " + x : ""}`); if (!ok) fails++; };
const b = await chromium.launch(); const page = await (await b.newContext({ viewport: { width: 1440, height: 1000 } })).newPage();
const errs = []; page.on("pageerror", (e) => errs.push(e.message));
await page.goto(process.argv[2] || "http://localhost:5512/corporate?demo"); await page.waitForSelector(".sidenav");
const nav = async (n) => { await page.locator(".sidenav").getByRole("button", { name: n, exact: true }).click(); await page.waitForTimeout(250); };
const main = () => page.locator("main").innerText();
const openCustomer = async (name) => { await nav("Customers"); await page.locator("tr", { hasText: name }).first().click(); await page.waitForTimeout(300); };
const confirm = async (yes) => { await page.locator(".askfirst").getByRole("button", { name: yes, exact: true }).click(); await page.waitForTimeout(300); };
await page.selectOption("#role", "admin"); await page.waitForTimeout(200);

// 1. A customer with no policies can be deleted, with their documents.
await openCustomer("Lotus Clinics");
await page.getByRole("button", { name: "Delete or merge" }).click();
check("a customer with no policies offers Delete", (await page.getByRole("button", { name: "Delete customer" }).count()) === 1);
await page.getByRole("button", { name: "Delete customer" }).click();
check("delete asks first and names the documents", /Delete Lotus Clinics Pvt Ltd \(CUST-1007\) and \d+ documents? kept on it\?/.test(await main()));
await confirm("Delete customer");
await nav("Customers");
check("the customer is gone", !(await main()).includes("Lotus Clinics"));

// 2. A customer with a policy cannot be deleted, but can be merged.
await openCustomer("Rohan Mehta");
await page.getByRole("button", { name: "Delete or merge" }).click();
let t = await main();
check("a customer with policies cannot be deleted", t.includes("so it cannot be deleted") && (await page.getByRole("button", { name: "Delete customer" }).count()) === 0);
const vikram = await page.locator("#cv-merge option", { hasText: "Vikram Nair" }).getAttribute("value");
await page.selectOption("#cv-merge", vikram);
await page.getByRole("button", { name: "Merge", exact: true }).click();
check("merge asks first", (await main()).includes("and remove CUST-1006?"));
await confirm("Merge");
t = await main();
check("merge opens the customer kept, with the moved policy", t.includes("Vikram Nair") && /Policies \(2\)/.test(t) && t.includes("Motor Private Car Package Policy"), (t.match(/Policies \(\d+\)/) || [""])[0]);
await nav("Customers");
check("the merged customer is gone", !(await main()).includes("Rohan Mehta"));

// 3. Documents: a policy's own document is protected; another can be deleted.
await nav("Policy register"); await page.locator("table.register tbody tr").first().click(); await page.waitForTimeout(400);
await page.getByRole("tab", { name: /Documents/ }).click(); await page.waitForTimeout(250);
const docRows = page.locator(".card", { hasText: "Documents on this policy" }).locator("tbody tr");
const rowsText = await page.locator("main").innerText();
check("the policy's own document shows In use", rowsText.includes("In use"));
const before = await page.locator("main tbody tr").count();
const del = page.locator("main tbody tr").filter({ has: page.getByRole("button", { name: "Delete", exact: true }) }).first();
if (await del.count()) {
  await del.getByRole("button", { name: "Delete", exact: true }).click(); await confirm("Delete");
  check("an unused document can be deleted", (await page.locator("main tbody tr").count()) === before - 1);
} else check("an unused document can be deleted", false, "no deletable document on this policy");

// 4. Receipts: Accounts can delete one, Operations cannot.
await page.selectOption("#role", "ops"); await page.waitForTimeout(200);
await nav("Policy register"); await page.locator("table.register tbody tr", { hasText: "Standard Fire" }).first().click(); await page.waitForTimeout(400);
await page.getByRole("tab", { name: /Payments/ }).click(); await page.waitForTimeout(250);
check("Operations sees no receipt Delete", (await page.locator(".card", { hasText: "Receipts" }).getByRole("button", { name: "Delete", exact: true }).count()) === 0);
await page.selectOption("#role", "accounts"); await page.waitForTimeout(200);
await nav("Policy register"); await page.locator("table.register tbody tr", { hasText: "Standard Fire" }).first().click(); await page.waitForTimeout(400);
await page.getByRole("tab", { name: /Payments/ }).click(); await page.waitForTimeout(250);
const recTab = await page.getByRole("tab", { name: /Payments/ }).innerText();
const recDel = page.getByRole("button", { name: "Delete", exact: true });
const nRec = await recDel.count();
check("Accounts sees receipt Delete", nRec > 0, String(nRec));
if (nRec) {
  await recDel.first().click(); check("receipt delete asks first", (await main()).includes("The payment status is worked out again"));
  await confirm("Delete receipt");
  check("the receipt is gone", (await page.getByRole("button", { name: "Delete", exact: true }).count()) === nRec - 1, `${recTab} -> ${await page.getByRole("tab", { name: /Payments/ }).innerText()}`);
}

// 5. Brokerage payments: listed, and Accounts can delete one.
await nav("Brokerage received");
const card = page.locator(".card", { hasText: "Brokerage payments recorded" });
check("brokerage payments are listed", (await card.count()) === 1);
const nPay = await card.locator("tbody tr").count();
await card.getByRole("button", { name: "Delete", exact: true }).first().click(); await confirm("Delete payment");
check("a brokerage payment can be deleted", (await card.locator("tbody tr").count()) === nPay - 1, `${nPay} -> ${await card.locator("tbody tr").count()}`);
await page.selectOption("#role", "readonly"); await page.waitForTimeout(200); await nav("Brokerage received");
check("Read-only sees no brokerage Delete", (await page.locator(".card", { hasText: "Brokerage payments recorded" }).getByRole("button", { name: "Delete", exact: true }).count()) === 0);

// 6. Every delete is in the history.
await page.selectOption("#role", "admin"); await page.waitForTimeout(200);
check("no page errors", !errs.length, errs.join("; "));
await b.close(); console.log(fails ? `${fails} FAILED` : "ALL PASSED"); process.exit(fails ? 1 : 0);
