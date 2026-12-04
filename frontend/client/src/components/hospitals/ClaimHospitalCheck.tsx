import { useEffect, useState } from "react";
import { Hospital as HospitalIcon } from "lucide-react";
import { useLanguage } from "@/i18n/LanguageContext";
import { useAgent } from "@/context/AgentContext";
import { fetchCustomer } from "@/lib/customers";
import { fetchInsurerMeta, searchCity, UnknownPlace, type CitySearch, type Hospital } from "@/lib/hospitals";
import { nameHas, searchWords } from "@/components/hospitals/HospitalPanel";
import { cityForSearch, insurerSlug } from "@shared/hospitalMatch";

/*
 * Claims desk: "Is Bombay Hospital on Star Health's list?" for the claim's own
 * hospital and insurer. Own component because ClaimDetail returns early.
 *
 * A claim has no city field. The city comes from the hospital text when the
 * advisor wrote one ("Bombay Hospital, Indore"), else from the customer. With no
 * city, matches are listed by city and never called "on the list" on their own:
 * "Kokilaben Hospital" across India can be a different hospital.
 */

type Result =
    | { kind: "on"; label: string; city: string; hit: Hospital; more: number; others: number }
    | { kind: "on_cities"; label: string; cities: string }
    | { kind: "other"; label: string; city: string | null; cities: string }
    | { kind: "none"; label: string; city: string | null }
    | { kind: "many"; city: string | null };

/** "Pune (2), Mumbai (1)" */
function cityList(rows: Hospital[]): string {
    const n = new Map<string, number>();
    for (const h of rows) n.set(h.city, (n.get(h.city) ?? 0) + 1);
    return [...n.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([c, k]) => `${c} (${k})`).join(", ");
}

export function ClaimHospitalCheck({ insurer, hospital, customerId }: {
    insurer: string | null;
    hospital: string | null;
    customerId: string | null;
}) {
    const { t } = useLanguage();
    const { agent } = useAgent();
    const slug = insurerSlug(insurer);
    // "Bombay Hospital, Indore" -> name "Bombay Hospital", city "Indore".
    const [namePart, cityPart] = (() => {
        const raw = (hospital ?? "").trim();
        const i = raw.lastIndexOf(",");
        return i > 0 ? [raw.slice(0, i).trim(), cityForSearch(raw.slice(i + 1))] : [raw, null];
    })();
    const words = searchWords(namePart);
    const [result, setResult] = useState<Result | null>(null);

    useEffect(() => {
        setResult(null);
        if (!slug || !words) return;
        let alive = true;
        (async () => {
            try {
                let city = cityPart;
                if (!city && customerId && agent?.agentId) {
                    city = cityForSearch((await fetchCustomer(agent.agentId, customerId).catch(() => null))?.city);
                }
                const meta = await fetchInsurerMeta();
                const label = meta.find((m) => m.slug === slug)?.label ?? insurer ?? "";
                let s: CitySearch;
                try {
                    s = await searchCity(city, words);
                } catch (e) {
                    if (!(e instanceof UnknownPlace) || !city) throw e;
                    city = null; // the lists do not know that place: search all of India
                    s = await searchCity(null, words);
                }
                const named = s.results.filter((h) => nameHas(h.name, words));
                const onList = named.filter((h) => h.insurers.includes(slug));
                let r: Result;
                // Only 25 rows come back: a miss on a cut-short page is not a miss.
                if (onList.length === 0 && s.total > s.results.length) r = { kind: "many", city };
                else if (named.length === 0) r = { kind: "none", label, city };
                else if (onList.length === 0) r = { kind: "other", label, city, cities: cityList(named) };
                // CHL in Indore has two branches on different lists: say so, or the
                // advisor reads "on the list" for the branch the customer is not in.
                else if (city) r = { kind: "on", label, city, hit: onList[0], more: onList.length - 1, others: named.length - onList.length };
                else r = { kind: "on_cities", label, cities: cityList(onList) };
                if (alive) setResult(r);
            } catch {
                /* the check is a help, not the claim: on failure it stays away */
            }
        })();
        return () => { alive = false; };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [slug, words, cityPart, customerId, agent?.agentId]);

    if (!insurer || !hospital) return null;

    let text: string | null = null;
    let tone = "text-slate-700";
    if (!slug) text = t("hosp_line.no_list", { ins: insurer });
    else if (result?.kind === "on") {
        text = t(result.more > 0 ? "hosp_claim.on_more" : "hosp_claim.on", { name: result.hit.name, place: result.hit.area && result.hit.area.toLowerCase() !== result.city.toLowerCase() ? `${result.hit.area}, ${result.city}` : result.city, city: result.city, ins: result.label, n: result.more });
        if (result.others > 0) text += " " + t(result.others === 1 ? "hosp_claim.not_others_1" : "hosp_claim.not_others", { n: result.others, city: result.city });
        tone = "text-emerald-800";
    } else if (result?.kind === "on_cities") {
        text = t("hosp_claim.on_cities", { ins: result.label, cities: result.cities });
        tone = "text-emerald-800";
    } else if (result?.kind === "other") {
        text = result.city
            ? t("hosp_claim.other_city", { name: namePart, ins: result.label, city: result.city })
            : t("hosp_claim.other", { name: namePart, ins: result.label, cities: result.cities });
    } else if (result?.kind === "none") {
        text = result.city
            ? t("hosp_claim.none_city", { name: namePart, city: result.city })
            : t("hosp_claim.none", { name: namePart });
    } else if (result?.kind === "many") {
        text = result.city ? t("hosp_claim.many_city", { name: namePart, city: result.city }) : t("hosp_claim.many", { name: namePart });
    }

    if (!text) return null;
    return (
        <div className="flex items-start gap-2.5 rounded-xl border border-slate-100 bg-slate-50 px-4 py-3" aria-live="polite">
            <HospitalIcon className="mt-0.5 w-4 h-4 shrink-0 text-[#0D9488]" aria-hidden="true" />
            <div className="min-w-0 space-y-1">
                <p className={`text-[15px] ${tone}`}>{text}</p>
                {slug && <p className="text-[14px] text-slate-500">{t("hosp_claim.note")}</p>}
            </div>
        </div>
    );
}
