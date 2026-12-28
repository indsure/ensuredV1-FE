// Deleting an unconfirmed renewal year, from the Renewals tab and from the draft year's Overview (demo data).
import { createRequire } from "node:module";
const require = createRequire(new URL("../../../package.json", import.meta.url));
const { chromium } = require("playwright");
let fails = 0; const check = (n, ok, x = "") => { console.log(`${ok ? "PASS" : "FAIL"} ${n}${x ? " :: " + x : ""}`); if (!ok) fails++; };
const b = await chromium.launch(); const page = await (await b.newContext({ viewport: { width: 1440, height: 1000 } })).newPage();
const errs = []; page.on("pageerror", (e) => errs.push(e.message));
await page.goto(process.argv[2] || "http://localhost:5512/corporate?demo"); await page.waitForSelector(".sidenav");
await page.selectOption("#role", "ops"); await page.waitForTimeout(200);
const main = () => page.locator("main").innerText();
const openFire = async () => { await page.locator(".sidenav").getByRole("button", { name: "Policy register", exact: true }).click(); await page.waitForTimeout(250); await page.locator("table.register tbody tr", { hasText: "Standard Fire" }).first().click(); await page.waitForTimeout(400); };
const startDraft = async () => {
  await page.getByRole("tab", { name: /Renewals/ }).click(); await page.waitForTimeout(150);
  await page.getByRole("button", { name: "Renew with a sample document" }).click(); await page.waitForTimeout(200);
  await page.getByRole("button", { name: "Save as draft" }).click(); await page.waitForTimeout(250);
};
const years = async () => (await page.locator(".termsel").innerText()).replace(/\s+/g, " ");

// From the Renewals tab
await openFire();
const before = await years();
await startDraft();
check("a draft year 2 exists", (await main()).includes("renewal draft (year 2) is in progress"));
await page.getByRole("button", { name: "Delete draft year" }).click();
check("delete asks first and says year 1 is not affected", (await main()).includes("Delete the unconfirmed year 2") && (await main()).includes("Year 1 is not affected"));
await page.locator(".askfirst").getByRole("button", { name: "Delete draft year", exact: true }).click(); await page.waitForTimeout(300);
check("the draft year is gone and year 1 is as it was", !(await main()).includes("renewal draft (year 2)") && (await years()) === before, await years());
check("renewal can start again", (await page.getByRole("button", { name: "Renew with a sample document" }).count()) === 1);

// From the draft year's Overview
await startDraft();
await page.locator(".termsel").getByRole("button", { name: /^Year 2\b/ }).first().click(); await page.waitForTimeout(300);
await page.getByRole("tab", { name: "Overview" }).click(); await page.waitForTimeout(200);
check("the draft year's Overview offers Delete draft year", (await page.getByRole("button", { name: "Delete draft year" }).count()) === 1);
await page.getByRole("button", { name: "Delete draft year" }).click();
await page.locator(".askfirst").getByRole("button", { name: "Delete draft year", exact: true }).click(); await page.waitForTimeout(400);
check("after deleting, year 1 is shown", (await years()) === before, await years());
await page.getByRole("tab", { name: /Documents/ }).click(); await page.waitForTimeout(200);
check("the renewal document stays on the policy", (await main()).includes("Renewal schedule"));
await page.getByRole("tab", { name: "History" }).click().catch(() => {}); await page.waitForTimeout(200);
check("the delete is in the history", (await main()).includes("Renewal draft discarded"));

// A confirmed first year never offers it
await page.getByRole("tab", { name: "Overview" }).click(); await page.waitForTimeout(150);
check("a confirmed year offers no Delete draft year", (await page.getByRole("button", { name: "Delete draft year" }).count()) === 0);
check("no page errors", !errs.length, errs.join("; "));
await b.close(); console.log(fails ? `${fails} FAILED` : "ALL PASSED"); process.exit(fails ? 1 : 0);
