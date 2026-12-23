// Clicks through the whole portal on its made-up demo records.
import { createRequire } from "node:module";
const require = createRequire(new URL("../../../package.json", import.meta.url));
const { chromium } = require("playwright");
import fs from "node:fs";

const url = process.env.APP_URL || "http://localhost:5512/corporate?demo";
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1366, height: 900 } });
const errors = [];
page.on("pageerror", (e) => errors.push("pageerror: " + e.message));
page.on("console", (m) => m.type() === "error" && errors.push("console: " + m.text()));
const results = [];
const check = (name, ok, extra = "") => { results.push(`${ok ? "PASS" : "FAIL"} ${name}${extra ? " :: " + extra : ""}`); };
const nav = async (label) => { const m = page.locator(".mtop-btn"); if (await m.isVisible()) { await m.click(); await page.waitForTimeout(300); } await page.locator(".sidenav").getByRole("button", { name: label, exact: true }).click(); await page.waitForTimeout(250); };
const text = () => page.locator("main").innerText();
const shot = async () => {};

await page.goto(url);
await page.evaluate(() => localStorage.clear());
await page.reload();
await page.waitForSelector(".sidebar");
check("loads Today", (await text()).includes("Drafts to finish"));
await page.waitForFunction(() => true);
check("draft listed with missing fields", (await text()).includes("Missing:"));
check("overdue instalments empty state or list", (await text()).includes("Instalments overdue"));
await shot("1-today");

// Flow 1: new business with clean fixture, confirm
await nav("New business");
await page.getByRole("button", { name: "Next" }).click();
check("step1 validation", (await text()).includes("Choose or create a customer"));
await page.fill("#nb-q", "Konkan");
await page.locator(".choice", { hasText: "Konkan Bulk Carriers" }).click();
await page.getByRole("button", { name: "Next" }).click();
check("team prefilled CSE", (await page.inputValue("#nb-cse")) === "Meera Joshi (CSC014)");
await page.fill("#nb-rm", "sanj");
check("RM search by name filters list", (await page.locator("#nb-rm-list li").allInnerTexts()).join("|") === "Sanjay Menon (RM11)");
await page.keyboard.press("ArrowDown"); await page.keyboard.press("Enter");
check("RM picked by keyboard", (await page.inputValue("#nb-rm")) === "Sanjay Menon (RM11)");
await page.fill("#nb-cse", "csc022");
await page.locator("#nb-cse-list li", { hasText: "Arun Pillai" }).click();
check("CSE search by code", (await page.inputValue("#nb-cse")) === "Arun Pillai (CSC022)");
await page.fill("#nb-cse", "zzz");
check("CSE no-match message", (await page.locator(".spick-none").innerText()).includes("No CSC matches"));
await page.keyboard.press("Escape");
check("Escape restores selection", (await page.inputValue("#nb-cse")) === "Arun Pillai (CSC022)");
await page.fill("#nb-rm", ""); await page.locator("h2").first().click();
check("RM cleared to not assigned", (await page.inputValue("#nb-rm")) === "");
await page.fill("#nb-cse", "meera"); await page.locator("h2").first().click();
check("single match auto-picks on leave", (await page.inputValue("#nb-cse")) === "Meera Joshi (CSC014)");
await page.getByRole("button", { name: "Next" }).click();
await page.getByRole("button", { name: "Next" }).click();
check("insurer validation", (await text()).includes("Choose the insurer"));
await page.selectOption("#nb-ins", "INS2");
await page.selectOption("#nb-br", "BR3");
check("branch autofill city", (await page.inputValue("#nb-city")) === "Mumbai");
await page.getByRole("button", { name: "Next" }).click();
await page.selectOption("#nb-dept", "Marine");
await page.selectOption("#nb-type", "Marine Hull & Machinery");
await page.selectOption("#nb-vm", "Individual vessel");
await page.getByRole("button", { name: "Next" }).click();
await page.locator(".choice", { hasText: "MV Konkan Star" }).click();
await page.getByRole("button", { name: "Read document and review" }).click();
check("review shows preset brokerage", (await text()).includes("9.5%"));
await shot("2-review");
await page.getByRole("button", { name: "Confirm record" }).click();
const blk = await text();
check("confirm blocked until renewable + brokerage + low conf", blk.includes("Cannot confirm yet") && blk.includes("Is renewable is missing") && blk.includes("brokerage confirmation"));
await page.selectOption("#rv-renewable", "Yes");
await page.fill("#rv-bookDate", "2026-10-30");
await page.check("#rv-brok-ok");
await page.getByRole("button", { name: "This is right" }).first().click();
await page.getByRole("button", { name: "Confirm record" }).click();
await page.waitForTimeout(200);
const pv = await text();
check("new policy confirmed opens policy", pv.includes("CGA/HM/2026/2291") && pv.includes("Scheduled"), pv.slice(0, 80));
check("cover scheduled not active", pv.includes("Scheduled"));

// customer form: CSE required, searchable
await nav("Customers");
await page.getByRole("button", { name: "Add customer" }).click();
await page.fill("#cf-name", "Harbour Test Traders"); await page.fill("#cf-city", "Kochi");
await page.getByRole("button", { name: "Create customer" }).click();
check("customer form requires CSE", (await text()).includes("A CSC must be assigned"));
await page.fill("#cf-cse", "arun"); await page.keyboard.press("ArrowDown"); await page.keyboard.press("Enter");
await page.getByRole("button", { name: "Create customer" }).click();
await page.waitForTimeout(150);
check("customer created with searched CSE", (await text()).includes("Arun Pillai (CSC022)"));
await shot("7-customer");

// customer details read from a PDF, then the same PDF carried into new business
const attachC = async (sel, file) => {
  await page.setInputFiles(sel, `pdfs/${file}`);
  await page.waitForFunction((s) => { const el = document.querySelector(s); if (!el) return true; return /found|no readable|can be read|could not/i.test(el.closest(".attach").innerText) && !/Reading page|Opening/.test(el.closest(".attach").innerText); }, sel, { timeout: 30000 });
};
await nav("Customers");
await page.getByRole("button", { name: "Add customer" }).click();
await attachC("#cf-file", "policy-table.pdf");
const cv = async (id) => page.inputValue(id);
check("customer name read from PDF", (await cv("#cf-name")) === "Seabird Lines Pvt Ltd");
check("customer address, city, GSTIN, email, phone read", (await cv("#cf-addr")).startsWith("3rd Floor, Port House") && (await cv("#cf-city")) === "Mumbai" && (await cv("#cf-gst")) === "27AAACS0000A1Z5" && (await cv("#cf-email")) === "accounts@seabird.example" && (await cv("#cf-phone")).includes("98200"));
check("state filled from the city read", (await cv("#cf-state")) === "Maharashtra");
check("customer form asks for CSE only", (await page.locator(".askpanel").innerText()).includes("Please enter: CSC."));
check("source tag on read field", (await text()).includes("From the PDF, line"));
await page.fill("#cf-cse", "meera"); await page.waitForTimeout(200); await page.keyboard.press("ArrowDown"); await page.keyboard.press("Enter");
await page.getByRole("button", { name: "Create customer and add this policy" }).click();
await page.waitForTimeout(200);
check("goes to new business with that customer", (await text()).includes("Who looks after Seabird Lines Pvt Ltd"));
await page.getByRole("button", { name: "Next" }).click();
await page.selectOption("#nb-ins", "INS2"); await page.selectOption("#nb-br", "BR3");
await page.getByRole("button", { name: "Next" }).click();
await page.selectOption("#nb-dept", "Marine"); await page.selectOption("#nb-type", "Marine Hull & Machinery");
await page.getByRole("button", { name: "Next" }).click();
check("policy PDF already attached at step 5", (await page.locator(".attach").innerText()).includes("policy-table.pdf: found 12 fields"));
await page.getByRole("button", { name: "Read document and review" }).click();
check("same PDF fills the policy review", (await page.inputValue("#rv-policyNo")) === "CGA/HM/2026/3310");
check("insured on PDF matches the customer", (await text()).includes("Matches the customer"));
check("customer name labelled as insured", (await page.locator("main").innerText()).includes("Insured:"));
await page.getByRole("button", { name: "Cancel", exact: true }).click();
// existing customer found on the PDF: offer to use it, insurer contact details not taken
await nav("Today"); await nav("New business");
await page.getByRole("button", { name: "Create a new customer" }).click();
await attachC("#cf-file", "policy-label.pdf");
check("insurer care email and GSTIN not used", (await cv("#cf-email")) === "" && (await cv("#cf-gst")) === "" && (await cv("#cf-addr")).startsWith("12 Harbour Road"));
await page.fill("#cf-city", "Kochi"); await page.fill("#cf-cse", "arun"); await page.keyboard.press("ArrowDown"); await page.keyboard.press("Enter");
await page.getByRole("button", { name: "Create customer", exact: true }).click();
check("duplicate customer caught", (await text()).includes("Already exists as"));
await page.getByRole("button", { name: /^Use CUST-/ }).click();
check("uses existing customer and keeps PDF", (await text()).includes("Who looks after Harbour Test Traders"));
// dark mode primary button is readable
await page.emulateMedia({ colorScheme: "dark" });
const look = await page.evaluate(() => ({ bg: getComputedStyle(document.querySelector(".ic-root") || document.body).backgroundColor, btn: getComputedStyle(document.querySelector(".btn-primary")).color, side: getComputedStyle(document.querySelector(".sidebar")).backgroundColor }));
check("stays in IndSure light look under a dark system setting", look.bg === "rgb(250, 250, 248)" && look.btn === "rgb(255, 255, 255)" && look.side === "rgb(11, 17, 32)", JSON.stringify(look));
await page.emulateMedia({ colorScheme: "light" });
await nav("Today");

// Flow 1b: poor scan saved as draft
await nav("New business");
await page.locator(".choice", { hasText: "Riverbend" }).click();
for (let i = 0; i < 1; i++) await page.getByRole("button", { name: "Next" }).click();
await page.getByRole("button", { name: "Next" }).click();
await page.selectOption("#nb-ins", "INS3"); await page.selectOption("#nb-br", "BR5");
await page.getByRole("button", { name: "Next" }).click();
await page.selectOption("#nb-dept", "Fire"); await page.selectOption("#nb-type", "Standard Fire and Special Perils");
await page.getByRole("button", { name: "Next" }).click();
await page.locator(".choice", { hasText: "faint scan" }).click();
await page.getByRole("button", { name: "Read document and review" }).click();
check("poor scan asks for missing", (await text()).includes("Please enter these"));
await page.fill("#rv-grossPremium", "abc");
check("money box refuses letters", (await page.inputValue("#rv-grossPremium").then((x) => x.replace(/,/g, ""))) === "");
await page.fill("#rv-grossPremium", "54000");
await page.getByRole("button", { name: "Save as draft" }).click();
await page.waitForTimeout(200);
try { check("draft saved shows Draft", (await page.locator(".statepills").innerText({ timeout: 5000 })).includes("Draft")); } catch (e) { console.log("ERRS", errors, page.url(), await page.locator(".statepills").count(), (await page.locator("body").innerText()).slice(0, 400)); throw e; }

// Flow 2: endorsement on fire policy (P5) premium only
await nav("Policy register");
await page.locator("tr", { hasText: "NGI/FIRE/2025/0812" }).first().click();
await page.getByRole("tab", { name: /Endorsements/ }).click();
await page.getByRole("button", { name: /premium revision/ }).click();
await page.getByRole("button", { name: "Confirm endorsement" }).click();
check("endorsement requires a tick", (await text()).includes("Tick at least one field"));
await page.check("#en-grossPremium"); await page.check("#en-gst"); await page.check("#en-netPremium");
check("same-value fields disabled", await page.isDisabled("#en-sumInsured"));
await page.getByRole("button", { name: "Confirm endorsement" }).click();
await page.waitForTimeout(150);
const en = await text();
check("END-02 recorded, issue date untouched", en.includes("END-02") && en.includes("Read but not changed: Sum insured"));
await page.getByRole("tab", { name: "Overview" }).click();
check("issue date unchanged after endorsement", (await text()).includes("27/11/2025"));
await shot("3-endorsement");

// Flow 5: renewal of the fire policy
await page.getByRole("tab", { name: /Renewals/ }).click();
await page.getByRole("button", { name: "Renew with a sample document" }).click();
await page.waitForTimeout(150);
check("renewal review opened", (await text()).includes("Renewal review"));
await page.getByRole("button", { name: "Save as draft" }).click();
await page.waitForTimeout(150);
check("old term still Open while draft", (await text()).includes("renewal draft (year 2) is in progress"));
await page.getByRole("button", { name: "Continue renewal review" }).click();
await page.fill("#rv-gst", "40824");
await page.fill("#rv-issueDate", "2026-10-30");
await page.fill("#rv-bookDate", "2026-10-30");
await page.fill("#rv-gstPct", "18");
const stampBefore = await page.inputValue("#rv-stampDuty").then((x) => x.replace(/,/g, ""));
await page.fill("#rv-stampDuty", "820"); await page.waitForTimeout(100);
const gst0 = +(await page.inputValue("#rv-grossPremium").then((x) => x.replace(/,/g, ""))) + +(await page.inputValue("#rv-gst").then((x) => x.replace(/,/g, "")));
await page.getByRole("button", { name: /Gross \+ GST \+ stamp duty/ }).click(); await page.waitForTimeout(100);
check("stamp duty sum offered", Math.abs(+(await page.inputValue("#rv-netPremium").then((x) => x.replace(/,/g, ""))) - (gst0 + 820)) < 0.01);
await page.getByRole("button", { name: /Gross \+ GST only/ }).click(); await page.waitForTimeout(100);
check("gross + GST only also offered", Math.abs(+(await page.inputValue("#rv-netPremium").then((x) => x.replace(/,/g, ""))) - gst0) < 0.01);
await page.fill("#rv-stampDuty", stampBefore); await page.waitForTimeout(100);
await page.getByRole("button", { name: "Work out net premium" }).click();
await page.selectOption("#rv-renewable", "Yes");
await page.check("#rv-brok-ok");
{ const ck = page.getByRole("button", { name: "This is right" }); while (await ck.count()) await ck.first().click(); }
// The GST typed above is not 18% of this gross, so the cross-check holds Confirm until someone confirms it.
check("figures that do not add up hold the renewal", (await page.locator("[data-issue]").count()) > 0);
{ const ok = page.getByRole("button", { name: "The policy says this" }); while (await ok.count()) await ok.first().click(); }
await page.getByRole("button", { name: "Confirm renewal" }).click();
await page.waitForTimeout(200);
const rn = await text();
check("renewal confirmed linked", rn.includes("Year 2") && rn.includes("Outcome: Renewed"), rn.slice(0, 200));
await shot("4-renewal");

// Flow 3: P&I payments, late receipt
await nav("Policy register");
await page.locator("tr", { hasText: "CGA/PI/2026/0457" }).click();
await page.getByRole("tab", { name: /Payments/ }).click();
const pay = await text();
check("late paid instalment shown", pay.includes("Paid late"));
check("upcoming unpaid instalment", pay.includes("Upcoming"));
await page.getByRole("button", { name: "Record receipt" }).click();
await page.fill("#rc-date", "2026-12-02");
check("late receipt hint keeps both dates", (await text()).includes("Both dates are kept"));
await page.fill("#rc-amt", "0");
await page.getByRole("button", { name: "Save receipt" }).click();
check("receipt amount validation", (await text()).includes("Enter an amount more than 0"));
await page.fill("#rc-amt", "14160");
await page.getByRole("button", { name: "Save receipt" }).click();
await page.waitForTimeout(150);
const pay2 = await text();
check("instalment 4 paid late, due date preserved", pay2.includes("20/11/2026") && pay2.includes("02/12/2026"));

// Flow 4: fleet change
await page.getByRole("tab", { name: "Marine" }).click();
await page.getByRole("button", { name: "Record fleet change" }).click();
await page.getByRole("button", { name: "Review change" }).click();
check("fleet validation", (await text()).includes("Enter the vessel name"));
await page.fill("#fl-name", "MV Konkan Pride");
await page.getByRole("button", { name: "Review change" }).click();
check("duplicate vessel blocked", (await text()).includes("already on the schedule"));
await page.fill("#fl-name", "MV Konkan Dawn"); await page.fill("#fl-padj", "3500"); await page.fill("#fl-badj", "280");
await page.getByRole("button", { name: "Review change" }).click();
await page.getByRole("button", { name: "Confirm fleet change" }).click();
await page.waitForTimeout(150);
const fl = await text();
check("schedule v3 current, v1/v2 kept", fl.includes("Version 3") && fl.includes("Version 1") && fl.includes("Earlier, kept"));

// Cargo declarations, checked against the open policy's conditions
await nav("Policy register");
await page.locator("tr", { hasText: "NGI/MOP/2026/1460" }).click();
await page.getByRole("tab", { name: "Marine" }).click();
check("open policy balance 22.5%", (await text()).includes("22.5% of sum insured left"));
check("old declarations marked as entered before checks", (await text()).includes("Entered before checks"));
const declare = async (o) => {
  await page.getByRole("button", { name: "Add declaration" }).click();
  for (const [k, v] of Object.entries(o)) { const el = page.locator(`#dc-${k}`); if ((await el.evaluate((e) => e.tagName)) === "SELECT") await el.selectOption(v); else await el.fill(v); }
};
// 1. Clean shipment: right goods, containerised, sizes given, route given, no war zone.
await declare({ interest: "Sesame seeds in 50 kg bags", sailingDate: "2026-11-05", currency: "INR", invoiceValue: "5000000", originPlace: "Nhava Sheva", destinationPlace: "Rotterdam", destinationCountry: "Netherlands", routing: "Cape of Good Hope", containerised: "Yes", lengthM: "1", widthM: "1", heightM: "1", heaviestMT: "1", vessel: "MV Demo Harmony" });
const v1 = await page.locator(".verdict").innerText();
check("valuation is invoice + 10%", v1.includes("₹55,00,000") && v1.includes("Plus 10%"));
check("clean shipment clears", v1.includes("Clear to declare"));
check("excess minimum applies", v1.includes("₹27,500"));
await page.getByRole("button", { name: "Save declaration" }).click(); await page.waitForTimeout(150);
check("cleared declaration saved, draws down balance", (await text()).includes("D-004") && (await text()).includes("17% of sum insured left"));
// 2. GCC port without buy-back proof: action needed, with the amount.
await declare({ interest: "Basmati rice", sailingDate: "2026-11-06", currency: "INR", invoiceValue: "2000000", originPlace: "Mundra", destinationPlace: "Jebel Ali", destinationCountry: "UAE", routing: "Arabian Sea", containerised: "Yes", lengthM: "1", widthM: "1", heightM: "1", heaviestMT: "1" });
const v2 = await page.locator(".verdict").innerText();
check("GCC war buy-back flagged with amount", v2.includes("Action needed before the cargo leaves") && v2.includes("Gulf Cooperation Council") && v2.includes("₹550"));
await page.selectOption("#dc-warPaid", "Yes");
check("buy-back paid clears the action", (await page.locator(".verdict").innerText()).includes("bought back"));
await page.getByRole("button", { name: "Cancel", exact: true }).last().click();
// 3. Wrong goods and a sanctioned port: void, saved only as held back, balance untouched.
await declare({ interest: "Steel coils", sailingDate: "2026-11-07", currency: "INR", invoiceValue: "1000000", originPlace: "Kandla", destinationPlace: "Bandar Abbas", destinationCountry: "Iran", routing: "Arabian Sea" });
const v3 = await page.locator(".verdict").innerText();
check("void: goods outside interest and sanctioned country", v3.includes("Would be void") && v3.includes("outside the insured interest") && v3.includes("Sanctioned country"));
check("void save button says held back", (await page.getByRole("button", { name: "Save as held back" }).count()) === 1);
await page.getByRole("button", { name: "Save as held back" }).click(); await page.waitForTimeout(150);
const held = await text();
check("held back does not use the balance", held.includes("Held back") && held.includes("17% of sum insured left") && held.includes("1 held back"));
// 4. Over the remaining sum insured: void.
await declare({ interest: "Rice", sailingDate: "2026-11-08", currency: "INR", invoiceValue: "30000000", originPlace: "Nhava Sheva", destinationPlace: "Colombo", routing: "Arabian Sea" });
check("over the remaining sum insured is caught", (await page.locator(".verdict").innerText()).includes("Sum insured would run out"));
await page.getByRole("button", { name: "Cancel", exact: true }).last().click();
// Reason note and carrier notice.
await page.locator("tr", { hasText: "Steel coils" }).getByRole("button", { name: "Reason note" }).click();
const note = await page.locator(".docbox").inputValue();
check("reason note quotes the conditions", note.includes("WHY THIS HAS NOT BEEN DECLARED") && note.includes("Policy condition:") && note.includes("Iran"));
check("reason note has no real names", !/tata|mankad/i.test(note));
await page.getByRole("button", { name: "Close" }).click();
await page.locator("tr", { hasText: "Sesame seeds" }).getByRole("button", { name: "Carrier notice" }).click();
await page.getByRole("button", { name: "Draft the notice" }).click();
check("carrier notice validates", (await page.locator(".modal").innerText()).includes("Enter the carrier"));
await page.fill("#cn-carrier", "Demo Container Line"); await page.fill("#cn-del", "2026-10-20"); await page.fill("#cn-disc", "2026-10-21"); await page.fill("#cn-loss", "250000"); await page.fill("#cn-dmg", "water damage to 30 bags");
check("late notice warned", (await page.locator(".modal").innerText()).includes("three-day window has passed"));
await page.getByRole("button", { name: "Draft the notice" }).click();
check("carrier notice drafted", (await page.locator(".docbox").inputValue()).includes("NOTICE OF CLAIM AND NOTICE HOLDING YOU LIABLE"));
const [noticeDl] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Download .txt" }).click()]);
check("carrier notice downloads", noticeDl.suggestedFilename() === "D-004-carrier-notice.txt");
await page.getByRole("button", { name: "Close" }).click();

// Add a policy, PDF first
await nav("Today");
await page.locator(".sb-cta").click();
await page.setInputFiles("#ap-file", "pdfs/policy-riverbend.pdf");
await page.waitForSelector("text=Check what we read", { timeout: 30000 });
check("existing insured matched", (await page.locator("#ap-cust").inputValue()) === "C3" && (await text()).includes("Already one of your customers"));
check("insurer and branch read", (await page.locator("#ap-ins").inputValue()) === "INS3" && (await page.locator("#ap-br").inputValue()) === "BR5");
check("policy type suggested", (await page.locator("#ap-type").inputValue()) === "Standard Fire and Special Perils");
check("CSE taken from customer", (await page.locator("#ap-cse").inputValue()).includes("Meera"));
check("nothing left to fill", (await text()).includes("Ready"));
await page.getByRole("button", { name: "Next: check the figures" }).click();
check("review opens with values", (await page.inputValue("#rv-policyNo")) === "NGI/FIRE/2026/5502");
check("insured matches on review", (await text()).includes("Matches the customer"));
await page.getByRole("button", { name: "Cancel", exact: true }).first().click();
await page.getByRole("button", { name: "Start again" }).click(); await page.getByRole("button", { name: "Clear", exact: true }).click();
await page.setInputFiles("#ap-file", "pdfs/policy-newco.pdf");
await page.waitForSelector("text=Check what we read", { timeout: 30000 });
check("unknown insured becomes new customer", (await page.locator("#ap-cust").inputValue()) === "NEW" && (await page.inputValue("#ap-nname")) === "Lakeview Agro Foods" && (await text()).includes("It will be added"));
check("city read from address", (await page.inputValue("#ap-n-city")) === "Nashik");
check("state and country filled from city", (await page.inputValue("#ap-n-state")) === "Maharashtra" && (await page.inputValue("#ap-n-country")) === "India");
await page.getByRole("button", { name: "Next: check the figures" }).click();
check("asks for CSE before continuing", (await text()).includes("Assign a CSC"));
await page.fill("#ap-cse", "meera"); await page.locator("#ap-cse-list li").first().click();
await page.getByRole("button", { name: "Next: check the figures" }).click();
await page.selectOption("#ask-renewable", "Yes");
await page.check("#rv-brok-ok");
{ const ck = page.getByRole("button", { name: "This is right" }); while (await ck.count()) await ck.first().click(); }
await page.getByRole("button", { name: "Confirm record" }).click(); await page.waitForTimeout(200);
const added = await text();
check("PDF-first policy confirmed with new customer", added.includes("NGI/FIRE/2026/6610") && added.includes("Lakeview Agro Foods"));

// Brokerage received vs expected
await page.selectOption("#role", "accounts");
await nav("Brokerage received");
const bk = await text();
check("brokerage short paid shown", bk.includes("Short paid") && bk.includes("₹2,250"));
check("brokerage not received shown", bk.includes("Not received") && bk.includes("USD 2,200"));
await page.locator(".card", { hasText: "Bharat Shield General Insurance" }).getByRole("button", { name: /Draft query email/ }).click();
const q = await page.locator(".docbox").inputValue();
check("one query email lists the short line", q.includes("BSG/EC/2026/0331") && q.includes("₹2,250") && !q.includes("BSG/HM/2026/1182"));
await page.getByRole("button", { name: "Close" }).click();
await page.locator(".card", { hasText: "Bharat Shield General Insurance" }).getByRole("button", { name: "Record payment" }).click();
await page.getByRole("button", { name: "Save payment" }).click();
check("payment needs reference and an amount", (await text()).includes("Enter the payment reference") && (await text()).includes("at least one policy"));
await page.fill("#bp-ref", "BSG/BRK/0915");
check("duplicate reference caught", (await text()).includes("already recorded"));
await page.fill("#bp-ref", "BSG/BRK/1030");
await page.locator("tr", { hasText: "BSG/EC/2026/0331" }).getByRole("button", { name: "Full" }).click();
await page.getByRole("button", { name: "Save payment" }).click(); await page.waitForTimeout(150);
check("short line now paid", (await page.locator("tr", { hasText: "BSG/EC/2026/0331" }).innerText()).includes("Paid"));
await page.selectOption("#bk-st", "Not received");
check("status filter narrows", !(await text()).includes("BSG/EC/2026/0331") && (await text()).includes("CGA/CL/2026/0088"));
await page.selectOption("#role", "readonly");
check("read-only sees brokerage but cannot record", (await page.getByRole("button", { name: "Record payment" }).count()) === 0);
await page.selectOption("#role", "ops");

// Own PDFs: read in the browser, flag what is missing, ask for it
const toStep5 = async (cust, ins, br, dept, type) => {
  await nav("Today"); await nav("New business");
  await page.fill("#nb-q", cust); await page.locator(".choice").first().click();
  await page.getByRole("button", { name: "Next" }).click(); await page.getByRole("button", { name: "Next" }).click();
  await page.selectOption("#nb-ins", ins); await page.selectOption("#nb-br", br);
  await page.getByRole("button", { name: "Next" }).click();
  await page.selectOption("#nb-dept", dept); await page.selectOption("#nb-type", type);
  await page.getByRole("button", { name: "Next" }).click();
};
const attach = async (sel, file) => {
  await page.setInputFiles(sel, `pdfs/${file}`);
  await page.waitForFunction((s) => { const el = document.querySelector(s); if (!el) return true; const a = el.closest(".attach"); const st = a.querySelector("[role=status]:not(.reader), [role=alert]:not(.reader)"); return !!st && !/Reading page|Opening the PDF|page by page/.test(a.innerText) && /found|no readable|could not|password|Only a PDF|cannot be opened/i.test(st.innerText); }, sel, { timeout: 120000 });
  return (await page.locator(sel).count()) ? page.locator(sel).locator("xpath=..").innerText() : text();
};
await toStep5("Riverbend", "INS3", "BR5", "Fire", "Standard Fire and Special Perils");
check("wrong file type refused", (await attach("#nb-file", "not-a-pdf.txt")).includes("Only a PDF or a photo"));
check("text PDF read, 13 fields", (await attach("#nb-file", "policy-label.pdf")).includes("found 13 fields"));
await page.getByRole("button", { name: "Read document and review" }).click();
const own = await text();
check("own PDF values filled", (await page.inputValue("#rv-policyNo")) === "NGI/FIRE/2026/4471" && (await page.inputValue("#rv-riskEnd")) === "30/11/2027" && (await page.inputValue("#rv-gst").then((x) => x.replace(/,/g, ""))) === "9720" && (await page.inputValue("#rv-sumInsured").then((x) => x.replace(/,/g, ""))) === "45000000");
check("own PDF asks only for what is missing", own.includes("Please enter these") && (await page.locator(".askpanel label").evaluateAll((ls) => ls.map((l) => l.textContent.replace("*", "").replace("✓", "").trim()))).join("|") === "Is renewable");
check("booked date starts as the issue date", (await page.inputValue("#rv-bookDate")) === (await page.inputValue("#rv-issueDate")) && (await page.inputValue("#rv-bookDate")) !== "");
check("gross + GST = net read by the figures", (await page.inputValue("#rv-grossPremium").then((x) => x.replace(/,/g, ""))) === "54000" && (await page.inputValue("#rv-netPremium").then((x) => x.replace(/,/g, ""))) === "63720");
await page.check("#rv-brok-net"); await page.waitForTimeout(100);
const onNetText = await text();
await page.uncheck("#rv-brok-net"); await page.waitForTimeout(100);
check("brokerage on gross by default, net when ticked", !(await page.isChecked("#rv-brok-net")) && (!(await page.inputValue("#rv-brokeragePct")) || onNetText.includes("net premium x brokerage %")));
check("insured on PDF differs from customer is flagged", own.includes("Insured on the document is Harbour Test Traders") && own.includes("this record is for Riverbend"));
const old = await page.evaluate(async () => { const x = await import("/src/pages/corporate/lib.js"); const u = x.upgradeBook({ audit: [], terms: [{ values: { netPremium: 100, grossPremium: 118, brokeragePct: 10 } }] }); return [u.terms[0].values.grossPremium, u.terms[0].values.netPremium, x.brokerageOf(u.terms[0].values), x.brokerageOf({ ...u.terms[0].values, brokerageOnNet: true }), u.premiumModel, x.upgradeBook(u) === u]; });
check("old books convert once, brokerage figure unchanged", JSON.stringify(old) === JSON.stringify([100, 118, 10, 11.8, 2, true]));
await page.locator(".rv-row", { has: page.locator("#rv-riskStart") }).locator("button.src").click();
check("source line highlights", (await page.locator(".paper li.hl").innerText()).includes("Period of Insurance"));
await page.selectOption("#ask-renewable", "Yes");
check("ask panel counts entries", (await page.locator(".askpanel .pill").innerText()) === "1 of 1 entered");
await page.check("#rv-brok-ok");
{ const ck = page.getByRole("button", { name: "This is right" }); while (await ck.count()) await ck.first().click(); }
await page.getByRole("button", { name: "Confirm record" }).click();
await page.waitForTimeout(200);
check("own PDF policy confirmed", (await text()).includes("NGI/FIRE/2026/4471") && (await page.locator(".statepills").innerText()).includes("Complete"));
await page.getByRole("button", { name: "View document" }).click();
check("document viewer shows read text, not stored file", (await page.locator(".modal").innerText()).includes("The text we read") && (await page.locator(".modal").innerText()).includes("Policy No: NGI/FIRE/2026/4471"));
await page.fill("#doc-search", "POLICY NO"); await page.waitForTimeout(150);
const ds = await page.locator(".modal").innerText();
check("document search finds, ignoring capitals", (await page.locator(".modal .paper mark").count()) >= 1 && /1 of \d+/.test(ds));
await page.fill("#doc-search", "premium"); await page.waitForTimeout(150);
const dsN = +(await page.locator(".doc-search-count").innerText()).match(/of (\d+)/)[1];
await page.keyboard.press("Enter"); await page.waitForTimeout(100);
check("Enter moves to the next match", dsN < 2 || (await page.locator(".doc-search-count").innerText()).startsWith("2 of"));
check("exactly one current match", (await page.locator(".modal .paper li.hit-on").count()) === 1);
await page.fill("#doc-search", "zzzqqq"); await page.waitForTimeout(100);
check("search says when nothing is found", (await page.locator(".modal").innerText()).includes("Not found"));
await page.getByRole("button", { name: "Close" }).click();
// scanned PDF: nothing read, everything asked for
await toStep5("Lotus", "INS4", "BR7", "Health", "Group Mediclaim Policy");
const scanMsg = await attach("#nb-file", "scanned.pdf");
check("scanned PDF read with OCR", scanMsg.includes("read as a scan") && /found [1-9]/.test(scanMsg));
await page.getByRole("button", { name: "Read document and review" }).click();
check("scan values marked for checking", (await text()).includes("read as a scan") && (await text()).includes("please check") && (await page.locator(".rv-src .src-ok", { hasText: "read clearly" }).count()) === 0);
check("scan policy number read", (await page.locator("main").innerText()).includes("SCAN/2026/0001") || (await page.locator("input").evaluateAll((els) => els.some((e) => e.value === "SCAN/2026/0001"))));
await page.getByRole("button", { name: "Cancel", exact: true }).click();
await toStep5("Lotus", "INS4", "BR7", "Health", "Group Mediclaim Policy");
const photoMsg = await attach("#nb-file", "scanned-photo.png");
check("photo read with OCR", photoMsg.includes("read as a scan") && /found [1-9]/.test(photoMsg));
await page.getByRole("button", { name: "Cancel", exact: true }).click();
// endorsement from own PDF: only ticked fields change
await nav("Policy register");
await page.locator("tr", { hasText: "NGI/FIRE/2026/0812" }).first().click().catch(async () => { await page.locator("tr", { hasText: "Riverbend" }).first().click(); });
await page.locator(".termchip").first().click();
await page.locator(".termchip").last().click();
await page.getByRole("tab", { name: /Endorsements/ }).click();
await attach("#en-file", "policy-label.pdf");
check("endorsement compare from own PDF", (await text()).includes("Review endorsement") && (await page.locator("#en-sumInsured").count()) === 1);
await page.check("#en-sumInsured");
await page.getByRole("button", { name: "Confirm endorsement" }).click();
await page.waitForTimeout(150);
const enOwn = await text();
check("own endorsement changed only sum insured", /Sum insured \/ limit\s+₹18,00,00,000\s+₹4,50,00,000/.test(enOwn) && enOwn.includes("Read but not changed: Policy number"));
// renewal from own PDF
await nav("Policy register");
await page.locator("tr", { hasText: "BSG/HM/2026/1182" }).click();
await page.getByRole("tab", { name: /Renewals/ }).click();
await attach("#rn-file", "policy-table.pdf");
await page.waitForTimeout(150);
check("renewal review from own PDF", (await text()).includes("Renewal review") && (await page.inputValue("#rv-policyNo")) === "CGA/HM/2026/3310" && (await page.inputValue("#rv-stampDuty").then((x) => x.replace(/,/g, ""))) === "0");
await page.selectOption("#ask-renewable", "Yes"); await page.check("#rv-brok-ok");
await page.getByRole("button", { name: "Confirm renewal" }).click();
await page.waitForTimeout(200);
const rnOwn = await text();
check("own-PDF renewal linked", rnOwn.includes("Year 2: CGA/HM/2026/3310") && rnOwn.includes("Outcome: Renewed"));

// Flow 6: accounts report
await page.selectOption("#role", "accounts");
await nav("Business report");
const br = await text();
check("business report totals check passes", br.includes("Check passed"));
check("missing FX rate state shown or not", br.includes("Date basis"));
await page.locator('.radios input').nth(2).check();
const retail = await text();
check("retail filter narrows", retail.includes("Rohan Mehta") && !retail.includes("Konkan Bulk"));
await page.locator('.radios input').nth(0).check();
await page.selectOption("#bf-group", "cse");
check("grouping CSE", (await text()).includes("Subtotal Meera Joshi"));
await page.fill("#bf-rm", "kavita"); await page.locator("#bf-rm-list li", { hasText: "Kavita Rao" }).click();
const byRm = await text();
check("RM filter narrows report", byRm.includes("RM: Kavita Rao") && byRm.includes("Gulf Horizon") && !byRm.includes("Riverbend"));
await page.fill("#bf-rm", ""); await page.locator("h1").click();
check("RM filter cleared", !(await text()).includes("RM: Kavita Rao"));
await page.getByRole("radio", { name: "Print view" }).click();
check("print view letterhead", (await text()).includes("Broker's Business Report"));
await page.getByRole("radio", { name: "CSV file" }).click();
let csv = "";
if (process.env.APP_URL) {
  const [dl] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Download CSV" }).click()]);
  csv = fs.readFileSync(await dl.path(), "utf8").replace(/^﻿/, "");
  check("CSV downloads as a real file " + dl.suggestedFilename(), dl.suggestedFilename().endsWith(".csv") && csv.startsWith("Report,") && csv.includes("Date basis,Business booked date") && csv.includes("CN-0001"));
} else {
  await page.getByRole("button", { name: "Download CSV" }).click();
  await page.waitForSelector(".csvbox");
  csv = await page.inputValue(".csvbox");
  check("CSV fallback has label rows and data", csv.startsWith("Report,") && csv.includes("Date basis,Business booked date") && csv.includes("CN-0001"));
  await page.getByRole("button", { name: "Close" }).click();
}
await page.getByRole("button", { name: "Lock this report" }).click();
await page.getByRole("button", { name: "Lock", exact: true }).click();
await page.selectOption("#role", "admin");
await nav("Exchange rates");
await page.locator("tr", { hasText: "Oct 2026" }).getByRole("button", { name: "Change" }).first().click();
await page.fill("#fx-val", "90");
await page.getByRole("button", { name: "Save rate" }).click();
await nav("Locked reports");
await page.locator("main").getByRole("button", { name: "Open", exact: true }).first().click();
check("snapshot frozen vs live differs", (await text()).includes("This differs from the locked figure"));
await nav("Renewals report");
const rr = await text();
check("renewals report shows lost and renewed", rr.includes("Lost") && rr.includes("Renewed as"));
await nav("Brokerage rates");
await page.getByRole("button", { name: "Confirm" }).first().click();
await page.getByRole("button", { name: "Confirm", exact: true }).last().click();
check("preset v2 confirmed", (await text()).includes("Loads 14%"));
check("decisions page gone", (await page.locator(".sidenav").getByRole("button", { name: "Decisions", exact: true }).count()) === 0);
// Fleet changes count, as their own row, in the month they take effect.
const fleetRows = await page.evaluate(async () => { const x = await import("/src/pages/corporate/lib.js"); const db = { insurers: [{ id: "I", name: "Ins", branches: [] }], team: [], customers: [{ id: "C", code: "C1", name: "Cust", vertical: "Corporate", cse: "" }], policies: [{ id: "P", customerId: "C", insurerId: "I", controlNo: "CN", dept: "Marine", type: "Hull" }], fxRates: [], terms: [{ id: "T", policyId: "P", status: "confirmed", nr: "New", values: { bookDate: "2026-05-01", currency: "INR", grossPremium: 1000, gst: 180, netPremium: 1180, brokeragePct: 10 }, vesselSchedules: [{ version: 2, change: { effDate: "2026-07-10", premiumAdj: 500, brokerageAdj: 40 } }] }] }; const r = x.businessRows(db, { fy: "2026-27", basis: "bookDate", vertical: "ALL" }); return r.rows.map((y) => [y.nr, y.month, y.grossPremium, y.brokerage]); });
check("fleet change in business totals", JSON.stringify(fleetRows) === JSON.stringify([["New", "2026-05", 1000, 100], ["Fleet change", "2026-07", 500, 40]]));
// Instalment table, as printed on a real schedule (figures made up).
const tbl = await page.evaluate(async () => { const x = await import("/src/pages/corporate/extract-extra.js"); return [x.instalmentTable(["INSTALLMENT DETAILS", "Inst. No. Due Date    Installment Premium    GST    Stamp Duty Installment Amount", "1    21/05/2026    1000    180    50    1230", "2    20/08/2026    1000    180    1180", "3 20/11/2026    1000    180    1180", "NOTICE OF LOSS: in the event of loss"]), x.instalmentTable(["Instalment Option No", "Instalment Frequency NA", "Premium 1000"])]; });
check("instalment table read", tbl[0]?.rows.length === 3 && tbl[0].adds && tbl[0].rows[0].stampDuty === 50 && tbl[0].rows[1].stampDuty === 0 && tbl[0].rows[0].due === "2026-05-21" && tbl[0].rows[0].taxPct === 18 && tbl[1] === null);
const totals = await page.evaluate(async () => { const x = await import("/src/pages/corporate/lib.js"); const row = x.instalmentRows({ receipts: [], instalments: [{ no: 1, due: "2026-05-21", amount: 1000, taxPct: 18, stampDuty: 50 }] })[0]; return [row.total, row.tax, row.stampDuty]; });
check("stamp duty counts in the instalment, not as tax", JSON.stringify(totals) === JSON.stringify([1230, 180, 50]));
// Received full payment
await page.selectOption("#role", "admin");
await nav("Policy register");
const regCount = await page.locator("table.register tbody tr").count();
let foundOwing = false;
for (let i = 0; i < regCount && !foundOwing; i++) {
  await nav("Policy register");
  await page.locator("table.register tbody tr").nth(i).click(); await page.waitForTimeout(120);
  const tab = page.getByRole("tab", { name: /Payments/ });
  if (!(await tab.count())) continue;
  await tab.click(); await page.waitForTimeout(120);
  const paid = page.getByRole("button", { name: "Paid in full" }).first();
  if (!(await paid.count())) continue;
  await paid.click(); await page.waitForTimeout(150);
  foundOwing = true;
}
check("full payment tick offered", (await page.locator("#rc-full").count()) === 1);
check("Paid in full opens already ticked", await page.isChecked("#rc-full"));
const fullAmt = await page.inputValue("#rc-amt");
check("full payment fills the outstanding amount", +fullAmt > 0 && (await page.locator("#rc-amt").getAttribute("readonly")) !== null);
await page.getByRole("button", { name: "Save receipt" }).click(); await page.waitForTimeout(150);
const afterFull = await text();
const fullStats = await page.locator(".stats").innerText();
check("full payment clears the term", fullStats.endsWith("Paid") && !fullStats.includes("Unpaid"));
await page.getByRole("button", { name: "Record receipt" }).click();
check("no Paid in full once paid", (await page.locator("#rc-full").count()) === 0);
await page.getByRole("button", { name: "Cancel", exact: true }).first().click();
// The guide answers doubts by the words people use, including old names.
await nav("How to");
check("guide has a path for a newcomer", (await text()).includes("Your first day"));
await page.fill("#guide-search", "masters"); await page.waitForTimeout(120);
check("guide finds old words", (await text()).includes("Lists and team"));
await page.fill("#guide-search", "what is an endorsement"); await page.waitForTimeout(120);
await page.fill("#guide-search", "endorsement"); await page.waitForTimeout(120);
check("guide explains words too", (await text()).includes("written change to a policy"));
await page.fill("#guide-search", "greyed"); await page.waitForTimeout(120);
check("guide answers common questions", (await text()).includes("A button is greyed out"));
await page.fill("#guide-search", "");
// A tip explains a word on hover.
await nav("Customers"); await page.getByRole("button", { name: "Add customer" }).click();
await page.getByRole("button", { name: "What does CSC mean?" }).hover(); await page.waitForTimeout(80);
check("tip explains CSC", (await page.locator("[role=tooltip]").innerText()).toLowerCase().includes("customer service coordinator"));
await page.mouse.move(0, 0);
await page.getByRole("button", { name: "Cancel", exact: true }).first().click().catch(() => {});
// Beta feedback, 5 to 7 November
const unit = await page.evaluate(async () => {
  const ui = await import("/src/pages/corporate/ui.jsx");
  const x = await import("/src/pages/corporate/extract.js");
  const lines = (a) => a.map((s) => ({ text: s, segs: [{ s, x: 0 }] }));
  const valid = x.parseFields(lines(["Period of Insurance From: 01/12/2026", "This policy is valid for 90 days from the policy inception date, unless extended with prior approval."])).fields;
  const same = x.parseFields(lines(["Date of issue and risk start: 06/11/2025", "Policy Issue Date : 06/11/2025    Risk Start Date : 06/11/2025"])).fields;
  return [ui.groupIN("15000000"), ui.groupIN("78000000.5"), ui.groupIN("999"), valid.riskEnd?.v, valid.riskEnd?.conf, same.issueDate?.conf];
});
check("Indian commas in money boxes", unit[0] === "1,50,00,000" && unit[1] === "7,80,00,000.5" && unit[2] === "999", JSON.stringify(unit));
check("end date worked out from days valid", unit[3] === "2027-02-28" && unit[4] === "low", String(unit[3]));
check("issue date on the start date's line is checked", unit[5] === "low");
await page.selectOption("#role", "admin");
await nav("Policy register");
const allRows = await page.locator("table.register tbody tr").count();
await page.selectOption("#rg-vert", "Retail"); await page.waitForTimeout(100);
const retailRows = await page.locator("table.register tbody tr").count();
check("register filters Corporate and Retail", retailRows > 0 && retailRows < allRows, `${retailRows} of ${allRows}`);
await page.selectOption("#rg-vert", "");
await page.locator("table.register tbody tr").last().click(); await page.waitForTimeout(250);
const delNo = (await page.locator("h1").first().innerText()).trim();
await page.getByRole("button", { name: "Delete policy" }).click();
check("delete asks first and says what goes", (await text()).includes("The customer stays"));
await page.getByRole("button", { name: "Delete policy" }).last().click(); await page.waitForTimeout(300);
check("policy deleted", (await page.locator("table.register tbody tr").count()) === allRows - 1 && !(await page.locator("table.register").innerText()).includes(delNo), delNo);
const alt = await page.evaluate(async () => { const x = await import("/src/pages/corporate/extract.js"); const L = (a) => a.map((s) => ({ text: s, segs: [{ s, x: 0 }] })); const r = x.parseFields(L(["OIL AND ENERGY RISKS", "Policy No : 131400/22/2026/9", "Policy Number: 131400/22/2026/8"])).fields; return [r.policyNo?.v, (r.policyNo?.alts || []).map((a) => a.v).join(","), r.planName?.v]; });
check("other readings offered", alt[0] === "131400/22/2026/9" && alt[1] === "131400/22/2026/8", JSON.stringify(alt));
check("plan name taken from the heading", alt[2] === "OIL AND ENERGY RISKS", String(alt[2]));
const iss = await page.evaluate(async () => { const x = await import("/src/pages/corporate/extract.js"); const L = (a) => a.map((s) => ({ text: s, segs: [{ s, x: 0 }] })); const ins = (a) => x.parseFields(L(a)).info?.insurer || "";
  return [ins(["Marine Liability Certificate", "Policy No : TEST/1", "This Certificate of Insurance is issued by the Harbour Test Underwriting Limited for and on behalf of", "the Underwriters pursuant to the Binding Authority Agreement."]),
    ins(["SECURITY   USD 5 Million led by Example Syndicate 1234. (UMR TEST)."]),
    ins(["A certificate issued by the relevant authorities is required.", "Policy No 1"]),
    ins(["This policy is issued by The Oriental Insurance Company Limited", "Oriental Insurance"])]; });
check("insurer read from 'issued by'", iss[0] === "Harbour Test Underwriting Limited", JSON.stringify(iss));
check("insurer read from the Security lead", iss[1] === "Example Syndicate 1234");
check("'issued by the relevant authorities' is not an insurer", iss[2] === "");
check("a known insurer after 'issued by' gets its usual name", iss[3] === "The Oriental Insurance Co. Ltd.");
// World cities, pasted dates
await nav("Customers"); await page.getByRole("button", { name: "Add customer" }).click();
await page.locator("#cf-city").click(); await page.keyboard.type("Hambur"); await page.waitForSelector("#cf-city-list li[role=option]", { timeout: 30000 });
check("world city search offers Hamburg", (await page.locator("#cf-city-list").innerText()).includes("Germany"));
await page.locator("#cf-city-list li[role=option]").first().click(); await page.waitForTimeout(150);
check("picked city fills state and country", (await page.inputValue("#cf-city")).startsWith("Hambur") && (await page.inputValue("#cf-country")) === "Germany");
await page.fill("#cf-city", "Valparaiso"); await page.locator("#cf-name").click(); await page.waitForFunction(() => document.querySelector("#cf-country").value === "Chile" || document.querySelector("#cf-country").value === "United States", null, { timeout: 15000 });
check("typed world city fills country after leaving the box", (await page.inputValue("#cf-state")) !== "");
await page.getByRole("button", { name: "Cancel", exact: true }).first().click().catch(() => {});
const dateCases = await page.evaluate(async () => {
  const x = await import("/src/pages/corporate/extract-extra.js");
  return ["14/08/2026", "14/08/26", "14-Aug-26", "140826", "14082026", "14/08/2026 02:53:58 PM", "08/14/2026", "31/13/2026"].map((s) => x.parseDateText(s)?.iso || null);
});
check("pasted dates read day first", JSON.stringify(dateCases.slice(0, 7)) === JSON.stringify(Array(7).fill("2026-08-14")) && dateCases[7] === null);
await nav("How to");
check("guide shows role topics", (await text()).includes("Add a policy from its PDF"));
await page.fill("#guide-search", "instalment"); await page.waitForTimeout(150);
check("guide search narrows", (await text()).includes("Set up instalments") && !(await text()).includes("Enter a month's FX rate"));
await page.fill("#guide-search", "zzqx"); await page.waitForTimeout(150);
check("guide search empty state", (await text()).includes("Nothing matches"));
await page.fill("#guide-search", ""); await page.selectOption("#guide-role", "admin"); await page.waitForTimeout(150);
check("guide role filter", (await text()).includes("Back up or restore the records"));
await nav("Reminders");
check("reminders say who they go to", (await text()).includes("Nothing is sent to customers"));

// readonly cannot export
await page.selectOption("#role", "readonly");
await nav("Business report");
await page.getByRole("radio", { name: "CSV file" }).click();
check("readonly no export", (await text()).includes("Your role cannot download"));

// persistence across reload, then reset
await page.reload(); await page.waitForSelector(".sidebar");
await page.selectOption("#role", "ops");
await nav("Policy register");
check("saved across reload", (await text()).includes("CGA/HM/2026/2291"));
await page.getByRole("button", { name: "Reset demo" }).click();
await page.getByRole("button", { name: "Reset", exact: true }).click();
await nav("Policy register");
check("reset removes added policy", !(await text()).includes("CGA/HM/2026/2291"));

// tablet + dark layout overflow
for (const [w, scheme] of [[820, "light"], [1366, "dark"], [400, "light"]]) {
  await page.setViewportSize({ width: w, height: 900 });
  await page.emulateMedia({ colorScheme: scheme });
  await nav("Policy register");
  const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  check(`no page overflow at ${w}px ${scheme}`, over <= 0, String(over));
  await shot(`5-${w}-${scheme}`);
}
await page.setViewportSize({ width: 1366, height: 900 });
await page.emulateMedia({ colorScheme: "light" });
await nav("Policy register");
await page.locator("tr", { hasText: "CGA/PI/2026/0457" }).click();
await shot("6-policy");

// Lists and team: rename an insurer and a branch
await page.setViewportSize({ width: 1366, height: 900 });
await page.selectOption("#role", "admin");
await nav("Lists and team");
const insRow = page.locator("tr", { hasText: "Coastline General Assurance" }).first();
await insRow.getByRole("button", { name: "Edit", exact: true }).first().click();
check("rename shows how many policies use it", (await text()).includes("Used on") && (await text()).includes("will all show the new name"));
await page.fill("#rn-name", "Bharat Shield General Insurance");
await page.getByRole("button", { name: "Save name" }).click();
check("rename to an existing insurer refused", (await text()).includes("That insurer already exists"));
await page.fill("#rn-name", "Coastline General Assurance Co");
await page.getByRole("button", { name: "Save name" }).click(); await page.waitForTimeout(150);
await nav("Policy register");
check("renamed insurer shows on its policies", (await page.locator("tr", { hasText: "CGA/PI/2026/0457" }).count()) === 1 && (await (async () => { await page.locator("tr", { hasText: "CGA/PI/2026/0457" }).click(); return (await text()).includes("Coastline General Assurance Co,"); })()));
await nav("Lists and team");
await page.locator("tr", { hasText: "Mumbai BKC" }).locator("td").nth(1).getByRole("button", { name: "Edit", exact: true }).click();
await page.fill("#rn-name", "Mumbai Bandra Kurla");
await page.fill("#rn-city", "");
await page.getByRole("button", { name: "Save name" }).click();
check("branch rename needs a city", (await text()).includes("Fill branch, city and country"));
await page.fill("#rn-city", "Mumbai");
await page.getByRole("button", { name: "Save name" }).click(); await page.waitForTimeout(150);
check("branch renamed", (await text()).includes("Mumbai Bandra Kurla") && !(await text()).includes("Mumbai BKC"));
await page.locator("tr", { hasText: "Coastline General Assurance Co" }).first().getByRole("button", { name: "Edit", exact: true }).first().click();
await page.fill("#rn-name", "Coastline General Assurance");
await page.getByRole("button", { name: "Save name" }).click(); await page.waitForTimeout(150);
await page.locator("tr", { hasText: "Mumbai Bandra Kurla" }).locator("td").nth(1).getByRole("button", { name: "Edit", exact: true }).click();
await page.fill("#rn-name", "Mumbai BKC");
await page.getByRole("button", { name: "Save name" }).click(); await page.waitForTimeout(150);
check("names restored", (await text()).includes("Mumbai BKC") && (await page.locator("tr", { hasText: "Coastline General Assurance Co" }).count()) === 0);

// Lists and team: duplicates, merge and delete
const tidy = await page.evaluate(async () => {
  const t = await import("/src/pages/corporate/tidy.js");
  const d = { insurers: [{ id: "I1", name: "TATA AIG General Insurance Company Limited", branches: [{ id: "B1", name: "Fort", city: "Mumbai" }] }, { id: "I2", name: "Tata Aig", branches: [{ id: "B2", name: "fort", city: "Mumbai" }, { id: "B3", name: "Pune Camp", city: "Pune" }] }],
    policies: [{ id: "P1", insurerId: "I2", branchId: "B2" }, { id: "P2", insurerId: "I2", branchId: "B3" }, { id: "P3", insurerId: "I1", branchId: "B1" }],
    presets: [{ id: "R1", insurerId: "I2", policyType: "Fire" }, { id: "R2", insurerId: "I1", policyType: "Fire" }, { id: "R3", insurerId: "I2", policyType: "Marine" }],
    remittances: [{ id: "M1", insurerId: "I2" }] };
  const dup = t.duplicateInsurers(d).length;
  const line = t.mergeInsurer(d, "I2", "I1");
  const snap = { dup, line, ins: d.insurers.length, pols: d.policies.map((p) => p.insurerId + p.branchId).join(","), br: d.insurers[0].branches.map((b) => b.id).join(","), rates: d.presets.map((p) => p.id + p.insurerId).join(","), rec: d.remittances[0].insurerId };
  const bl = t.mergeBranch(d, "I1", "B3", "B1");
  return { ...snap, bl, brAfter: d.insurers[0].branches.length, polsAfter: d.policies.map((p) => p.branchId).join(",") };
});
check("Tata Aig spotted as a duplicate", tidy.dup === 1);
check("branch merge moves its policies", tidy.brAfter === 1 && tidy.polsAfter === "B1,B1,B1" && tidy.bl.includes("1 policy moved"), tidy.bl);
check("merge moves policies, branches, rates and receipts", tidy.ins === 1 && tidy.pols === "I1B1,I1B3,I1B1" && tidy.br === "B1,B3" && tidy.rates === "R2I1,R3I1" && tidy.rec === "I1", JSON.stringify(tidy));
await page.fill("#ms-ins", "COASTLINE GENERAL ASSURANCE CO. LTD.");
await page.getByRole("button", { name: "Add insurer" }).click(); await page.waitForTimeout(150);
check("adding the same insurer again is refused", (await text()).includes("already listed as Coastline General Assurance") && (await page.locator("tr", { hasText: "COASTLINE GENERAL ASSURANCE CO. LTD." }).count()) === 0);
await page.fill("#ms-ins", "Unused Test Insurer");
await page.getByRole("button", { name: "Add insurer" }).click(); await page.waitForTimeout(150);
await page.locator("tr", { hasText: "Unused Test Insurer" }).getByRole("button", { name: "Edit", exact: true }).click();
await page.getByRole("button", { name: "Delete insurer" }).click();
await page.locator(".askfirst").getByRole("button", { name: "Delete", exact: true }).click(); await page.waitForTimeout(200);
check("an unused insurer can be deleted", (await page.locator("tr", { hasText: "Unused Test Insurer" }).count()) === 0);
await page.locator("tr", { hasText: "Coastline General Assurance" }).first().getByRole("button", { name: "Edit", exact: true }).first().click();
check("an insurer in use cannot be deleted", (await page.getByRole("button", { name: "Delete insurer" }).count()) === 0 && (await text()).includes("cannot be deleted while it is used"));
await page.getByRole("button", { name: "Cancel", exact: true }).first().click();

// Team master: add, edit, move customers, deactivate, remove
await page.setViewportSize({ width: 1366, height: 900 });
await page.selectOption("#role", "admin");
await nav("Lists and team");
await page.getByRole("tab", { name: "Team" }).click();
await page.fill("#ms-tc", "CSC031"); await page.fill("#ms-tn", "Neha Iyer");
await page.locator(".card", { hasText: "Add team member" }).getByRole("button", { name: "Add", exact: true }).click();
check("team member added", (await page.locator("tr", { hasText: "CSC031" }).innerText()).includes("Neha Iyer"));
await page.fill("#ms-tc", "csc031"); await page.fill("#ms-tn", "Someone Else");
await page.locator(".card", { hasText: "Add team member" }).getByRole("button", { name: "Add", exact: true }).click();
check("duplicate code refused", (await text()).includes("That code is already used"));
await page.fill("#ms-tc", ""); await page.fill("#ms-tn", "");
const meeraCount = (await page.locator("tr", { hasText: "CSC014" }).locator("td").nth(3).innerText()).trim();
await page.locator("tr", { hasText: "CSC014" }).getByRole("button", { name: "Edit" }).click();
await page.selectOption("#tm-role", "RM");
await page.getByRole("button", { name: "Save changes" }).click();
check("role change blocked while assigned", (await text()).includes("Move them to someone else before changing the role"));
await page.selectOption("#tm-role", "CSC");
await page.fill("#tm-code", "CSC015");
await page.getByRole("button", { name: "Save changes" }).click(); await page.waitForTimeout(150);
check("code change keeps customers", (await page.locator("tr", { hasText: "CSC015" }).locator("td").nth(3).innerText()).trim() === meeraCount && (await page.locator("tr", { hasText: "CSC014" }).count()) === 0);
await page.locator("tr", { hasText: "CSC015" }).getByRole("button", { name: "Edit" }).click();
check("remove disabled while assigned", await page.getByRole("button", { name: "Remove", exact: true }).isDisabled());
await page.selectOption("#tm-move", "CSC031");
await page.getByRole("button", { name: /^Move \d+ customer/ }).click(); await page.getByRole("button", { name: "Move", exact: true }).click(); await page.waitForTimeout(150);
check("customers moved to new CSE", (await page.locator("tr", { hasText: "CSC031" }).locator("td").nth(3).innerText()).trim() === meeraCount);
await page.getByRole("button", { name: "Remove", exact: true }).click(); await page.getByRole("button", { name: "Remove", exact: true }).last().click(); await page.waitForTimeout(150);
check("unassigned member removed", (await page.locator("tr", { hasText: "CSC015" }).count()) === 0);
await page.locator("tr", { hasText: "CSC022" }).getByRole("button", { name: "Edit" }).click();
await page.getByRole("button", { name: "Switch off", exact: true }).click(); await page.getByRole("button", { name: "Switch off", exact: true }).last().click(); await page.waitForTimeout(150);
check("member deactivated, kept in list", (await page.locator("tr", { hasText: "CSC022" }).innerText()).includes("Inactive"));
await nav("Customers");
await page.getByRole("button", { name: "Add customer" }).click();
await page.fill("#cf-cse", "arun");
check("inactive person not offered for new work", (await page.locator("#cf-cse-list li", { hasText: "CSC022" }).count()) === 0 && (await page.locator("#cf-cse-list").innerText()).toLowerCase().includes("no "));
await nav("Business report");
await page.fill("#bf-cse", "arun");
check("inactive person still in report filter", (await page.locator("#bf-cse-list li", { hasText: "(inactive)" }).count()) === 1);
await page.fill("#bf-cse", ""); await page.locator("h1").click();

// phone menu, print, clear filters
await page.setViewportSize({ width: 390, height: 844 }); await page.waitForTimeout(400);
check("phone shows menu button, sidebar hidden", (await page.locator(".mtop-btn").isVisible()) && !(await page.locator(".sidebar").evaluate((e) => e.getBoundingClientRect().right > 0)));
await page.locator(".mtop-btn").click(); await page.waitForTimeout(300);
check("menu opens drawer", await page.locator(".sidebar").evaluate((e) => e.getBoundingClientRect().left >= 0));
await page.locator(".sidenav").getByRole("button", { name: "Customers", exact: true }).click(); await page.waitForTimeout(300);
check("picking a page closes drawer", (await page.locator("h1").innerText()) === "Customers" && await page.locator(".sidebar").evaluate((e) => e.getBoundingClientRect().right <= 0));
await page.locator(".mtop-btn").click(); await page.waitForTimeout(300); await page.keyboard.press("Escape"); await page.waitForTimeout(300);
check("Escape closes drawer", await page.locator(".sidebar").evaluate((e) => e.getBoundingClientRect().right <= 0));
check("phone tables are labelled cards", (await page.locator("td[data-l='Insured']").count()) > 0);
await page.setViewportSize({ width: 1366, height: 900 });
await page.selectOption("#role", "accounts");
await nav("Business report");
check("clear filters disabled with nothing set", await page.getByRole("button", { name: "Clear filters" }).isDisabled());
await page.selectOption("#bf-dept", { index: 1 }).catch(() => {});
await page.getByRole("radio", { name: "Print view" }).click();
await page.evaluate(() => { window.__printed = 0; window.print = () => { window.__printed++; }; });
await page.getByRole("button", { name: "Print or save as PDF" }).click();
check("print button opens print", (await page.evaluate(() => window.__printed)) === 1);
check("no chat bubble on corporate", (await page.locator("text=Ask Sach").count()) === 0);

console.log(results.join("\n"));
console.log(errors.length ? "ERRORS:\n" + errors.join("\n") : "No console errors");
await browser.close();
