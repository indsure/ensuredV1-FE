import { Hospital as HospitalIcon } from "lucide-react";
import { useLanguage } from "@/i18n/LanguageContext";
import { useCityCounts } from "@/lib/hospitals";
import { InsurerHospitals } from "@/components/hospitals/InsurerHospitals";
import { insurerSlug } from "@shared/hospitalMatch";

/*
 * Customer page: "Cashless hospitals near Indore", one line per health insurer
 * the customer holds a live policy with. Own component (not inline hooks) because
 * CustomerDetail returns early while it loads.
 *
 * Hidden when none of the customer's health insurers is one we hold a list for.
 * A missing or unknown city gets a one-line hint with the page's own Edit button,
 * so the advisor knows why nothing shows.
 */
export function CustomerHospitals({ city, insurers, onEditCity }: {
    city: string | null | undefined;
    /** Insurer names on the customer's live health policies. */
    insurers: (string | null | undefined)[];
    onEditCity: () => void;
}) {
    const { t } = useLanguage();
    const counts = useCityCounts(city);

    // One line per list we hold, in the order the policies list them.
    const seen = new Set<string>();
    const held: string[] = [];
    for (const name of insurers) {
        const slug = insurerSlug(name);
        if (name && slug && !seen.has(slug)) { seen.add(slug); held.push(name); }
    }
    if (held.length === 0) return null;
    if (counts.state === "loading" || counts.state === "failed") return null;

    const hint = counts.state === "none"
        ? t("hosp_cust.no_city")
        : counts.state === "unknown"
            ? t("hosp_cust.unknown_city", { city: counts.city })
            : null;

    return (
        <section className="rounded-2xl border border-slate-100 bg-white shadow-sm p-5 sm:p-6" aria-labelledby="cust-hosp-h">
            <div className="flex items-center gap-2 mb-3">
                <HospitalIcon className="w-5 h-5 text-[#0D9488]" aria-hidden="true" />
                <h2 id="cust-hosp-h" className="text-lg font-bold text-slate-900">
                    {counts.state === "ok" ? t("hosp_cust.title", { city: counts.city }) : t("hosp_cust.title_plain")}
                </h2>
            </div>
            {hint ? (
                <div className="flex flex-wrap items-center gap-3">
                    <p className="flex-1 min-w-[14rem] text-[14px] text-slate-600">{hint}</p>
                    <button
                        type="button"
                        onClick={onEditCity}
                        className="shrink-0 min-h-[44px] px-3.5 rounded-xl border border-slate-200 bg-white text-[14px] font-semibold text-slate-700 hover:bg-slate-50"
                    >
                        {t("hosp_cust.edit_city")}
                    </button>
                </div>
            ) : (
                <div className="space-y-2.5">
                    {held.map((name) => (
                        <InsurerHospitals key={name} insurer={name} city={city} showNoList />
                    ))}
                    <p className="pt-1 text-[14px] text-slate-500">{t("hosp_panel.note")}</p>
                </div>
            )}
        </section>
    );
}
