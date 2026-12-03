import { useLanguage } from "@/i18n/LanguageContext";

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
