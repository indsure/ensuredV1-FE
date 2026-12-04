import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Check, HelpCircle, Loader2, Minus } from "lucide-react";
import { useLanguage } from "@/i18n/LanguageContext";
import { retryHospitalCounts, searchCity, UnknownPlace, useCityCounts, useListDates, type Hospital } from "@/lib/hospitals";
import { HospitalPanel } from "@/components/hospitals/HospitalPanel";
import { hasHindiLetters, hospitalSearchWords, insurerSlug, nameHasWords, nameWords, searchFindsByName } from "@shared/hospitalMatch";

/*
 * Hospital pieces shared by compare (rows under the comparison table) and the
 * calculator's plan picks (a block per pick):
 *
 *   useNameCheck       one search of the city by name answers every list at once
 *   HospitalCountCell  one insurer's count in one city, with "See the list"
 *   NameCheckCell      one plan's answer to the name check
 *   NameCheckForm      the name box, its button and the spoken answer
 *   CountsStatus       loading / unknown city / failed (with Try again), said once
 *
 * Wording as everywhere: "on X's list we hold". A name not found is not proof
 * the hospital refuses cashless, so a miss is grey, never red.
 */

/** One list's answer: on it, not found on it, or more matches than one search shows. */
export type ListAnswer = { kind: "on"; hit: Hospital } | { kind: "off" } | { kind: "unsure" };

export type NameCheck =
    | { state: "idle" }
    | { state: "loading" }
    | { state: "failed" }
    | { state: "unknown" }
    /** Typed in Hindi letters: the lists are written in English. */
    | { state: "english" }
    /** `several`: more than one hospital name has the words ("Sai" in Pune), so
     *  each green answer names its own hospital and the advisor should read it. */
    | { state: "done"; name: string; answers: Record<string, ListAnswer>; several: boolean };

/** Check a typed hospital name against each list in `slugs`, in one city. */
export function useNameCheck(city: string | null, slugs: string[]) {
    const [check, setCheck] = useState<NameCheck>({ state: "idle" });
    const key = slugs.join("|");
    const ticket = useRef(0);

    // A new city or a new set of plans makes an old answer wrong.
    useEffect(() => { ticket.current++; setCheck({ state: "idle" }); }, [city, key]);

    const run = useCallback(async (typed: string) => {
        if (!city || slugs.length === 0) return;
        const words = hospitalSearchWords(typed, city);
        if (!words) {
            if (hasHindiLetters(typed)) { ticket.current++; setCheck({ state: "english" }); }
            return;
        }
        const mine = ++ticket.current;
        setCheck({ state: "loading" });
        try {
            const s = await searchCity(city, words);
            if (mine !== ticket.current) return; // a newer check, or a new city, won
            // When no row matches by name (or city), the search fell back to
            // addresses: no hospital in the city has this name on any list.
            const byName = s.results.some((h) => searchFindsByName(h, words));
            // Only 25 rows come back. Past them, each list's own count of name
            // matches says whether a miss is sure.
            const cut = byName && s.total > s.results.length;
            // A name holding every typed word wins: "Indore Eye Hospital" in Indore
            // must not go green on any eye centre. Without the city's words
            // ("Ruby Hall Pune" -> Ruby Hall Clinic) only when every row is in view.
            const full = hospitalSearchWords(typed);
            const strict = (w: string) => s.results.filter((h) => nameHasWords(h.name, w));
            let named: Hospital[] = [];
            if (byName) {
                named = strict(full);
                if (named.length === 0 && full !== words && !cut) named = strict(words);
            }
            const onList = new Map((s.insurerCounts ?? []).map((c) => [c.insurer_slug, c.hospital_count]));
            const answers: Record<string, ListAnswer> = {};
            for (const slug of slugs) {
                const hit = named.find((h) => h.insurers.includes(slug));
                answers[slug] = hit
                    ? { kind: "on", hit }
                    : cut && (onList.get(slug) ?? 0) > 0 ? { kind: "unsure" } : { kind: "off" };
            }
            const names = new Set(named.map((h) => `${nameWords(h.name).join(" ")}|${h.area ?? ""}`));
            setCheck({ state: "done", name: typed.trim(), answers, several: names.size > 1 || (cut && named.length > 0) });
        } catch (e) {
            if (mine === ticket.current) setCheck({ state: e instanceof UnknownPlace ? "unknown" : "failed" });
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [city, key]);

    return { check, run };
}

/** A spinner with words for a screen reader. */
function Loading({ className = "" }: { className?: string }) {
    const { t } = useLanguage();
    return (
        <span className={`inline-flex items-center gap-2 text-slate-500 ${className}`}>
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            <span className="sr-only">{t("hosp_panel.loading")}</span>
        </span>
    );
}

/** One insurer's cashless count in one city. Shares the page's one cached city call. */
export function HospitalCountCell({ insurer, label, city }: {
    /** Insurer as written anywhere (catalogue, policy, plan match). */
    insurer: string | null | undefined;
    /** Short name to show when we hold no list for it. */
    label?: string;
    city: string | null;
}) {
    const { t } = useLanguage();
    const { fmtDate, isOld } = useListDates();
    const slug = insurerSlug(insurer);
    const counts = useCityCounts(slug ? city : null);
    const [open, setOpen] = useState(false);

    if (!insurer) return <p className="text-[14px] leading-snug text-slate-600">{t("hosp_cmp.no_insurer")}</p>;
    if (!slug) return <p className="text-[14px] leading-snug text-slate-600">{t("hosp_cmp.cell_no_list", { ins: label || insurer })}</p>;
    if (counts.state === "loading") return <Loading />;
    // Unknown city or a failed call: the section says so once.
    if (counts.state !== "ok") return null;
    const meta = counts.meta.find((m) => m.slug === slug);
    if (!meta) return null;
    const n = counts.counts[slug] ?? 0;
    if (n === 0) return <p className="text-[14px] leading-snug text-slate-600">{t("hosp_cmp.cell_none", { city: counts.city })}</p>;
    const old = isOld(meta.listDate);

    return (
        <div className="flex w-full flex-wrap items-center gap-x-3 gap-y-2">
            <div className="min-w-[6rem] flex-1">
                <p className="text-[15px] text-slate-700">
                    <b className="text-xl font-bold tabular-nums text-slate-900">{n.toLocaleString("en-IN")}</b>{" "}
                    {t(n === 1 ? "hosp_cmp.hospitals_1" : "hosp_cmp.hospitals")}
                </p>
                {meta.listDate && (
                    <p className={`text-[14px] ${old ? "font-semibold text-amber-800" : "text-slate-500"}`}>
                        {t(old ? "hosp_cmp.list_old" : "hosp_cmp.list_of", { date: fmtDate(meta.listDate) })}
                    </p>
                )}
            </div>
            <button
                type="button"
                onClick={() => setOpen(true)}
                aria-label={t("hosp_cmp.see_aria", { ins: meta.label, city: counts.city })}
                className="shrink-0 min-h-[44px] rounded-xl border border-[#0D9488]/40 bg-white px-3.5 text-[14px] font-semibold text-[#0f766e] hover:bg-teal-50"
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

/** One plan's answer to a finished name check. Nothing before the check is done.
 *  `label` (the insurer) is read out first, for a screen reader moving cell by cell. */
export function NameCheckCell({ check, insurer, label }: { check: NameCheck; insurer: string | null | undefined; label?: string }) {
    const { t } = useLanguage();
    if (check.state !== "done") return null;
    const who = label ? <span className="sr-only">{label}: </span> : null;
    if (!insurer) return <p className="text-[14px] text-slate-500">{who}{t("hosp_cmp.no_insurer")}</p>;
    const slug = insurerSlug(insurer);
    if (!slug) return <p className="text-[14px] text-slate-500">{who}{t("hosp_cmp.check_no_list")}</p>;
    const a = check.answers[slug];
    if (a?.kind === "on") {
        return (
            <p className="flex w-full items-start gap-2 rounded-lg bg-[#E3F4E8] px-3 py-2 text-[15px] font-semibold leading-snug text-[#166534]">
                <Check className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span className="min-w-0 break-words">{who}{t("hosp_cmp.on", { name: a.hit.name, area: a.hit.area || a.hit.city })}</span>
            </p>
        );
    }
    if (a?.kind === "unsure") {
        return (
            <p className="flex w-full items-start gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-[15px] leading-snug text-slate-700">
                <HelpCircle className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" />
                <span className="min-w-0 break-words">{who}{t("hosp_cmp.unsure")}</span>
            </p>
        );
    }
    return (
        <p className="flex w-full items-start gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-[15px] leading-snug text-slate-700">
            <Minus className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" />
            <span className="min-w-0 break-words">{who}{t("hosp_cmp.not_on", { name: check.name })}</span>
        </p>
    );
}

/**
 * The name box and the answer said out loud. `insurers` are the plans in view,
 * one per plan (two plans from one insurer count twice), for the "n of m plans"
 * line. Rendered in two places at once by the comparison (table and phone
 * cards), so the input id comes from useId.
 */
export function NameCheckForm({ title, help, value, onChange, onRun, check, insurers, city }: {
    title: string;
    help?: string;
    value: string;
    onChange: (v: string) => void;
    onRun: () => void;
    check: NameCheck;
    insurers: (string | null | undefined)[];
    city: string;
}) {
    const { t } = useLanguage();
    const id = useId();
    const counts = useCityCounts(city); // cached: for the insurers' names in the spoken answer
    const slugs = insurers.map((n) => insurerSlug(n)).filter((s): s is string => !!s);
    const answers = check.state === "done" ? check.answers : {};
    const found = slugs.filter((s) => answers[s]?.kind === "on").length;
    const unsure = slugs.filter((s) => answers[s]?.kind === "unsure").length;
    const nameOf = (s: string) => (counts.state === "ok" ? counts.meta.find((m) => m.slug === s)?.label : null) ?? s;
    const spoken = [...new Set(slugs)].map((s) => {
        const k = answers[s]?.kind;
        return t(k === "on" ? "hosp_cmp.sr_on" : k === "unsure" ? "hosp_cmp.sr_unsure" : "hosp_cmp.sr_off", { ins: nameOf(s) });
    }).join(" ");

    return (
        <form className="w-full max-w-xl space-y-2" onSubmit={(e) => { e.preventDefault(); onRun(); }}>
            <label htmlFor={id} className="block text-[15px] font-semibold leading-snug text-slate-900">{title}</label>
            {help && <p className="text-[14px] text-slate-500">{help}</p>}
            <div className="flex flex-wrap gap-2">
                <input
                    id={id}
                    type="search"
                    value={value}
                    onChange={(e) => onChange(e.target.value)}
                    placeholder={t("rpt_hosp.check_ph")}
                    className="min-h-[48px] min-w-[9rem] flex-1 rounded-xl border border-slate-200 bg-white px-3 text-[16px] outline-none focus:border-[#0D9488]"
                />
                <button type="submit" className="min-h-[48px] shrink-0 rounded-xl bg-[#0D9488] px-4 text-[15px] font-semibold text-white hover:bg-[#0f766e]">
                    {t("rpt_hosp.check_btn")}
                </button>
            </div>
            <div aria-live="polite" className="space-y-1 text-[14px] text-slate-600">
                {check.state === "loading" && <p><Loading /></p>}
                {check.state === "failed" && <p>{t("hosp_panel.failed")}</p>}
                {check.state === "unknown" && <p>{t("hosp_cust.unknown_city", { city })}</p>}
                {check.state === "english" && <p>{t("hosp_cmp.english_only")}</p>}
                {check.state === "done" && slugs.length > 0 && (
                    <>
                        <p className="font-semibold text-slate-800">
                            {found === 0 && unsure === 0
                                ? t("hosp_cmp.summary_none")
                                : t("hosp_cmp.summary", { n: found, m: slugs.length })}
                        </p>
                        {found > 0 && check.several && <p>{t("hosp_cmp.several")}</p>}
                        {unsure > 0 && <p>{t("hosp_cmp.type_more")}</p>}
                        <p className="sr-only">{spoken}</p>
                    </>
                )}
            </div>
        </form>
    );
}

/** The city's counts when they are not there yet: loading, unknown city, or failed.
 *  `canEditCity`: the page has a city box, so "try the town name" is advice it can take. */
export function CountsStatus({ city, canEditCity = true }: { city: string | null; canEditCity?: boolean }) {
    const { t } = useLanguage();
    const counts = useCityCounts(city);
    if (counts.state === "loading") return <p className="text-[14px]"><Loading /></p>;
    if (counts.state === "unknown") {
        return <p className="text-[14px] text-slate-600">{t(canEditCity ? "hosp_cust.unknown_city" : "hosp_cmp.city_not_held", { city: counts.city })}</p>;
    }
    if (counts.state === "failed") {
        return (
            <div className="flex flex-wrap items-center gap-3">
                <p className="text-[14px] text-slate-600">{t("hosp_panel.failed")}</p>
                <button
                    type="button"
                    onClick={retryHospitalCounts}
                    className="min-h-[44px] rounded-xl border border-slate-200 bg-white px-3 text-[14px] font-semibold text-[#0f766e] hover:border-[#0D9488]"
                >
                    {t("common.try_again")}
                </button>
            </div>
        );
    }
    return null;
}
