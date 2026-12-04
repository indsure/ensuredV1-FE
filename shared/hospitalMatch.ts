/**
 * Matching a free-text insurer name or city to the hospital lists we hold
 * (/api/hospitals). Shared by the health report, calculator, compare, customer
 * page and claims desk, and unit-tested in backend/server/tests/hospitalMatch.test.ts.
 */

/** Insurer name as printed on a policy -> the slug in /api/hospitals. Only
 *  insurers whose network list we hold; anything else returns null. */
const INSURER_SLUGS: [RegExp, string][] = [
    [/star health|^star\b/i, "star_health"],
    [/care health|religare|^care\b/i, "care_health"],
    [/niva|max bupa/i, "niva_bupa"],
    [/hdfc|apollo munich/i, "hdfc_ergo"],
    [/icici/i, "icici_lombard"],
    [/aditya birla|\babhi\b/i, "aditya_birla"],
    [/bajaj/i, "bajaj_allianz"],
    [/tata[\s-]*aig|^tata\b/i, "tata_aig"],
    [/reliance/i, "reliance"],
    [/manipal|cigna/i, "manipal_cigna"],
    [/kotak/i, "kotak_general"],
    [/magma/i, "magma_hdi"],
    [/universal sompo/i, "universal_sompo"],
    [/zuno|edelweiss/i, "zuno"],
    [/galaxy/i, "galaxy_health"],
];

/** Life insurers share brand words with the general insurers above (HDFC Life,
 *  ICICI Prudential, Bajaj Allianz Life ...). Their hospital lists are not ours. */
const LIFE_INSURER = /\blife\b|prudential|nippon|tokio/i;

export function insurerSlug(name?: string | null): string | null {
    if (!name || LIFE_INSURER.test(name)) return null;
    return INSURER_SLUGS.find(([re]) => re.test(name))?.[1] ?? null;
}

/** "Pune, Maharashtra" -> "Pune", "Pune 411001" -> "Pune", "Mumbai Suburban" -> "Mumbai".
 *  The search takes a city name on its own. */
export function cityForSearch(raw?: string | null): string | null {
    const c = (raw ?? "")
        .split(",")[0]
        .replace(/[-\s]*\d{6}\b/g, " ")
        .replace(/\s+(suburban|urban|rural|district|city)$/i, "")
        .replace(/\s+/g, " ")
        .trim();
    return c.length >= 2 ? c : null;
}
