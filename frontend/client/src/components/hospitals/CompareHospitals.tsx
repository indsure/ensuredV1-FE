import { useEffect, useId, useMemo, useState } from "react";
import { Hospital as HospitalIcon } from "lucide-react";
import { useLanguage } from "@/i18n/LanguageContext";
import { useAgent } from "@/context/AgentContext";
import { useCityCounts } from "@/lib/hospitals";
import type { ComparisonExtra } from "@/components/ComparisonView";
import { shortInsurer } from "@/components/agent/PlanMatch";
import { CountsStatus, HospitalCountCell, NameCheckCell, NameCheckForm, useNameCheck } from "@/components/hospitals/hospitalChecks";
import { cityForSearch, insurerSlug } from "@shared/hospitalMatch";

/*
 * Compare (advisor portal only): cashless hospitals as a section under the
 * comparison table, one column per plan. A city the advisor picks (their
 * profile city to start), each plan's count there, and "Is a hospital on these
 * lists?": one search of the city by name answers every plan at once.
 *
 * Wording as everywhere: "on X's list we hold". A name not found is not proof
 * the hospital refuses cashless.
 */

/** The city box: "Show" sets the city. Rendered twice (table and phone), so the id is per copy. */
function CityForm({ value, onChange, onSubmit }: { value: string; onChange: (v: string) => void; onSubmit: () => void }) {
    const { t } = useLanguage();
    const id = useId();
    return (
        <form className="flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); onSubmit(); }}>
            <label htmlFor={id} className="sr-only">{t("hosp_cmp.city_label")}</label>
            <input
                id={id}
                value={value}
                onChange={(e) => onChange(e.target.value)}
                placeholder={t("hosp_cmp.city_ph")}
                className="min-h-[48px] min-w-[10rem] flex-1 rounded-xl border border-slate-200 bg-white px-3 text-[16px] outline-none focus:border-[#0D9488]"
            />
            <button type="submit" className="min-h-[48px] shrink-0 rounded-xl border border-[#0D9488] bg-white px-4 text-[15px] font-semibold text-[#0f766e] hover:bg-teal-50">
                {t("hosp_cmp.city_btn")}
            </button>
        </form>
    );
}

/** The hospital rows for a comparison, or null when there are no plans. */
export function useCompareHospitalBlock(insurers: (string | null | undefined)[]): ComparisonExtra | null {
    const { t } = useLanguage();
    const { agent } = useAgent();
    const profileCity = cityForSearch(agent?.location);
    const [typedCity, setTypedCity] = useState(() => profileCity ?? "");
    const [city, setCity] = useState<string | null>(() => profileCity);
    const [editing, setEditing] = useState(false);
    const [typedName, setTypedName] = useState("");

    // The advisor profile can arrive after the first render: fill the city then, once.
    useEffect(() => {
        if (profileCity && !city && !typedCity) { setTypedCity(profileCity); setCity(profileCity); }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [profileCity]);

    const key = insurers.map((n) => n ?? "").join("|");
    // Each list we hold once: two Star plans need one search, not two.
    const held = useMemo(() => {
        const out: string[] = [];
        for (const n of insurers) { const s = insurerSlug(n); if (s && !out.includes(s)) out.push(s); }
        return out;
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [key]);
    const counts = useCityCounts(city); // the same cached call every count cell makes
    const { check, run } = useNameCheck(city, held);

    if (insurers.length === 0) return null;

    const shownCity = counts.state === "ok" || counts.state === "unknown" ? counts.city : city;
    const applyCity = () => { setCity(cityForSearch(typedCity)); setEditing(false); };

    const head = (
        <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                <HospitalIcon className="h-5 w-5 text-[#0D9488]" aria-hidden="true" />
                <h3 className="text-[17px] font-bold text-slate-900">
                    {shownCity ? t("hosp_cmp.sec", { city: shownCity }) : t("hosp_cmp.sec_nocity")}
                </h3>
                {city && !editing && (
                    <button
                        type="button"
                        onClick={() => setEditing(true)}
                        className="min-h-[44px] rounded-xl border border-slate-200 bg-white px-3 text-[14px] font-semibold text-[#0f766e] hover:border-[#0D9488]"
                    >
                        {t("hosp_cmp.change_city")}
                    </button>
                )}
            </div>
            {(editing || !city) && <CityForm value={typedCity} onChange={setTypedCity} onSubmit={applyCity} />}
            {!city && <p className="text-[14px] text-slate-500">{t("hosp_cmp.need_city")}</p>}
            <CountsStatus city={city} />
            {/* Above the rows, not in the table's narrow first column. */}
            {held.length > 0 && counts.state === "ok" && (
                <div className="pt-2">
                    <NameCheckForm
                        title={t("hosp_cmp.check", { city: counts.city })}
                        value={typedName}
                        onChange={setTypedName}
                        onRun={() => void run(typedName)}
                        check={check}
                        insurers={insurers}
                        city={counts.city}
                    />
                </div>
            )}
        </div>
    );

    const rows: ComparisonExtra["rows"] = [];
    if (city && shownCity && counts.state !== "unknown" && counts.state !== "failed") {
        rows.push({
            key: "hosp_count",
            label: (
                <div className="space-y-0.5">
                    <p className="text-[15px] font-semibold leading-snug text-slate-800">{t("hosp_cmp.count_q", { city: shownCity })}</p>
                    <p className="text-[14px] text-slate-500">{t("hosp_cmp.count_help")}</p>
                </div>
            ),
            cells: insurers.map((ins, i) => (
                <HospitalCountCell key={i} insurer={ins} label={ins ? shortInsurer(ins) : undefined} city={city} />
            )),
        });
        if (check.state === "done") {
            rows.push({
                key: "hosp_check",
                label: <p className="text-[15px] font-semibold leading-snug text-slate-800 break-words">{t("hosp_cmp.check_row", { name: check.name })}</p>,
                cells: insurers.map((ins, i) => (
                    <NameCheckCell key={i} check={check} insurer={ins} label={ins ? shortInsurer(ins) : undefined} />
                )),
            });
        }
    }

    return {
        id: "hospitals",
        title: t("hosp_cmp.sec_nocity"),
        head,
        rows,
        foot: rows.length > 0 ? <p className="text-[14px] text-slate-500">{t("hosp_panel.note")}</p> : undefined,
    };
}
