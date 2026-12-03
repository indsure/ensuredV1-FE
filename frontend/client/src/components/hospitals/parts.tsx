import type { HospitalKind } from "@/lib/hospitals";

/** Colour pair (text, soft background) for each kind of care. */
export const KIND_TONE: Record<HospitalKind, { fg: string; bg: string }> = {
    eye: { fg: "#0F766E", bg: "#E6F4F1" },
    maternity: { fg: "#BE185D", bg: "#FCE8F1" },
    cancer: { fg: "#6D28D9", bg: "#F1EBFD" },
    heart: { fg: "#B91C1C", bg: "#FDECEC" },
    kidney: { fg: "#1D4ED8", bg: "#E8EEFD" },
    bones: { fg: "#9A4A0E", bg: "#FDEBD3" },
    dental: { fg: "#0E7490", bg: "#E3F4F8" },
    multi: { fg: "#1D4ED8", bg: "#E8EEFD" },
    general: { fg: "#57534E", bg: "#F1ECE3" },
};

/** A small line icon for a kind of care. Decorative: the kind is also written out. */
export function KindIcon({ kind, size = 22 }: { kind: HospitalKind; size?: number }) {
    const common = { width: size, height: size, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round" as const, strokeLinejoin: "round" as const, "aria-hidden": true };
    switch (kind) {
        case "eye":
            return <svg {...common}><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" /><circle cx="12" cy="12" r="3" /></svg>;
        case "maternity":
            return <svg {...common}><circle cx="12" cy="7" r="3" /><path d="M8 21v-5a4 4 0 0 1 8 0v5" /></svg>;
        case "cancer":
            return <svg {...common}><path d="M12 3c-2.5 2.5-4 5-4 7.5a4 4 0 0 0 8 0C16 8 14.5 5.5 12 3z" /><path d="M9 15l-3 6M15 15l3 6" /></svg>;
        case "heart":
            return <svg {...common}><path d="M20.8 6.6a5 5 0 0 0-8.8-2.1 5 5 0 0 0-8.8 2.1C2 11 12 20 12 20s10-9 8.8-13.4z" /></svg>;
        case "kidney":
            return <svg {...common}><path d="M9 3C5 3 3 7 4 12s4 9 8 9c2 0 2-2 1-4s-1-4 1-5 2-5-1-7-3-2-4-2z" /></svg>;
        case "bones":
            return <svg {...common}><path d="M7 7l10 10" /><circle cx="5.5" cy="5.5" r="2" /><circle cx="18.5" cy="18.5" r="2" /><circle cx="8" cy="4" r="1.5" /><circle cx="20" cy="16" r="1.5" /></svg>;
        case "dental":
            return <svg {...common}><path d="M7 3c-3 0-4 3-3 6s1 12 3 12 2-6 5-6 3 6 5 6 2-9 3-12-0-6-3-6-3 2-5 2-2-2-5-2z" /></svg>;
        case "multi":
            return <svg {...common} strokeWidth={2.4}><path d="M12 5v14M5 12h14" /></svg>;
        default:
            return <svg {...common}><path d="M4 21V7l8-4 8 4v14" /><path d="M10 21v-5h4v5" /></svg>;
    }
}

/** The finder's header drawing: a hospital under a rising sun. */
export function HospitalIllustration({ className = "" }: { className?: string }) {
    return (
        <svg viewBox="0 0 220 150" className={className} aria-hidden="true">
            <circle cx="168" cy="44" r="26" fill="#FDE7C8" />
            <path d="M12 140 H208" stroke="#D9C7AA" strokeWidth="2" strokeLinecap="round" />
            <rect x="58" y="58" width="104" height="82" rx="8" fill="#FFFFFF" stroke="#0F766E" strokeWidth="2.5" />
            <rect x="92" y="34" width="36" height="30" rx="6" fill="#FFFFFF" stroke="#0F766E" strokeWidth="2.5" />
            <path d="M110 40 V58 M101 49 H119" stroke="#C2410C" strokeWidth="3" strokeLinecap="round" />
            <rect x="98" y="108" width="24" height="32" rx="4" fill="#E6F4F1" stroke="#0F766E" strokeWidth="2" />
            <g fill="#E6F4F1" stroke="#0F766E" strokeWidth="2">
                <rect x="70" y="74" width="16" height="14" rx="3" />
                <rect x="134" y="74" width="16" height="14" rx="3" />
                <rect x="70" y="100" width="16" height="14" rx="3" />
                <rect x="134" y="100" width="16" height="14" rx="3" />
            </g>
            <path d="M30 140 c0-14 8-22 8-22 s8 8 8 22" fill="#E6F4F1" stroke="#0F766E" strokeWidth="2" />
            <path d="M176 140 c0-12 7-19 7-19 s7 7 7 19" fill="#E6F4F1" stroke="#0F766E" strokeWidth="2" />
        </svg>
    );
}
