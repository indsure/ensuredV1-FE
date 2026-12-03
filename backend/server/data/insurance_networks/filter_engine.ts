import * as fs from 'fs';
import * as path from 'path';
import { fileURLToPath } from 'url';
import { log } from '../../lib/logger';

/**
 * Cashless hospital networks, served from hospitals.json.
 *
 * hospitals.json is built by backend/scripts/build-hospital-networks.mjs from
 * the insurer lists in raw_text/. One row is one hospital, with every insurer
 * whose list includes it, so a count here is a count of hospitals, never a sum
 * of insurer rows (the old data counted a hospital on ten networks ten times).
 */

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

/** [name, address, city, state, pincode, insurer indexes] */
type Row = [string, string, string, string, string | null, number[]];

interface InsurerMeta {
    slug: string;
    label: string;
    /** Date printed on the insurer's list, YYYY-MM-DD. */
    listDate: string | null;
    hospitals: number;
}

interface Payload {
    builtAt: string;
    insurers: InsurerMeta[];
    hospitals: Row[];
}

/** Kind of care, read from the hospital's name; "general" when the name does not say. */
export type HospitalKind = 'eye' | 'maternity' | 'cancer' | 'heart' | 'kidney' | 'bones' | 'dental' | 'multi' | 'general';
export const HOSPITAL_KINDS: HospitalKind[] = ['eye', 'maternity', 'cancer', 'heart', 'kidney', 'bones', 'dental', 'multi', 'general'];

/** "On 12 or more of our 15 lists": a hospital most insurers give cashless at. */
export const WIDELY_ACCEPTED_MIN = 12;

/** First match wins, so a "Multispeciality Eye Hospital" is an eye hospital. */
const KIND_RULES: [HospitalKind, RegExp][] = [
    ['eye', /\b(eye|sight|netra|nethra|netralaya|nethralaya|vision|retina|lasik|ophthalm\w*)\b/i],
    ['maternity', /\b(maternity|mother|motherhood|cradle|cloud ?nine|women|womens|children|childrens|child|kids|ivf|fertility|matru)\b/i],
    ['cancer', /\b(cancer|onco\w*|tumou?r)\b/i],
    ['heart', /\b(heart|cardi\w*)\b/i],
    ['kidney', /\b(kidney|nephro\w*|dialysis|urolog\w*|uro)\b/i],
    ['bones', /\b(ortho\w*|bone|joint|spine)\b/i],
    ['dental', /\b(dental|dentist\w*)\b/i],
    ['multi', /\b(multi ?speciality|multi ?specialty|multispeciality|multispecialty|super ?speciality|super ?specialty|superspeciality|medical college|institute of medical)\b/i],
];
export function kindFromName(name: string): HospitalKind {
    return (KIND_RULES.find(([, re]) => re.test(name)) ?? ['general'])[0];
}

export interface HospitalOut {
    /** Stable while the hospital's name, pincode and city stay the same. */
    id: string;
    kind: HospitalKind;
    /** On WIDELY_ACCEPTED_MIN or more of our lists. */
    wide: boolean;
    /** Area name for the pincode, from India Post's directory, when we have it. */
    area: string | null;
    /** Centre of the pincode (not the hospital itself), when India Post gives one. */
    lat: number | null;
    lng: number | null;
    name: string;
    address: string;
    city: string;
    state: string;
    pincode: string | null;
    insurers: string[];
}

interface InsurerCount {
    insurer_slug: string;
    hospital_count: number;
}

let data: Payload | null = null;
let slugToIdx = new Map<string, number>();
let byPin = new Map<string, number[]>();
let byCity = new Map<string, number[]>(); // key: lower-case city
let byState = new Map<string, number[]>(); // key: lower-case state
let cityName = new Map<string, string>(); // lower-case -> stored spelling
let stateName = new Map<string, string>();
let haystack: string[] = []; // lower-case "name | city | address" per row
let nameLower: string[] = [];
let nameCity: string[] = []; // lower-case "name | city" per row
/**
 * pincodes.json, built by backend/scripts/build-pincodes.mjs from India Post's
 * All India Pincode Directory (data.gov.in, GODL): pincode -> [lat, lng, area].
 * Optional: without it the finder works, just with no area names or map.
 */
type PinInfo = { lat: number | null; lng: number | null; area: string | null };
let pinInfo = new Map<string, PinInfo>();
let pinSource: { source: string; updated: string | null } | null = null;
let idOf: string[] = [];
let kindOf: HospitalKind[] = [];
let byId = new Map<string, number>();

/** FNV-1a, so a hospital's id survives a rebuild of hospitals.json that keeps
 *  its name, pincode and city, and a shared link keeps working. */
function hashId(s: string): string {
    let h = 0x811c9dc5;
    for (let i = 0; i < s.length; i++) {
        h ^= s.charCodeAt(i);
        h = Math.imul(h, 0x01000193) >>> 0;
    }
    return h.toString(36).padStart(7, '0');
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/**
 * Old or alternate names a person (or a policy PDF) may use for a city that
 * hospitals.json stores under its current name. Keep in step with
 * CITY_ALIASES in backend/scripts/build-hospital-networks.mjs.
 */
const CITY_ALIASES: Record<string, string> = {
    bangalore: 'bengaluru', bengaluruurban: 'bengaluru', bangaloreurban: 'bengaluru',
    gurgaon: 'gurugram', bombay: 'mumbai', greatermumbai: 'mumbai', navimumbai: 'navi mumbai',
    calcutta: 'kolkata', madras: 'chennai', poona: 'pune', newdelhi: 'delhi',
    trivandrum: 'thiruvananthapuram', cochin: 'kochi', ernakulam: 'kochi', baroda: 'vadodara',
    vizag: 'visakhapatnam', vishakhapatnam: 'visakhapatnam', mysore: 'mysuru', mangalore: 'mangaluru',
    belgaum: 'belagavi', hubli: 'hubballi', allahabad: 'prayagraj', gulbarga: 'kalaburagi',
    trichy: 'tiruchirappalli', tiruchirapalli: 'tiruchirappalli',
};
function cityKey(city: string): string {
    const lower = city.trim().toLowerCase().replace(/\s+/g, ' ');
    return CITY_ALIASES[lower.replace(/[^a-z]/g, '')] ?? lower;
}

function push(map: Map<string, number[]>, key: string, i: number) {
    const list = map.get(key);
    if (list) list.push(i);
    else map.set(key, [i]);
}

function ensureLoaded(): Payload | null {
    if (data) return data;
    try {
        const start = Date.now();
        const file = path.join(__dirname, 'hospitals.json');
        const payload: Payload = JSON.parse(fs.readFileSync(file, 'utf-8'));
        const pinFile = path.join(__dirname, 'pincodes.json');
        if (fs.existsSync(pinFile)) {
            const raw = JSON.parse(fs.readFileSync(pinFile, 'utf-8')) as { source: string; updated: string | null; pins: Record<string, [number | null, number | null, string | null]> };
            pinSource = { source: raw.source, updated: raw.updated };
            for (const [pin, [lat, lng, area]] of Object.entries(raw.pins)) pinInfo.set(pin, { lat, lng, area });
        }
        slugToIdx = new Map(payload.insurers.map((m, i) => [m.slug, i]));
        payload.hospitals.forEach((h, i) => {
            const [name, address, city, state, pin] = h;
            if (pin) push(byPin, pin, i);
            const c = city.toLowerCase();
            push(byCity, c, i);
            if (!cityName.has(c)) cityName.set(c, city);
            const s = state.toLowerCase();
            push(byState, s, i);
            if (!stateName.has(s)) stateName.set(s, state);
            nameLower[i] = norm(name);
            nameCity[i] = `${nameLower[i]} | ${norm(city)}`;
            haystack[i] = `${nameLower[i]} | ${norm(city)} | ${norm(address)}`;
            let id = hashId(`${nameLower[i]}|${pin ?? ''}|${c}`);
            for (let n = 2; byId.has(id); n++) id = hashId(`${nameLower[i]}|${pin ?? ''}|${c}|${n}`);
            idOf[i] = id;
            kindOf[i] = kindFromName(name);
            byId.set(id, i);
        });
        data = payload;
        log.info('hospital networks loaded', { hospitals: payload.hospitals.length, ms: Date.now() - start });
    } catch (error) {
        console.error('[hospitals] could not load hospitals.json:', error);
        data = null;
    }
    return data;
}

const toOut = (d: Payload, i: number): HospitalOut => {
    const h = d.hospitals[i];
    const info = h[4] ? pinInfo.get(h[4]) : undefined;
    return {
    id: idOf[i],
    kind: kindOf[i],
    wide: h[5].length >= WIDELY_ACCEPTED_MIN,
    area: info?.area ?? null,
    lat: info?.lat ?? null,
    lng: info?.lng ?? null,
    name: h[0],
    address: h[1],
    city: h[2],
    state: h[3],
    pincode: h[4],
    insurers: h[5].map((k) => d.insurers[k].slug),
    };
};

function countByInsurer(d: Payload, rows: number[]): InsurerCount[] {
    const counts = new Array(d.insurers.length).fill(0);
    for (const i of rows) for (const k of d.hospitals[i][5]) counts[k]++;
    return counts
        .map((n, k) => ({ insurer_slug: d.insurers[k].slug, hospital_count: n }))
        .filter((c) => c.hospital_count > 0)
        .sort((a, b) => b.hospital_count - a.hospital_count);
}

/* ── Meta: insurers, states and cities that actually have hospitals ───── */

export function getNetworkMeta() {
    const d = ensureLoaded();
    if (!d) return null;
    const states = [...byState.entries()]
        .map(([key, rows]) => {
            const cities = new Map<string, number>();
            for (const i of rows) cities.set(d.hospitals[i][2], (cities.get(d.hospitals[i][2]) || 0) + 1);
            return {
                name: stateName.get(key)!,
                hospitals: rows.length,
                cities: [...cities.entries()]
                    .map(([name, hospitals]) => ({ name, hospitals }))
                    .sort((a, b) => a.name.localeCompare(b.name)),
            };
        })
        .sort((a, b) => a.name.localeCompare(b.name));
    return {
        builtAt: d.builtAt,
        totals: {
            hospitals: d.hospitals.length,
            insurers: d.insurers.length,
            cities: byCity.size,
            pincodes: byPin.size,
        },
        insurers: d.insurers,
        states,
        pincodes: pinSource,
    };
}

/* ── Search ───────────────────────────────────────────────────────────── */

export interface SearchParams {
    /** Insurer slugs the person picked. */
    insurers?: string[];
    /** "any": a hospital any picked insurer lists. "all": every picked insurer lists it. */
    match?: 'any' | 'all';
    q?: string;
    state?: string;
    city?: string;
    pincode?: string;
    /** Pincodes to keep, inside the city or pincode already searched. */
    areas?: string[];
    sort?: 'insurers' | 'name';
    /** Only this kind of care. */
    kind?: HospitalKind;
    /** Only hospitals on WIDELY_ACCEPTED_MIN or more lists. */
    wide?: boolean;
    offset?: number;
    limit?: number;
}

export function isKnownInsurer(slug: string) {
    ensureLoaded();
    return slugToIdx.has(slug);
}

export function isKnownPlace(kind: 'state' | 'city', name: string) {
    ensureLoaded();
    return kind === 'state' ? byState.has(name.trim().toLowerCase()) : byCity.has(cityKey(name));
}

/**
 * Hospitals matching a place and/or a name. Every query word must appear in
 * the hospital's name or city (the address only when no name matches), so
 * "ruby hall pune" and "ruby pune" both work.
 *
 * Counts come back at each stage so the page can label its filters without
 * a second request: totalAnyInsurer (place + name), anyCount / allCount
 * (with the picked insurers), pinCounts (before the area filter), total.
 */
export function searchHospitals(p: SearchParams) {
    const d = ensureLoaded();
    if (!d) return null;
    const limit = Math.min(Math.max(p.limit ?? 25, 1), 50);
    const offset = Math.min(Math.max(p.offset ?? 0, 0), 5000);
    const wanted = (p.insurers ?? []).map((s) => slugToIdx.get(s)).filter((i): i is number => i !== undefined);
    const takesAny = (i: number) => wanted.some((k) => d.hospitals[i][5].includes(k));
    const takesAll = (i: number) => wanted.every((k) => d.hospitals[i][5].includes(k));
    const takes = p.match === 'all' ? takesAll : takesAny;

    // 1. Narrow by place.
    let pool: number[] | null = null;
    if (p.pincode) pool = byPin.get(p.pincode) ?? [];
    else if (p.city) pool = byCity.get(cityKey(p.city)) ?? [];
    else if (p.state) pool = byState.get(p.state.toLowerCase()) ?? [];
    if (pool && p.state && (p.city || p.pincode)) {
        const s = p.state.toLowerCase();
        pool = pool.filter((i) => d.hospitals[i][3].toLowerCase() === s);
    }

    // 2. Narrow by name. Name and city first: an address that says "Adjacent
    // To Ruby Hall Clinic" must not answer a search for Ruby Hall.
    const words = norm(p.q ?? '').split(' ').filter((w) => w.length >= 2).slice(0, 8);
    const source = pool ?? d.hospitals.map((_, i) => i);
    let matched = words.length
        ? source.filter((i) => words.every((w) => nameCity[i].includes(w)))
        : source.slice();
    if (words.length && matched.length === 0) {
        matched = source.filter((i) => words.every((w) => haystack[i].includes(w)));
    }

    const insurerCounts = countByInsurer(d, matched);
    const totalAnyInsurer = matched.length;

    // 3. The four filters: insurers (any or all), area, kind of care and
    // "widely accepted". Each filter's counts respect the other three, so the
    // number on a choice is what tapping it would show.
    const pre = matched;
    const areas = new Set(p.areas ?? []);
    const isWide = (i: number) => d.hospitals[i][5].length >= WIDELY_ACCEPTED_MIN;
    const insOk = (i: number) => !wanted.length || takes(i);
    const areaOk = (i: number) => !areas.size || areas.has(d.hospitals[i][4] ?? '');
    const kindOk = (i: number) => !p.kind || kindOf[i] === p.kind;
    const wideOk = (i: number) => !p.wide || isWide(i);

    const others3 = (i: number) => areaOk(i) && kindOk(i) && wideOk(i);
    const anyCount = wanted.length ? pre.filter((i) => takesAny(i) && others3(i)).length : pre.filter(others3).length;
    const allCount = wanted.length ? pre.filter((i) => takesAll(i) && others3(i)).length : pre.filter(others3).length;

    const perPin = new Map<string, number>();
    for (const i of pre) {
        if (!(insOk(i) && kindOk(i) && wideOk(i))) continue;
        const pin = d.hospitals[i][4];
        if (pin) perPin.set(pin, (perPin.get(pin) || 0) + 1);
    }
    const pinCounts = [...perPin.entries()]
        .map(([pin, count]) => {
            const info = pinInfo.get(pin);
            return { pin, count, area: info?.area ?? null, lat: info?.lat ?? null, lng: info?.lng ?? null };
        })
        .sort((a, b) => b.count - a.count || a.pin.localeCompare(b.pin));

    const kindCounts: Record<string, number> = {};
    for (const i of pre) if (insOk(i) && areaOk(i) && wideOk(i)) kindCounts[kindOf[i]] = (kindCounts[kindOf[i]] || 0) + 1;
    const wideCount = pre.filter((i) => insOk(i) && areaOk(i) && kindOk(i) && isWide(i)).length;
    const beforeKindWide = pre.filter((i) => insOk(i) && areaOk(i)).length;

    matched = pre.filter((i) => insOk(i) && areaOk(i) && kindOk(i) && wideOk(i));

    // 4. Order.
    const byName = (a: number, b: number) => d.hospitals[a][0].localeCompare(d.hospitals[b][0]);
    if (p.sort === 'name') {
        matched.sort(byName);
    } else if (words.length) {
        const score = (i: number) => words.filter((w) => nameLower[i].includes(w)).length;
        matched.sort((a, b) => score(b) - score(a) || d.hospitals[b][5].length - d.hospitals[a][5].length || byName(a, b));
    } else {
        // Hospitals on more networks first: they are the larger, better-known ones.
        matched.sort((a, b) => d.hospitals[b][5].length - d.hospitals[a][5].length || byName(a, b));
    }

    // 6. A pincode with few matches: offer others in the same postal area.
    let nearby: { total: number; results: HospitalOut[] } | null = null;
    if (p.pincode && matched.length < 10) {
        const prefix = p.pincode.slice(0, 4);
        const target = Number(p.pincode);
        const pins = [...byPin.keys()]
            .filter((pin) => pin !== p.pincode && pin.startsWith(prefix))
            .sort((a, b) => Math.abs(Number(a) - target) - Math.abs(Number(b) - target));
        let rows: number[] = [];
        for (const pin of pins) rows.push(...byPin.get(pin)!);
        if (words.length) rows = rows.filter((i) => words.every((w) => haystack[i].includes(w)));
        if (wanted.length) rows = rows.filter(takes);
        if (rows.length) nearby = { total: rows.length, results: rows.slice(0, 10).map((i) => toOut(d, i)) };
    }

    return {
        total: matched.length,
        totalAnyInsurer,
        anyCount,
        allCount,
        offset,
        limit,
        results: matched.slice(offset, offset + limit).map((i) => toOut(d, i)),
        insurerCounts,
        pinCounts,
        kindCounts,
        wideCount,
        beforeKindWide,
        nearby,
    };
}

/** One hospital by its id, with the insurers whose lists do not include it. */
export function getHospital(id: string) {
    const d = ensureLoaded();
    if (!d) return null;
    const i = byId.get(id);
    if (i === undefined) return undefined;
    const h = toOut(d, i);
    // Other hospitals in the same pincode, widest network first.
    const pin = d.hospitals[i][4];
    const samePin = pin ? (byPin.get(pin) ?? []).filter((j) => j !== i) : [];
    samePin.sort((a, b) => d.hospitals[b][5].length - d.hospitals[a][5].length || d.hospitals[a][0].localeCompare(d.hospitals[b][0]));
    return {
        hospital: h,
        notOn: d.insurers.filter((m) => !h.insurers.includes(m.slug)).map((m) => m.slug),
        insurers: d.insurers,
        samePinTotal: samePin.length,
        samePin: samePin.slice(0, 6).map((j) => toOut(d, j)),
    };
}

/* ── Use my location ──────────────────────────────────────────────────── */

/**
 * The pincode with hospitals whose centre is closest to a point. The point
 * is used for this one calculation and never stored or logged.
 */
export function nearestPincode(lat: number, lng: number) {
    const d = ensureLoaded();
    if (!d) return null;
    const rad = Math.PI / 180;
    let best: { pin: string; km: number } | null = null;
    for (const pin of byPin.keys()) {
        const info = pinInfo.get(pin);
        if (info?.lat == null || info.lng == null) continue;
        const dLat = (info.lat - lat) * rad;
        const dLng = (info.lng - lng) * rad;
        const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat * rad) * Math.cos(info.lat * rad) * Math.sin(dLng / 2) ** 2;
        const km = 12742 * Math.asin(Math.sqrt(a));
        if (!best || km < best.km) best = { pin, km };
    }
    if (!best) return undefined;
    const first = d.hospitals[byPin.get(best.pin)![0]];
    return {
        pincode: best.pin,
        area: pinInfo.get(best.pin)?.area ?? null,
        city: first[2],
        state: first[3],
        km: Math.round(best.km * 10) / 10,
    };
}

/* ── Kept for the old /find-provider page on main (indsure.in) ─────────── */

/**
 * Up to `limit` hospital names for a city or pincode, the shape the old
 * InsurerCard reads. The EC2 backend serves both beta (new page) and prod
 * (old page), so this stays until main ships the new page.
 */
export function getHospitalSamples(params: { city?: string; pincode?: string; limit?: number }) {
    const d = ensureLoaded();
    if (!d) return [];
    const limit = Math.min(Math.max(params.limit || 10, 1), 20);
    const pool = params.pincode ? byPin.get(params.pincode) : params.city ? byCity.get(cityKey(params.city)) : undefined;
    if (!pool) return [];
    return [...pool]
        .sort((a, b) => d.hospitals[b][5].length - d.hospitals[a][5].length)
        .slice(0, limit)
        .map((i) => ({ hospital_name: d.hospitals[i][0], address: d.hospitals[i][1], insurer_slug: d.insurers[d.hospitals[i][5][0]].slug }));
}

/* ── Area summary, kept for the policy report ─────────────────────────── */

interface FilterParams {
    state?: string;
    city?: string;
    pincode?: string;
}

/**
 * Shape kept from the old engine because PolicyAuditReport reads it:
 * cityLevel / pincodeLevel rows with per-insurer counts. unique_hospital_count
 * is now real; before it was missing and callers added the insurer counts up.
 */
export function filterHospitalNetwork(params: FilterParams) {
    const d = ensureLoaded();
    const empty = { cityLevel: [] as any[], pincodeLevel: [] as any[] };
    if (!d) return empty;

    let pool: number[];
    if (params.pincode) pool = byPin.get(params.pincode) ?? [];
    else if (params.city) pool = byCity.get(cityKey(params.city)) ?? [];
    else if (params.state) pool = byState.get(params.state.trim().toLowerCase()) ?? [];
    else return empty;

    const group = (keyOf: (h: Row) => string | null) => {
        const groups = new Map<string, number[]>();
        for (const i of pool) {
            const k = keyOf(d.hospitals[i]);
            if (k) push(groups, k, i);
        }
        return [...groups.entries()]
            .map(([k, rows]) => ({ key: k, unique_hospital_count: rows.length, insurers: countByInsurer(d, rows) }))
            .sort((a, b) => b.unique_hospital_count - a.unique_hospital_count);
    };

    const cityLevel = params.pincode ? [] : group((h) => h[2]).map(({ key, ...r }) => ({ city: key, ...r }));
    const pincodeLevel = params.state && !params.city && !params.pincode
        ? []
        : group((h) => h[4]).map(({ key, ...r }) => ({ pincode: key, ...r }));
    return { cityLevel, pincodeLevel };
}
