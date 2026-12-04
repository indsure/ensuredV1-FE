import { test } from "node:test";
import assert from "node:assert/strict";
import { cityForSearch, hasHindiLetters, hospitalSearchWords, insurerSlug, nameHasWords, searchFindsByName } from "../../../shared/hospitalMatch";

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

test("typed hospital names become the words the search reads", () => {
    // Initials are joined, the way "Kem Hospital" is written on other lists.
    assert.equal(hospitalSearchWords("K.E.M. Hospital"), "kem");
    assert.equal(hospitalSearchWords("K E M"), "kem");
    assert.equal(hospitalSearchWords("Dr. Y.S.R Hospital"), "dr ysr");
    // The city's own words go: the search matches the city as well as the name.
    assert.equal(hospitalSearchWords("Ruby Hall Pune", "Pune"), "ruby hall");
    assert.equal(hospitalSearchWords("Ruby Hall Clinic, Navi Mumbai", "Navi Mumbai"), "ruby hall");
    // ...unless nothing else is left.
    assert.equal(hospitalSearchWords("Pune Hospital", "Pune"), "pune");
    // Filler words go, unless they are all there is.
    assert.equal(hospitalSearchWords("Bombay Hospital Pvt Ltd"), "bombay");
    assert.equal(hospitalSearchWords("Hospital"), "hospital");
    // Hindi letters and single letters are ignored by the search, so by us too.
    assert.equal(hospitalSearchWords("बॉम्बे अस्पताल"), "");
    assert.equal(hasHindiLetters("बॉम्बे अस्पताल"), true);
    assert.equal(hasHindiLetters("Bombay Hospital"), false);
    assert.equal(hospitalSearchWords("Bombay अस्पताल"), "bombay");
    assert.equal(hospitalSearchWords("   "), "");
});

test("a returned name counts only when every word starts a word in it", () => {
    assert.equal(nameHasWords("K E M Hospital", "kem"), true);
    assert.equal(nameHasWords("Kem Hospital", "kem"), true);
    assert.equal(nameHasWords("K.E.M. Hospital", "kem"), true);
    assert.equal(nameHasWords("Nankem Hospital", "kem"), false);
    assert.equal(nameHasWords("Sai Hospital", "sai"), true);
    assert.equal(nameHasWords("Rasai Eye Care", "sai"), false);
    assert.equal(nameHasWords("Bombay Hospital", "bombay"), true);
    assert.equal(nameHasWords("Ruby Hall Clinic", "ruby hall"), true);
    assert.equal(nameHasWords("Ruby Clinic", "ruby hall"), false);
    // The old false "on the list": three letters found anywhere in a long name.
    assert.equal(nameHasWords("Dr. Makan Surgical Maternity & Accident Hospital", "kem"), false);
    assert.equal(nameHasWords("Anything", ""), false);
});

test("telling a name match from the search's fall-back to addresses", () => {
    assert.equal(searchFindsByName({ name: "Ruby Hall Clinic", city: "Pune" }, "ruby hall"), true);
    // The search also matches the city, as it does on the server.
    assert.equal(searchFindsByName({ name: "Jehangir Hospital", city: "Pune" }, "pune"), true);
    // Found only by its address: not a name match.
    assert.equal(searchFindsByName({ name: "Sahyadri Hospital", city: "Pune" }, "ruby hall"), false);
    assert.equal(searchFindsByName({ name: "Nankem Hospital", city: "Coonoor" }, "kem"), true);
});
