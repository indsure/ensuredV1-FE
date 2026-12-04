import { useEffect, useState } from "react";
import { useLanguage } from "@/i18n/LanguageContext";
import { apiFetch } from "@/lib/api";
import { cityForSearch } from "@shared/hospitalMatch";

/** Shared by the hospital finder (/find-provider) and a hospital's own page. */

export interface InsurerMeta {
    slug: string;
    label: string;
    /** Date printed on the insurer's list, YYYY-MM-DD. */
    listDate: string | null;
    hospitals: number;
}

/** Kind of care, read from the hospital's name on the server. */
export type HospitalKind = "eye" | "maternity" | "cancer" | "heart" | "kidney" | "bones" | "dental" | "multi" | "general";
/** Order the kinds appear in filters; "general" is never offered as a filter. */
export const KIND_ORDER: HospitalKind[] = ["eye", "maternity", "multi", "heart", "cancer", "kidney", "bones", "dental"];

export interface Hospital {
    id: string;
    kind: HospitalKind;
    /** On 12 or more of our 15 lists. */
    wide: boolean;
    /** India Post area name for the pincode, when known. */
    area: string | null;
    /** Centre of the pincode, not the hospital itself. */
    lat: number | null;
    lng: number | null;
    name: string;
    address: string;
    city: string;
    state: string;
    pincode: string | null;
    insurers: string[];
}

const OLD_LIST_DAYS = 365;

export function mapsUrl(h: Pick<Hospital, "name" | "address" | "city" | "pincode">) {
    const query = [h.name, h.address, h.city, h.pincode].filter(Boolean).join(", ");
    return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
}

/** "8 Dec 2025" in the reader's language, and whether a list is over a year old. */
export function useListDates() {
    const { locale } = useLanguage();
    const fmtDate = (iso: string | null) => {
        if (!iso) return "";
        return new Date(`${iso}T00:00:00`).toLocaleDateString(locale === "hi" ? "hi-IN" : "en-IN", { day: "numeric", month: "short", year: "numeric" });
    };
    const isOld = (iso: string | null) => !!iso && (Date.now() - new Date(`${iso}T00:00:00`).getTime()) / 86400000 > OLD_LIST_DAYS;
    return { fmtDate, isOld };
}

/* ── Shared reads for the portal (calculator, compare, customer, claims) ──
 * The API allows 300 calls per 15 minutes per address, for the whole portal.
 * So one page asks once per city (one call carries every insurer's count) and
 * repeats of the same address within a page load are answered from memory. */

/** A 400 from the search: the city is not one the lists know. */
export class UnknownPlace extends Error {}

const cache = new Map<string, Promise<any>>();
/** GET once per page load. A failure is forgotten, so a later try asks again. */
export function getHospitalsJson(url: string): Promise<any> {
    let p = cache.get(url);
    if (!p) {
        p = apiFetch(url).then(async (r) => {
            if (r.status === 400) throw new UnknownPlace(url);
            if (!r.ok) throw new Error(String(r.status));
            return r.json();
        });
        p.catch(() => cache.delete(url));
        cache.set(url, p);
    }
    return p;
}

export async function fetchInsurerMeta(): Promise<InsurerMeta[]> {
    const m = await getHospitalsJson("/api/hospitals/meta");
    return m.insurers ?? [];
}

export interface CitySearch {
    total: number;
    totalAnyInsurer: number;
    results: Hospital[];
    insurerCounts: { insurer_slug: string; hospital_count: number }[];
}

/** One search of a city (and, optionally, a name), all insurers at once. */
export function searchCity(city: string | null, q?: string): Promise<CitySearch> {
    const p = new URLSearchParams();
    if (city) p.set("city", city);
    if (q) p.set("q", q);
    return getHospitalsJson(`/api/hospitals/search?${p}`);
}

export type CityCounts =
    | { state: "none" }        // no city given
    | { state: "loading" }
    | { state: "unknown"; city: string } // the lists do not know this place
    | { state: "failed" }
    | { state: "ok"; city: string; counts: Record<string, number>; any: number; meta: InsurerMeta[] };

/* "Try again" after a failed call (a busy minute, a 429): every count on the
 * page asks again together, so cells and their section never disagree. The
 * failed call is already gone from the cache, so this is one new call. */
const retryListeners = new Set<() => void>();
export function retryHospitalCounts() { retryListeners.forEach((f) => f()); }

/** How many hospitals in a city are on each insurer's list we hold. */
export function useCityCounts(rawCity: string | null | undefined): CityCounts {
    const city = cityForSearch(rawCity);
    const [out, setOut] = useState<CityCounts>(city ? { state: "loading" } : { state: "none" });
    const [attempt, setAttempt] = useState(0);
    useEffect(() => {
        const again = () => setAttempt((a) => a + 1);
        retryListeners.add(again);
        return () => { retryListeners.delete(again); };
    }, []);
    useEffect(() => {
        if (!city) { setOut({ state: "none" }); return; }
        let alive = true;
        setOut({ state: "loading" });
        Promise.all([searchCity(city), fetchInsurerMeta()])
            .then(([s, meta]) => {
                if (!alive) return;
                const counts: Record<string, number> = {};
                for (const c of s.insurerCounts ?? []) counts[c.insurer_slug] = c.hospital_count;
                setOut({ state: "ok", city, counts, any: s.totalAnyInsurer ?? s.total, meta });
            })
            .catch((e) => { if (alive) setOut(e instanceof UnknownPlace ? { state: "unknown", city } : { state: "failed" }); });
        return () => { alive = false; };
    }, [city, attempt]);
    return out;
}
