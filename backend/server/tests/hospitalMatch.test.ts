import { test } from "node:test";
import assert from "node:assert/strict";
import { cityForSearch, insurerSlug } from "../../../shared/hospitalMatch";

test("insurer names map to the lists we hold", () => {
    const cases: [string, string | null][] = [
        ["Star Health and Allied Insurance Co Ltd", "star_health"],
        ["HDFC ERGO General Insurance", "hdfc_ergo"],
        ["Apollo Munich Health Insurance", "hdfc_ergo"],
        ["ICICI Lombard General Insurance Company Limited", "icici_lombard"],
        ["Tata AIG General Insurance", "tata_aig"],
        ["TATA-AIG", "tata_aig"],
        ["TataAIG", "tata_aig"],
        ["Bajaj Allianz General Insurance", "bajaj_allianz"],
        ["Care Health Insurance", "care_health"],
        ["Niva Bupa Health Insurance", "niva_bupa"],
        ["ManipalCigna Health Insurance", "manipal_cigna"],
        ["Zuno General Insurance (formerly Edelweiss General)", "zuno"],
        // Life insurers share brand words but their lists are not ours.
        ["HDFC Life Insurance", null],
        ["ICICI Prudential Life", null],
        ["Bajaj Allianz Life", null],
        ["Reliance Nippon Life", null],
        ["Edelweiss Tokio Life", null],
        // "life" inside another word is not a life insurer.
        ["Star Health Lifeline plan", "star_health"],
        // Short names advisors type into the claim and customer forms.
        ["Star", "star_health"],
        ["Care", "care_health"],
        ["Tata", "tata_aig"],
        ["ABHI", "aditya_birla"],
        ["Tata AIA Life", null],
        ["Startup Health Co", null],
        ["New India Assurance", null],
        ["", null],
        [null as unknown as string, null],
    ];
    for (const [name, slug] of cases) assert.equal(insurerSlug(name), slug, name);
});

test("cities are cut down to a name the search knows", () => {
    const cases: [string, string | null][] = [
        ["Pune, Maharashtra", "Pune"],
        ["Pune 411001", "Pune"],
        ["Pune-411001", "Pune"],
        ["Mumbai Suburban", "Mumbai"],
        ["Bangalore Urban", "Bangalore"],
        ["Indore, MP", "Indore"],
        // Lower-case "s" and "d" must survive (a stripped regex once ate them).
        ["Nashik", "Nashik"],
        ["Mysuru", "Mysuru"],
        ["Jamshedpur", "Jamshedpur"],
        ["Visakhapatnam", "Visakhapatnam"],
        ["Hyderabad", "Hyderabad"],
        ["Navi Mumbai", "Navi Mumbai"],
        ["", null],
        ["X", null],
    ];
    for (const [raw, city] of cases) assert.equal(cityForSearch(raw), city, raw);
});
