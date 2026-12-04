import { useEffect, useMemo, useState } from "react";
import { Hospital as HospitalIcon, Loader2 } from "lucide-react";
import { useLanguage } from "@/i18n/LanguageContext";
import { useAgent } from "@/context/AgentContext";
import { fetchInsurerMeta, searchCity, UnknownPlace, useCityCounts, type Hospital } from "@/lib/hospitals";
import { InsurerHospitals } from "@/components/hospitals/InsurerHospitals";
import { nameHas, searchWords } from "@/components/hospitals/HospitalPanel";
import { cityForSearch, insurerSlug } from "@shared/hospitalMatch";

/*
 * Compare: cashless hospitals for each insurer in the comparison, in a city the
 * advisor picks (their own profile city to start). Plus "Is a hospital on these
 * lists?": one search of the city by name answers every insurer at once.
 *
 * Wording as everywhere: "on X's list we hold". A name not found is not proof
 * the hospital refuses cashless.
 */

type Check =
    | { state: "idle" }
    | { state: "loading" }
    | { state: "failed" }
    | { state: "unknown" }
    | { state: "many"; n: number }
    | { state: "done"; name: string; rows: { label: string; hit: Hospital | null }[] };

export function CompareHospitals({ insurers }: { insurers: (string | null | undefined)[] }) {
    const { t } = useLanguage();
    const { agent } = useAgent();
    const [typedCity, setTypedCity] = useState(() => cityForSearch(agent?.location) ?? "");
    const [city, setCity] = useState<string | null>(() => cityForSearch(agent?.location));
    const [typedName, setTypedName] = useState("");
    const [check, setCheck] = useState<Check>({ state: "idle" });

    // The advisor profile can arrive after the first render: fill the city then, once.
    const profileCity = cityForSearch(agent?.location);
    useEffect(() => {
        if (profileCity && !city && !typedCity) { setTypedCity(profileCity); setCity(profileCity); }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [profileCity]);

    // One entry per list we hold (two Star plans = one Star line), plus the names we hold none for.
    const { held, notHeld } = useMemo(() => {
        const seen = new Set<string>();
        const held: { name: string; slug: string }[] = [];
        const notHeld: string[] = [];
        for (const name of insurers) {
            if (!name) continue;
            const slug = insurerSlug(name);
            if (!slug) { if (!notHeld.includes(name)) notHeld.push(name); continue; }
            if (!seen.has(slug)) { seen.add(slug); held.push({ name, slug }); }
        }
        return { held, notHeld };
    }, [insurers]);
    const counts = useCityCounts(city); // the same cached call the insurer lines make
    const cityUnknown = counts.state === "unknown";

    if (held.length === 0 && notHeld.length === 0) return null;

    const runCheck = async () => {
        const words = searchWords(typedName);
        if (!city || !words) return;
        setCheck({ state: "loading" });
        try {
            const [s, meta] = await Promise.all([searchCity(city, words), fetchInsurerMeta()]);
            const named = s.results.filter((h) => nameHas(h.name, words));
            if (named.length === 0 && s.total > s.results.length) { setCheck({ state: "many", n: s.total }); return; }
            const rows = held.map(({ name, slug }) => ({
                label: meta.find((m) => m.slug === slug)?.label ?? name,
                hit: named.find((h) => h.insurers.includes(slug)) ?? null,
            }));
            // Only 25 rows come back: a miss on a cut-short page is not a miss.
            if (s.total > s.results.length && rows.some((r) => !r.hit)) { setCheck({ state: "many", n: s.total }); return; }
            setCheck({ state: "done", name: typedName.trim(), rows });
        } catch (e) {
            setCheck({ state: e instanceof UnknownPlace ? "unknown" : "failed" });
        }
    };

    const field = "min-h-[48px] rounded-xl border border-slate-200 bg-white px-3 text-[16px] outline-none focus:border-[#0D9488]";
    const btn = "shrink-0 min-h-[48px] px-4 rounded-xl text-[15px] font-semibold";

    return (
        <section className="rounded-2xl border border-slate-100 bg-white p-5 sm:p-6 space-y-5" aria-labelledby="cmp-hosp-h">
            <div>
                <div className="flex items-center gap-2">
                    <HospitalIcon className="w-5 h-5 text-[#0D9488]" aria-hidden="true" />
                    <h3 id="cmp-hosp-h" className="text-lg font-bold text-slate-900">{t("hosp_cmp.title")}</h3>
                </div>
                <p className="mt-1 text-[14px] text-slate-600">{t("hosp_cmp.sub")}</p>
            </div>

            <form
                className="flex flex-wrap gap-2"
                onSubmit={(e) => { e.preventDefault(); setCity(cityForSearch(typedCity)); setCheck({ state: "idle" }); }}
            >
                <label htmlFor="cmp-hosp-city" className="sr-only">{t("hosp_cmp.city_label")}</label>
                <input id="cmp-hosp-city" value={typedCity} onChange={(e) => setTypedCity(e.target.value)} placeholder={t("hosp_cmp.city_ph")} className={`${field} flex-1 min-w-[10rem]`} />
                <button type="submit" className={`${btn} border border-[#0D9488] text-[#0f766e] bg-white hover:bg-teal-50`}>{t("hosp_cmp.city_btn")}</button>
            </form>

            {!city ? (
                <p className="text-[14px] text-slate-500">{t("hosp_cmp.need_city")}</p>
            ) : (
                <div className="space-y-2.5">
                    {held.map(({ name, slug }) => <InsurerHospitals key={slug} insurer={name} city={city} showNoList />)}
                    {cityUnknown && <p className="text-[14px] text-slate-600">{t("hosp_cust.unknown_city", { city })}</p>}
                </div>
            )}
            {notHeld.length > 0 && <p className="text-[14px] text-slate-500">{t("hosp_line.no_list", { ins: notHeld.join(", ") })}</p>}

            {city && held.length > 0 && !cityUnknown && (
                <div className="border-t border-slate-100 pt-4 space-y-3">
                    <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); void runCheck(); }}>
                        <label htmlFor="cmp-hosp-q" className="block text-[15px] font-semibold text-slate-900">{t("hosp_cmp.check", { city })}</label>
                        <div className="flex gap-2">
                            <input id="cmp-hosp-q" type="search" value={typedName} onChange={(e) => setTypedName(e.target.value)} placeholder={t("rpt_hosp.check_ph")} className={`${field} flex-1 min-w-0`} />
                            <button type="submit" className={`${btn} bg-[#0D9488] text-white hover:bg-[#0f766e]`}>{t("rpt_hosp.check_btn")}</button>
                        </div>
                    </form>
                    <div aria-live="polite">
                        {check.state === "loading" && <p className="flex items-center gap-2 text-[14px] text-slate-500"><Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />{t("hosp_panel.loading")}</p>}
                        {check.state === "failed" && <p className="text-[14px] text-slate-600">{t("hosp_panel.failed")}</p>}
                        {check.state === "unknown" && <p className="text-[14px] text-slate-600">{t("hosp_cust.unknown_city", { city })}</p>}
                        {check.state === "many" && <p className="text-[14px] text-slate-600">{t("hosp_cmp.many", { n: check.n.toLocaleString("en-IN") })}</p>}
                        {check.state === "done" && (
                            <ul className="space-y-2">
                                {check.rows.map((r) => (
                                    <li key={r.label} className="flex flex-wrap items-baseline gap-x-2 text-[15px]">
                                        <span className="font-semibold text-slate-900">{r.label}:</span>
                                        {r.hit
                                            ? <span className="text-emerald-700">{t("hosp_cmp.on", { name: r.hit.name, area: r.hit.area || r.hit.city })}</span>
                                            : <span className="text-slate-600">{t("hosp_cmp.not_on", { name: check.name })}</span>}
                                    </li>
                                ))}
                            </ul>
                        )}
                    </div>
                    <p className="text-[14px] text-slate-500">{t("hosp_panel.note")}</p>
                </div>
            )}
        </section>
    );
}
