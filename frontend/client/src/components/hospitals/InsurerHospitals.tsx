import { useState } from "react";
import { Hospital as HospitalIcon } from "lucide-react";
import { useLanguage } from "@/i18n/LanguageContext";
import { useCityCounts } from "@/lib/hospitals";
import { HospitalPanel } from "@/components/hospitals/HospitalPanel";
import { insurerSlug } from "@shared/hospitalMatch";

/*
 * One line for one insurer in one city: "384 hospitals in Pune on Star Health's
 * list" and a button that opens the list. Used by the calculator's plan picks,
 * the customer page and compare. Every line in a page shares one cached city
 * search, so ten lines still cost one call.
 *
 * Renders nothing when the insurer is not one we hold a list for, the city is
 * missing or unknown, or the count is 0, unless `showNoList` asks it to say so.
 */
export function InsurerHospitals({ insurer, city, showNoList = false, className = "" }: {
    /** Insurer as written anywhere (catalogue name, policy, typed by the advisor). */
    insurer: string | null | undefined;
    city: string | null | undefined;
    /** Say "We hold no hospital list for X" instead of rendering nothing. */
    showNoList?: boolean;
    className?: string;
}) {
    const { t } = useLanguage();
    const slug = insurerSlug(insurer);
    const counts = useCityCounts(slug ? city : null);
    const [open, setOpen] = useState(false);

    if (!slug) {
        return showNoList && insurer
            ? <p className={`text-[14px] text-slate-500 ${className}`}>{t("hosp_line.no_list", { ins: insurer })}</p>
            : null;
    }
    if (counts.state !== "ok") return null;
    const meta = counts.meta.find((m) => m.slug === slug);
    const n = counts.counts[slug] ?? 0;
    if (!meta) return null;
    if (n === 0) {
        return showNoList
            ? <p className={`text-[14px] text-slate-500 ${className}`}>{t("hosp_line.none", { ins: meta.label, city: counts.city })}</p>
            : null;
    }

    return (
        <div className={`flex flex-wrap items-center gap-x-3 gap-y-2 ${className}`}>
            <HospitalIcon className="w-4 h-4 shrink-0 text-[#0D9488]" aria-hidden="true" />
            <p className="flex-1 min-w-[12rem] text-[14px] text-slate-700">
                {t(n === 1 ? "hosp_line.on_list_1" : "hosp_line.on_list", { n: n.toLocaleString("en-IN"), city: counts.city, ins: meta.label })}
            </p>
            <button
                type="button"
                onClick={() => setOpen(true)}
                className="shrink-0 min-h-[44px] px-3.5 rounded-xl border border-[#0D9488]/40 bg-white text-[14px] font-semibold text-[#0f766e] hover:bg-teal-50"
            >
                {t("hosp_line.see")}
            </button>
            <HospitalPanel
                open={open}
                onOpenChange={setOpen}
                insurer={slug}
                insurerLabel={meta.label}
                listDate={meta.listDate}
                city={counts.city}
            />
        </div>
    );
}
