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

/* ── Hospital names ──
 * The search (filter_engine.ts) keeps only a-z and 0-9, drops words under 2
 * letters, and matches every word anywhere in "name | city"; when nothing
 * matches that way it matches addresses instead. These read a typed name the
 * way the search does, then judge each returned name more strictly, so a check
 * never says "on the list" for a hospital that only shares a few letters. */

/** Words every list spells differently ("Hospital" vs "Hospitals", "Pvt Ltd").
 *  The search wants every word, so these only cause false misses. */
const NAME_FILLER = new Set(["hospital", "hospitals", "clinic", "clinics", "pvt", "private", "ltd", "limited", "the", "and", "of"]);

/** Lower-case English letters and digits, the way the search reads text. */
export const searchNorm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** Hindi letters: the lists are in English, so the search ignores these. */
export const hasHindiLetters = (s: string) => /[ऀ-ॿ]/.test(s);

/** searchNorm as words, initials joined: "K.E.M. Hospital" and "K E M Hospital"
 *  both give ["kem", "hospital"], the way "Kem Hospital" reads. */
export function nameWords(s: string): string[] {
    const out: string[] = [];
    let run = "";
    for (const w of searchNorm(s).split(" ")) {
        if (!w) continue;
        if (w.length === 1 && w >= "a" && w <= "z") { run += w; continue; }
        if (run) { out.push(run); run = ""; }
        out.push(w);
    }
    if (run) out.push(run);
    return out;
}

/** A typed hospital name -> the words to search for, space-joined ("" when none).
 *  Drops what the search ignores (one letter, Hindi letters), filler words, and
 *  the city's own words, since the search also matches the city: "Ruby Hall Pune"
 *  searched in Pune would otherwise want "pune" in the name. */
export function hospitalSearchWords(typed: string, city?: string | null): string {
    const words = nameWords(typed).filter((w) => w.length >= 2);
    const cityWords = new Set(city ? nameWords(city) : []);
    const nonFiller = words.filter((w) => !NAME_FILLER.has(w));
    const named = nonFiller.filter((w) => !cityWords.has(w));
    return (named.length ? named : nonFiller.length ? nonFiller : words).slice(0, 8).join(" ");
}

/** Does a hospital's name hold every search word, each at the start of a word?
 *  "sai" finds "Sai Hospital", not "Rasai Eye Care". */
export function nameHasWords(name: string, words: string): boolean {
    const ws = words.split(" ").filter(Boolean);
    const n = ` ${nameWords(name).join(" ")}`;
    return ws.length > 0 && ws.every((w) => n.includes(` ${w}`));
}

/** The search's own test (every word anywhere in "name | city"). When no row it
 *  returned passes, it found nothing by name and fell back to addresses. */
export function searchFindsByName(h: { name: string; city: string }, words: string): boolean {
    const hay = `${searchNorm(h.name)} | ${searchNorm(h.city)}`;
    const ws = words.split(" ").filter((w) => w.length >= 2);
    return ws.length > 0 && ws.every((w) => hay.includes(w));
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
