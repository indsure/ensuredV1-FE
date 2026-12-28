/**
 * Motor add-on detection tests.
 *
 * NO NETWORK, NO DB, NO AI. Pure text in, findings out.
 *
 * The fixtures are real policies, scrubbed of personal data with the field
 * SHAPES kept, because the field labels are themselves the traps:
 *   - motor_car_royal_sundaram.txt   declares its add-ons AND prices them
 *   - motor_bike_icici_lombard.txt   declares nothing and prices nothing
 *   - motor_car_digit_schedule.txt     heads its list "Optional Cover", never
 *                                    says "add-on", prices no add-on, and runs
 *                                    its fourth cover past 300 characters
 *
 * Every assertion below corresponds to something that went wrong, or would have
 * gone wrong, on a real document. Run:
 *   npx tsx --test backend/server/tests/motorAddOns.test.ts
 */

import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import {
    detectMotorAddOns,
    detectVehicleClass,
    ADD_ON_CATALOG,
    type AddOnScan,
} from "../../../shared/motorAddOns";

/* tsx runs this through its CJS transform, where import.meta.dirname is
   undefined but __dirname is real. Take whichever the runtime actually has. */
const HERE: string =
    typeof __dirname !== "undefined" ? __dirname : (import.meta as any).dirname;

const fixture = (name: string) => readFileSync(join(HERE, "fixtures", name), "utf-8");

const CAR = fixture("motor_car_royal_sundaram.txt");
const BIKE = fixture("motor_bike_icici_lombard.txt");
const DIGIT = fixture("motor_car_digit_schedule.txt");

const scan = (t: string): AddOnScan => {
    const r = detectMotorAddOns(t);
    assert.ok(r, "expected a scan");
    return r;
};
const find = (s: AddOnScan, id: string) => {
    const f = s.findings.find((x) => x.id === id);
    assert.ok(f, `no finding for ${id}`);
    return f;
};

describe("car policy that carries add-ons (Royal Sundaram)", () => {
    const s = scan(CAR);

    test("reads as a car and finds both declaring channels", () => {
        assert.equal(s.vehicleClass, "car");
        assert.equal(s.declaredListFound, true);
        assert.equal(s.pricedLines.length, 6);
    });

    test("finds exactly the four the insurer says were opted", () => {
        const present = s.findings.filter((f) => f.state === "present").map((f) => f.id).sort();
        assert.deepEqual(present, [
            "consumables", "key_replacement", "roadside_assistance", "zero_depreciation",
        ]);
        assert.equal(s.present, 4);
        assert.equal(s.applicable, ADD_ON_CATALOG.car.length);
    });

    test("zero depreciation is found even though the words never appear", () => {
        // The single most important assertion in this file. "zero dep" occurs
        // ZERO times in this document; the insurer calls it "Depreciation
        // Waiver" and writes it as one CamelCase token in the opted list. The
        // obvious alias would have reported no zero-dep on a policy holding
        // UNLIMITED zero-dep, the priciest line on the schedule.
        assert.equal(CAR.toLowerCase().includes("zero dep"), false);
        const z = find(s, "zero_depreciation");
        assert.equal(z.state, "present");
        assert.equal(z.amount, 5000);
        assert.match(z.evidence!, /Depreciation Waiver/);
    });

    test("every tick carries its amount and its line", () => {
        for (const f of s.findings.filter((x) => x.state === "present")) {
            assert.ok(f.evidence && f.evidence.length > 3, `${f.id} has no evidence`);
            assert.ok(typeof f.amount === "number" && f.amount > 0, `${f.id} has no amount`);
        }
    });

    test("'Engine No.' does not tick engine protection", () => {
        // Appears 3 times in this document. A bare `engine` alias ticks a cover
        // the customer never bought.
        assert.ok((CAR.match(/Engine No\./gi) ?? []).length >= 3);
        assert.notEqual(find(s, "engine_protect").state, "present");
    });

    test("'GST Invoice No.' does not tick return to invoice", () => {
        assert.match(CAR, /GST Invoice No\./i);
        assert.notEqual(find(s, "return_to_invoice").state, "present");
    });

    test("a cover priced at or below zero is never a tick", () => {
        // "Smart Save Pro" is priced below zero (a discount scheme) and "Smart Use"
        // 0.00 (bundled free). Both sit in the same table as the real add-ons.
        const names = s.pricedLines.map((p) => p.name).join(" | ");
        assert.match(names, /Smart Save Pro/);
        assert.match(names, /Smart Use/);
        assert.ok(s.pricedLines.some((p) => p.amount < 0));
        assert.ok(s.pricedLines.some((p) => p.amount === 0));
        // Neither is in the catalog, so neither reaches a finding at all.
        assert.equal(s.findings.filter((f) => f.state === "check_manually").length, 0);
    });

    test("the own-damage arithmetic reconciles to the rupee", () => {
        assert.deepEqual(s.arithmetic, { basicOd: 3000, totalOd: 8150, headroom: 5150 });
        assert.ok(s.reconciliation);
        assert.equal(s.reconciliation!.named, 5750);
        assert.equal(s.reconciliation!.ncb, -600);
        // Rounding only. Anything material here means the catalog has a hole.
        assert.ok(Math.abs(s.reconciliation!.unexplained) < 1, "add-on premium is unaccounted for");
    });

    test("the insurer's own opted list rules out what is not in it", () => {
        // "Add-on Covers Opted   Consumable, DepreciationWaiverPremium,
        // RoadSideAssistanceCover, KeyReplacementCover". That is the insurer
        // enumerating what was bought, so the rest was not bought. Filing them
        // as merely "not found" is what let a one-add-on policy score 100.
        const absent = s.findings.filter((f) => f.state === "absent_proven").map((f) => f.id).sort();
        assert.deepEqual(absent, [
            "engine_protect", "ncb_protect", "personal_belongings",
            "return_to_invoice", "tyre_protect",
        ]);
        for (const f of s.findings.filter((x) => x.state === "absent_proven")) {
            assert.match(f.evidence!, /Add-on Covers Opted/i, `${f.id} must cite the list`);
        }
    });

    test("the ARITHMETIC alone still never proves absence on a non-zero headroom", () => {
        // The other channel, pinned separately now that the declared list can
        // prove absence on its own. An add-on bundled at zero rupees leaves no
        // trace in the arithmetic and this document carries one ("Smart Use
        // ... 0"), so a reconciled non-zero headroom proves nothing by itself.
        // Strip the heading and the declared channel goes silent.
        const noList = CAR.replace(/Add-on Covers Opted/gi, "Cover Particulars");
        const bare = scan(noList);
        assert.equal(bare.declaredListFound, false);
        assert.ok(bare.arithmetic!.headroom > 0);
        assert.equal(bare.findings.some((f) => f.state === "absent_proven"), false);
    });

    test("the product's own footer UIN is not read as an add-on", () => {
        // IRDAN102RP0004V03201617 appears in the page footer as the policy's own
        // registration. Scanning the whole document instead of the own-damage
        // block turned it into a phantom priced line.
        assert.equal(s.pricedLines.some((p) => /GSTIN|PAN|amount may be/i.test(p.name)), false);
    });
});

describe("bike policy that carries none (ICICI Lombard)", () => {
    const s = scan(BIKE);

    test("reads as a bike and uses the two-wheeler catalog", () => {
        assert.equal(s.vehicleClass, "bike");
        assert.equal(s.applicable, ADD_ON_CATALOG.bike.length);
        assert.ok(s.findings.some((f) => f.id === "pillion_cover"));
        assert.equal(s.findings.some((f) => f.id === "key_replacement"), false);
    });

    test("neither declaring channel exists on this insurer", () => {
        // The word "add-on" appears zero times and the only UIN is the product's
        // own. A detector built on the car policy alone is useless here, which
        // is the whole reason the arithmetic channel exists.
        assert.equal(/add[\s-]?on/i.test(BIKE), false);
        assert.equal(s.declaredListFound, false);
        assert.equal(s.pricedLines.length, 0);
    });

    test("absence is proven by arithmetic, not assumed from silence", () => {
        assert.deepEqual(s.arithmetic, { basicOd: 556, totalOd: 556, headroom: 0 });
        assert.equal(s.present, 0);
        for (const f of s.findings) {
            assert.equal(f.state, "absent_proven", `${f.id} should be proven absent`);
            assert.match(f.evidence!, /556/);
        }
    });

    test("'Solo With Pillion' in the model name does not tick pillion cover", () => {
        // The Honda is sold as "ACTIVA 125 DISC OBD2B Solo With Pillion". That
        // is the seating variant, not a rider cover. Only a real bike policy
        // would have shown this one.
        assert.match(BIKE, /Solo With Pillion/i);
        assert.equal(find(s, "pillion_cover").state, "absent_proven");
    });

    test("'Additional Accessories' IDV headers do not tick accessories cover", () => {
        assert.match(BIKE, /Additional Accessories/i);
        assert.equal(find(s, "accessories_cover").state, "absent_proven");
    });
});

describe("guards", () => {
    test("a scanned or empty document yields nothing rather than a false zero", () => {
        // extractTextFromPDF treats under 200 characters as a scan. The card
        // must not render "0 of 9" for a document nobody could read.
        assert.equal(detectMotorAddOns(""), null);
        assert.equal(detectMotorAddOns("   "), null);
        assert.equal(detectMotorAddOns("Policy schedule"), null);
    });

    test("vehicle class defaults to car and never throws", () => {
        assert.equal(detectVehicleClass("private car package policy"), "car");
        assert.equal(detectVehicleClass("TWO WHEELER PACKAGE"), "bike");
        assert.equal(detectVehicleClass("Motor Cycle"), "bike");
        assert.equal(detectVehicleClass(""), "car");
    });

    test("no catalog entry uses a bare single word except where it is safe", () => {
        // "consumable" is the one word with no other meaning on a schedule.
        for (const [cls, entries] of Object.entries(ADD_ON_CATALOG)) {
            for (const e of entries) {
                for (const a of e.aliases) {
                    if (a === "consumable") continue;
                    assert.ok(
                        a.includes(" "),
                        `${cls}.${e.id} alias "${a}" is a bare word and will false-positive`
                    );
                }
            }
        }
    });
});

/* ── Acko ─────────────────────────────────────────────────────────────────
 * The third insurer, added after a real Acko scooter policy scored 100 out of
 * 100 on the strength of a single readable word.
 *
 * Acko prints neither of the two things the scanner originally relied on: no
 * "Add-on Covers Opted" heading and no own-damage premium breakdown. It writes
 * "Addons Selected" and follows it with prose, then runs straight into
 * "What's not covered". So the policy really did hold Consumables, and we
 * reported every add-on as absent.
 */
describe("Acko: a third way of declaring add-ons", () => {
  const text = fixture("motor_acko_scooter.txt");

  test("finds the add-on this policy actually holds", () => {
    const s = scan(text);
    const consumables = s.findings.find((f) => f.id === "consumables");
    assert.ok(consumables, "consumables must be in the catalog");
    assert.equal(consumables!.state, "present");
    assert.ok(s.declaredListFound, '"Addons Selected" must be read as a declared list');
  });

  test("does not swallow the exclusions that follow the list", () => {
    const s = scan(text);
    // "What's not covered" terminates the window. Without that, every phrase in
    // the exclusions arrives as an unrecognised add-on and the review queue
    // fills with noise.
    const noise = s.unrecognisedDeclared.join(" ").toLowerCase();
    assert.ok(!noise.includes("wear and tear"), "exclusions must not leak into the declared list");
    assert.ok(!noise.includes("tyres"), "exclusions must not leak into the declared list");
  });

  test("does not invent add-ons this policy does not have", () => {
    const s = scan(text);
    for (const id of ["zero_depreciation", "return_to_invoice", "engine_protect"]) {
      const f = s.findings.find((x) => x.id === id);
      assert.notEqual(f?.state, "present", `${id} is not on this policy and must not be reported`);
    }
  });
});

/**
 * Go Digit, and the two faults it exposed.
 *
 * This document was uploaded to production and read as carrying NO add-ons at
 * all. It carries four. Digit heads the table "Optional Cover" with an
 * "Optional Coverage Details" column and never writes the word "add-on", so the
 * heading never matched; and it prices no add-on individually, so there was
 * nothing for the arithmetic channel either.
 *
 * The second fault only appeared while fixing the first, and is the worse of
 * the two. Digit's four lines each carry a UIN and run to 347 characters, while
 * the reader kept 300 whenever no terminator matched. With the heading fixed
 * but the window still short, the fourth cover fell outside it and the
 * enumeration rule reported it as "Not on this policy" - a cover the customer
 * had bought, published as absent. Truncation must never become proof.
 */
describe("Go Digit: a list that does not say add-on, and runs past the window", () => {
    test("finds all four covers, including the one past 300 characters", () => {
        const s = scan(DIGIT);
        assert.equal(s.declaredListFound, true, 'the "Optional Cover" heading must be recognised');
        assert.equal(s.present, 4);
        for (const id of ["zero_depreciation", "consumables", "roadside_assistance", "engine_protect"]) {
            assert.equal(find(s, id).state, "present", `${id} is on this policy`);
        }
        // Parts Depreciation Protect is the one at +347. Its evidence must be
        // the insurer's own line, not an inference.
        assert.match(find(s, "zero_depreciation").evidence ?? "", /Parts Depreciation/i);
    });

    test("proves the rest absent, and scores the policy", () => {
        const s = scan(DIGIT);
        for (const id of ["return_to_invoice", "ncb_protect", "key_replacement", "tyre_protect", "personal_belongings"]) {
            assert.equal(find(s, id).state, "absent_proven", `${id} is not in the insurer's list`);
        }
        assert.equal(s.findings.filter((f) => f.state === "not_found").length, 0);
    });

    test("a list whose end we cannot see proves NOTHING absent", () => {
        /* The guard itself. Head a list, name one cover, then run text to the
           end of the span with no terminator and no clear space after the hit:
           the cover found stays found, and nothing else may be called absent,
           because the next line could be a cover we never read. */
        const runOn = "Optional Cover " + "Digit Private Car Consumable Cover " + "x".repeat(2000);
        const s = scan(runOn + " Private Car Package Policy Registration No MH00XX0000");
        assert.equal(find(s, "consumables").state, "present", "a cover we read is still proven present");
        for (const id of ["zero_depreciation", "return_to_invoice", "tyre_protect"]) {
            assert.equal(find(s, id).state, "not_found", `${id} must NOT be claimed absent from a list we could not finish`);
        }
    });
});

/**
 * One token, several covers.
 *
 * Whether a schedule's opted list arrives as four lines or as one flattened run
 * is decided by the PDF extractor, not by the insurer. The reader used to keep
 * only the FIRST cover it recognised in a token and drop the rest, and since a
 * declared list rules out what it does not name, the dropped ones were then
 * published as "Not on this policy" - covers named in the text being read.
 */
describe("a flattened list loses no cover", () => {
    const FLAT =
        "Optional Cover Optional Coverage Details UIN " +
        "Digit Private Car Consumable Cover Cover Unlimited Claims IRDAN158RP0005V01201718/A0008V01201718 " +
        "Digit Private Car Breakdown Assistance IRDAN158RP0005V01201718/A0014V02201718 " +
        "Digit Private Car Engine and Gear Box Protect Maximum of one claim would be payable IRDAN158RP0005V01201718/A0010V01201718 " +
        "Digit Private Car Parts Depreciation Protect Cover Unlimited Claims IRDAN158RP0005V01201718/A0009V01201718 " +
        "-- 1 of 5 -- Private Car Package Policy";

    test("finds all four when the whole list is a single token", () => {
        const s = scan(FLAT);
        assert.equal(s.present, 4, "one token must not collapse to one cover");
        for (const id of ["zero_depreciation", "consumables", "roadside_assistance", "engine_protect"]) {
            assert.equal(find(s, id).state, "present", `${id} is named in the text`);
        }
    });

    test("and reads the same as the line-separated form", () => {
        const lines = FLAT.split(" Digit Private Car ").join("\nDigit Private Car ").split(" -- 1 of 5 --").join("\n-- 1 of 5 --");
        assert.deepEqual(
            scan(lines).findings.map((f) => [f.id, f.state]),
            scan(FLAT).findings.map((f) => [f.id, f.state]),
            "how the PDF flattened the table must not change the answer",
        );
    });
});

/* Tata AIG: every add-on on the policy sits outside the catalog, the list is
 * followed by "7. PUC Certificate" and anti-money-laundering prose, and the
 * covers are priced in an add-on section of their own, tagged with cover codes
 * (TA08) instead of UINs. Before this, the scan read none of it: nine "Not
 * found" rows, no score, and a junk list built from the AML declaration.
 * The fixture is two real pages with the NUL ligatures already stripped, which
 * is why it reads "Certi  cate": that is the text the server now sees.
 */
describe("Tata AIG: a list made only of covers outside the catalog", () => {
    const TATA = fixture("motor_car_tata_aig_schedule.txt");
    const s = scan(TATA);

    test("reads the list and proves the nine absent", () => {
        assert.equal(s.declaredListFound, true);
        assert.equal(s.present, 0);
        for (const f of s.findings) {
            assert.equal(f.state, "absent_proven", `${f.id} is not in the list Tata prints`);
        }
    });

    test("stops at the PUC line instead of reading the AML declaration", () => {
        assert.deepEqual(s.unrecognisedDeclared, [], "nothing after the list may be read as a cover");
    });

    test("reads the priced add-on section, and it adds up to Tata's own total", () => {
        assert.deepEqual(
            s.pricedLines.map((p) => [p.name, p.amount]),
            [
                ["Repair of Glass, Rubber & Plastic Parts", 0],
                ["Emergency Medical Expenses", 200],
                ["Misfuelling", 85],
            ],
        );
        assert.equal(s.addOnTotal, 285);
        assert.equal(s.pricedLines.reduce((t, p) => t + p.amount, 0), s.addOnTotal);
        assert.equal(s.pricedLines.some((p) => p.uin !== null), false, "a cover code is not a UIN");
    });

    test("shows all three real covers, outside the score", () => {
        assert.deepEqual(
            (s.otherCovers ?? []).map((f) => [f.id, f.amount]),
            [["glass_rubber_plastic", 0], ["emergency_medical", 200], ["misfuelling", 85]],
        );
        assert.equal(s.applicable, 9, "the extra covers never join the scored list");
    });

    test("the cover printed at ₹0 is shown only because the insurer lists it as opted", () => {
        const noList = TATA.replace(/Add-On Covers Opted:[^7]*/, "");
        const ids = (scan(noList).otherCovers ?? []).map((f) => f.id);
        assert.equal(ids.includes("glass_rubber_plastic"), false, "a ₹0 line alone proves no purchase");
        assert.equal(ids.includes("misfuelling"), true);
    });
});

/* A policy read by OCR (a photo, or a PDF with no text layer) proves nothing
 * absent. One misread digit turns a real add-on headroom into zero, and a
 * dropped line shortens a declared list; either would publish "Not on this
 * policy" for a cover the customer paid for. Presence still counts.
 */
describe("text read from a scanned copy", () => {
    test("a declared list proves nothing absent", () => {
        const s = detectMotorAddOns(fixture("motor_car_tata_aig_schedule.txt"), { fromScan: true })!;
        assert.equal(s.readFromScan, true);
        assert.equal(s.findings.some((f) => f.state === "absent_proven"), false);
        assert.equal((s.otherCovers ?? []).length, 3, "covers read by name are still shown");
    });

    test("a zero headroom proves nothing absent", () => {
        const plain = scan(BIKE);
        assert.equal(plain.findings.every((f) => f.state === "absent_proven"), true, "baseline: arithmetic proves it");
        const s = detectMotorAddOns(BIKE, { fromScan: true })!;
        assert.equal(s.findings.some((f) => f.state === "absent_proven"), false);
    });

    test("a cover found by name is still present", () => {
        const s = detectMotorAddOns(CAR, { fromScan: true })!;
        assert.equal(s.present, scan(CAR).present);
    });

    test("text from the document itself is not marked", () => {
        assert.equal(scan(CAR).readFromScan, undefined);
    });
});

/* Universal Sompo prints no add-on section and no "Total OD premium" row. Its
 * only statement about add-ons is "Add: TOTAL ADD-ON PREMIUM (C) | 0", so
 * without reading that row the policy proved nothing and was never scored.
 * The fixture is the premium table as a clean read gives it (Gemini's page
 * copy of a scanned policy, 2026-10-29), with the identifiers blanked.
 */
describe("Universal Sompo: the insurer's own add-on total of 0", () => {
    const SOMPO = fixture("motor_car_universal_sompo_scan_vision.txt");

    test("proves every cover absent", () => {
        const s = scan(SOMPO);
        assert.equal(s.addOnTotal, 0);
        assert.equal(s.findings.every((f) => f.state === "absent_proven"), true);
        assert.match(find(s, "zero_depreciation").evidence ?? "", /total add-on premium of 0/);
    });

    test("not when the text came from plain OCR", () => {
        const s = detectMotorAddOns(SOMPO, { fromScan: true })!;
        assert.equal(s.findings.some((f) => f.state === "absent_proven"), false);
    });

    test("a non-zero total proves nothing", () => {
        const s = scan(SOMPO.replace("TOTAL ADD-ON PREMIUM (C) | 0", "TOTAL ADD-ON PREMIUM (C) | 1240"));
        assert.equal(s.addOnTotal, 1240);
        assert.equal(s.findings.some((f) => f.state === "absent_proven"), false);
    });

    test("a zero total next to a priced add-on line proves nothing", () => {
        const s = scan(CAR + "\nTotal Add-on Premium | 0\n");
        assert.equal(s.findings.every((f) => f.state === "absent_proven"), false);
    });
});

/* ── 28 December 2026: four layouts that were read as "no add-ons" ──────────
   An advisor's SBI General car policy listed three add-ons with "Yes" beside
   each, and the card showed none. HDFC ERGO and ICICI Lombard car schedules
   failed the same way. The shapes below are theirs; every name, number and
   amount is made up. */
const PAD = " Certificate of insurance cum policy schedule for a private car, issued under the motor package policy. ".repeat(3);

const sbi = (rows: string, odBasic = "2000.00", total = "3100.00") =>
    `${PAD}Own Damage Premium  Own Damage Basic   ${odBasic}  Voluntary Deductible   0.00  Third Party Premium  Third Party Basic Premium   3100.00  Legal Liability to Driver   50.00  TOTAL TP PREMIUM   3150.00 No Claim Bonus %   20% Consumable   300.00  Depreciation Reimbursement   1000.00  Key Replacement Cover   200.00  TOTAL OWN DAMAGE PREMIUM   ${total}  TOTAL PREMIUM   6250.00\n` +
    `ADD ON DETAILS Sum Insured / Number of Persons / Kilo meter/ No of Admissable Claims Opted (Yes/No)  ${rows}  Consolidated Stamp Duty   ₹   0.5 paid towards Insurance Policy Stamps  Depreciation, Wear & Tear`;
const SBI_ROWS = "Depreciation Reimbursement   Any Garage / Only 2 Nil Dep Claims   Yes  Key Replacement   Yes  Cover for Consumables   Yes";

describe("SBI General: Yes or No beside each add-on", () => {
    test("finds all three with their prices, and the sum closes", () => {
        const s = scan(sbi(SBI_ROWS));
        assert.deepEqual(
            s.findings.filter((f) => f.state === "present").map((f) => [f.id, f.amount]),
            [["zero_depreciation", 1000], ["consumables", 300], ["key_replacement", 200]],
        );
        assert.equal(s.declaredListFound, true);
        assert.equal(find(s, "engine_protect").state, "absent_proven");
        assert.ok(Math.abs(s.reconciliation!.unexplained) < 1);
    });

    test("the third-party basic premium is never taken as the own-damage one", () => {
        // The own-damage total equals the third-party basic: read wrongly, that
        // is a "zero headroom", and every paid add-on is published as absent.
        const s = scan(sbi(SBI_ROWS));
        assert.equal(s.arithmetic!.basicOd, 2000);
        const noList = scan(`${PAD}Third Party Basic Premium   3100.00  TOTAL OWN DAMAGE PREMIUM   3100.00  end of schedule`);
        assert.equal(noList.arithmetic, null);
        assert.equal(noList.findings.some((f) => f.state === "absent_proven"), false);
    });

    test("a cover answered No is not ticked", () => {
        const s = scan(sbi("Depreciation Reimbursement   Yes  Engine Guard   No  Cover for Consumables   Yes"));
        assert.equal(find(s, "engine_protect").state, "absent_proven");
        assert.match(find(s, "engine_protect").evidence!, /"No" beside "Engine Guard"/);
    });

    test("the No in 'No Claim Bonus Protection' is not an answer", () => {
        const s = scan(sbi("Depreciation Reimbursement   Yes  No Claim Bonus Protection   Yes"));
        assert.equal(find(s, "ncb_protect").state, "present");
    });

    test("a cover we do not know is shown by its printed name, and then nothing is called absent", () => {
        const s = scan(sbi("Depreciation Reimbursement   Yes  Inconvenience Allowance   10 days   Yes"));
        assert.deepEqual(s.otherCovers!.map((o) => o.label), ["Inconvenience Allowance"]);
        assert.equal(find(s, "engine_protect").state, "not_found");
    });

    test("from a scanned copy, covers count and absence does not", () => {
        const s = detectMotorAddOns(sbi(SBI_ROWS), { fromScan: true })!;
        assert.equal(s.present, 3);
        assert.equal(s.findings.some((f) => f.state === "absent_proven"), false);
    });
});

describe("HDFC ERGO: liability column printed between the add-on rows", () => {
    const s = scan(
        `${PAD}Premium Details  Own Damage Premium(a)   (\`)   Liability Premium(b)   (\`)  Basic Own Damage   8000   Basic Third Party Liability   3000  Total Basic Premium   8000   LL to Paid Driver (IMT-28)   50  Less: No Claim Bonus (25%)   2000   PA Cover for Owner Driver of 1500000   300  Total - Less   2000   Net Liability Premium (b)   3350  Add on Coverages   Total Package Premium (a+b)   13350  Zero Depreciation (IRDAN125A0021V01201415)   2500   GST 18% : Central Tax 9% (   \` 1201.5 ) + State Tax 9% (   \` 1201.5)   2403  Emergency Assistance (IRDAN125A0016V01201314)   50  Engine and Gear box Protection (IRDAN125A0004V01201213)   1000  Cost of Consumables (IRDAN125A0003V01201213)   450  Total - Add on   4000  Net Own Damage Premium (a)   10000   Total Premium   15753`,
    );

    test("finds all four with the right price beside each", () => {
        assert.deepEqual(
            s.findings.filter((f) => f.state === "present").map((f) => [f.id, f.amount]),
            [["zero_depreciation", 2500], ["consumables", 450], ["roadside_assistance", 50], ["engine_protect", 1000]],
        );
        assert.deepEqual(s.pricedLines.map((p) => p.name), ["Zero Depreciation", "Emergency Assistance", "Engine and Gear box Protection", "Cost of Consumables"]);
    });

    test("the rows add up to the own-damage premium", () => {
        assert.deepEqual(s.arithmetic, { basicOd: 8000, totalOd: 10000, headroom: 2000 });
        assert.deepEqual(s.reconciliation, { named: 4000, ncb: -2000, unexplained: 0 });
    });
});

describe("ICICI Lombard car: a column of names, then a column of amounts", () => {
    const icici = (amounts: string) =>
        `${PAD}Premium Details  OWN DAMAGE(A)   (\`)   LIABILITY(B)   (\`)  Basic OD Premium Zero Depreciation (ZD -) Consumables Engine Protect Plus Key Protect of   \`   50000 IL Smart Assist  Sub Total  ${amounts}  Basic Third Party Liability  Sub-Total  7000  7000  Total Own Damage Premium(A)   9000   Total Liability Premium(B)   7000`;

    test("ticks each cover without guessing which price is whose", () => {
        const s = scan(icici("5000 2000 800 600 400 200  9000"));
        assert.deepEqual(
            s.findings.filter((f) => f.state === "present").map((f) => [f.id, f.amount]),
            [["zero_depreciation", null], ["consumables", null], ["engine_protect", null], ["key_replacement", null]],
        );
        assert.deepEqual(s.otherCovers!.map((o) => o.id), ["il_smart_assist"]);
    });

    test("amounts that do not add up, or a zero among them, tick nothing", () => {
        assert.equal(scan(icici("5000 2000 800 600 400 100  9000")).present, 0);
        assert.equal(scan(icici("5000 2000 800 800 400 0  9000")).present, 0);
    });
});

const priced = (s: AddOnScan) => [...s.findings.filter((f) => f.state === "present"), ...(s.otherCovers ?? [])].map((f) => [f.id, f.amount]);

describe("Zuno: numbered add-ons and their sum", () => {
    const zuno = (rows: string, sum: string) =>
        `${PAD}A. Own Damage  Base Premium on Vehicle and Accessories   ₹   5000.00  Total   ₹   5000.00  Premium for Add-ons  ${rows}  Subtotal (additions)   ₹   ${sum}  Total own damage premium   ₹   9000.00  Package premium (A+B)   ₹   12000.00`;
    const ROWS = "1 ) Depreciation Protect   ₹   2500.00  2 ) Invoice Value Protect   ₹   800.00  3 ) Key and Locks Protect   ₹   200.00  4 ) Consumable Expenses Protect   ₹   300.00  5 ) Engine Protect   ₹   100.00  6 ) Road Side Assistance   ₹   100.00";

    test("reads every row with its price, and what is left out was not bought", () => {
        const s = scan(zuno(ROWS, "4000.00"));
        assert.deepEqual(priced(s), [
            ["zero_depreciation", 2500], ["consumables", 300], ["roadside_assistance", 100],
            ["return_to_invoice", 800], ["engine_protect", 100], ["key_replacement", 200],
        ]);
        assert.equal(find(s, "tyre_protect").state, "absent_proven");
        assert.equal(s.addOnTotal, 4000);
    });

    test("rows that do not add up, or one we cannot name, prove nothing absent", () => {
        assert.equal(find(scan(zuno(ROWS, "4400.00")), "tyre_protect").state, "not_found");
        const odd = scan(zuno(`${ROWS}  7 ) Garage Cash Protect   ₹   400.00`, "4400.00"));
        assert.equal(find(odd, "tyre_protect").state, "not_found");
        assert.ok(odd.otherCovers!.some((o) => o.label === "Garage Cash Protect"));
    });

    test("the same table from a scan", () => {
        const s = scan(`${PAD}\nPremium for Add-ons | | Add: |\n1 ) Depreciation Protect | ₹ 2500.00 | PA |\n2 ) Engine Protect | ₹ 500.00 | Legal Liability |\nSubtotal (additions) | ₹ 3000.00 | Total | ₹ 270.00\n`);
        assert.deepEqual(priced(s), [["zero_depreciation", 2500], ["engine_protect", 500]]);
    });
});

describe("Go Digit: the list runs over the page", () => {
    const row = (name: string, code: string) => `Digit Private Car ${name}   Cover Only 1 Claims Per Year   IRDAN000RP0001V01201718/${code}V01201718  `;
    const FOOT = `Go Digit General Insurance Ltd. ${"registered office address line, corporate identity number and contact details. ".repeat(11)}\nSchedule/Certificate  Go Digit General Insurance Ltd.  Digit Private Car Policy  `;
    const digit = (after: string, end = "YOUR VEHICLE DETAILS  RTO Location   Town") =>
        `${PAD}Optional Cover   Optional Coverage Details   UIN  ${row("Consumable Cover", "A0008")}${row("Breakdown Assistance", "A0014")}${row("Engine and Gear Box Protect", "A0010")}${row("Parts Depreciation Protect", "A0009")}${FOOT}${after}${end}`;

    test("covers on the next page are found, not called absent", () => {
        const s = scan(digit(row("Loss of Personal Belongings", "A0069") + row("Key & Lock Protect", "A0068")));
        assert.equal(find(s, "personal_belongings").state, "present");
        assert.equal(find(s, "key_replacement").state, "present");
        assert.equal(s.present, 6);
        assert.equal(find(s, "tyre_protect").state, "absent_proven");
    });

    test("no sight of the end, or a row we cannot name, proves nothing absent", () => {
        assert.equal(find(scan(digit("", "")), "key_replacement").state, "not_found");
        assert.equal(find(scan(digit(row("Something New", "A0099"))), "key_replacement").state, "not_found");
    });
});

describe("Tata AIG: codes with a space, limits before the price, roadside after the total", () => {
    const s = scan(`${PAD}Total Own Damage Premium (A)   ₹   2000.00  Section - I Add-On Covers  (Add) Depreciation Reimbursement (TA 01)   ₹   1500.00  (Add) Loss of personal belongings (TA 09)  Sum Insured: 10000  ₹   150  ` +
        `(Add) Emergency transport and hotel expenses (TA 10)  Any One Accident : 5000  Any One Year : 10000  ₹   150  (Add) Key Replacement (TA 15)  Sum Insured: 25000per occurrence limit 50% of SI  ₹   300  (Add) Electric Surge Secure (TA 29)   ₹   900  ` +
        `Total Add on Premium (B)   ₹   3000  Others  Add: Road Side Assistance (TA 19)   ₹   110.00  Total Others (C)   ₹   110.00`);

    test("every cover has its own price", () => {
        assert.deepEqual(priced(s), [
            ["zero_depreciation", 1500], ["roadside_assistance", 110], ["key_replacement", 300], ["personal_belongings", 150],
            ["emergency_transport", 150], ["electric_surge", 900],
        ]);
    });
});

describe("other rows that were missed", () => {
    test("Royal Sundaram, electric car: EV Protect is named and the bonus is taken off", () => {
        const s = scan(`${PAD}A - OWN DAMAGE   Premium in  Basic premium on Vehicle   5000  ADD:  Add: Addon Coverages Depreciation Waiver ( IRDAN100RP0001V01201920 /A0003V01201920 ) 2000 EV Protect Cover (Cover 1 & Cover 2) ( IRDAN100RP0001V01201920/A0026V01202425 ) 1500  Less  Deduct 20% No Claim Bonus   -1000 Add: TOTAL OWN DAMAGE PREMIUM (A)   7500`);
        assert.deepEqual(priced(s), [["zero_depreciation", 2000], ["ev_protect", 1500]]);
        assert.deepEqual(s.reconciliation, { named: 3500, ncb: -1000, unexplained: 0 });
    });

    test("ICICI Lombard from a scan: one cover to a row", () => {
        const s = scan(`${PAD}\nBasic OD Premium | 500 | Basic Third Party Liability | 3000\nIL Smart Assist | 1000 | Total | 3000\nSmart Saver | 100 | Legal Liability to Paid Driver | 50\nSub Total | 1600 | Sub-Total | 50\nTotal Own Damage Premium(A) | 1600 | Total Liability Premium(B) | 3050\n`);
        assert.deepEqual(priced(s), [["il_smart_assist", 1000], ["smart_saver", 100]]);
    });
});
