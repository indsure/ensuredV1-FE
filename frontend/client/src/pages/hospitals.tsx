import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "wouter";
import { Header } from "@/components/Header";
import { Footer } from "@/components/Footer";
import { Check, ChevronDown, Info, MapPin, Plus, Search, Share2, SlidersHorizontal, X } from "lucide-react";
import { apiFetch } from "@/lib/api";
import { useSEO } from "@/hooks/use-seo";
import { seoFor } from "@/data/seo-pages";
import { useLanguage } from "@/i18n/LanguageContext";
import { mapsUrl, useListDates, type Hospital, type InsurerMeta } from "@/lib/hospitals";

/*
 * Cashless hospital finder.
 *
 * People come with one of two questions: "which hospitals near me take my
 * insurer?" and "does my insurer give cashless at this hospital?". So the
 * page asks for the insurers, a city or pincode, and an optional hospital
 * name, then lists the hospitals by name. Filters (any vs all of the picked
 * insurers, area, order) re-run the search at once. Every number comes from
 * /api/hospitals, which counts each hospital once however many insurers list
 * it.
 */

interface Meta {
    builtAt: string;
    totals: { hospitals: number; insurers: number; cities: number; pincodes: number };
    insurers: InsurerMeta[];
    states: { name: string; hospitals: number; cities: { name: string; hospitals: number }[] }[];
}

interface SearchResult {
    total: number;
    totalAnyInsurer: number;
    anyCount: number;
    allCount: number;
    offset: number;
    limit: number;
    results: Hospital[];
    insurerCounts: { insurer_slug: string; hospital_count: number }[];
    pinCounts: { pin: string; count: number }[];
    nearby: { total: number; results: Hospital[] } | null;
}

/** Everything a search depends on. Mirrors the URL, so Back and shared links work. */
interface Query {
    insurer: string; // comma-separated slugs
    q: string; // hospital name
    city: string;
    state: string;
    pincode: string;
    match: "any" | "all";
    areas: string; // comma-separated pincodes
    sort: "insurers" | "name";
}

const EMPTY: Query = { insurer: "", q: "", city: "", state: "", pincode: "", match: "any", areas: "", sort: "insurers" };
const PIN = /^[1-9]\d{5}$/;
const AREAS_SHOWN = 8;

const list = (csv: string) => csv.split(",").filter(Boolean);

function readUrl(): Query {
    if (typeof window === "undefined") return EMPTY;
    const p = new URLSearchParams(window.location.search);
    const q: Query = {
        insurer: p.get("insurer") ?? "",
        q: p.get("q") ?? "",
        city: p.get("city") ?? "",
        state: p.get("state") ?? "",
        pincode: p.get("pincode") ?? "",
        match: p.get("match") === "all" ? "all" : "any",
        areas: p.get("areas") ?? "",
        sort: p.get("sort") === "name" ? "name" : "insurers",
    };
    // Links made before the pincode had its own field carried it in q.
    if (!q.pincode && PIN.test(q.q.trim())) { q.pincode = q.q.trim(); q.q = ""; }
    return q;
}

function toSearch(q: Query) {
    const p = new URLSearchParams();
    if (q.insurer) p.set("insurer", q.insurer);
    if (q.q.trim()) p.set("q", q.q.trim());
    if (q.pincode) p.set("pincode", q.pincode);
    if (q.city) p.set("city", q.city);
    if (q.state) p.set("state", q.state);
    if (q.match === "all" && list(q.insurer).length > 1) p.set("match", "all");
    if (q.areas) p.set("areas", q.areas);
    if (q.sort === "name") p.set("sort", "name");
    return p;
}

function writeUrl(q: Query, replace: boolean) {
    const s = toSearch(q).toString();
    const url = `${window.location.pathname}${s ? `?${s}` : ""}`;
    if (url === `${window.location.pathname}${window.location.search}`) return;
    if (replace) window.history.replaceState(null, "", url);
    else window.history.pushState(null, "", url);
}

function canSearch(q: Query) {
    return !!q.pincode || !!q.city || !!q.state || q.q.replace(/[^a-z0-9]/gi, "").length >= 3;
}

const field = "w-full min-h-[50px] rounded-xl border border-[var(--color-border-medium)] bg-white px-4 text-[17px] text-[var(--color-text-main)] focus:outline-none focus:border-[var(--color-teal-600)] focus:ring-2 focus:ring-[var(--color-teal-100)]";

export default function HospitalFinder() {
    const { t } = useLanguage();
    const { fmtDate, isOld } = useListDates();
    useSEO(seoFor("/find-provider"));

    const initial = useMemo(readUrl, []);
    const [meta, setMeta] = useState<Meta | null>(null);
    const [metaError, setMetaError] = useState(false);

    // The form: what the person is typing, before they press Search.
    const [insurer, setInsurer] = useState(initial.insurer);
    const [placeText, setPlaceText] = useState(initial.pincode || (initial.city ? (initial.state ? `${initial.city}, ${initial.state}` : initial.city) : ""));
    const [name, setName] = useState(initial.q);
    const [pickerOpen, setPickerOpen] = useState(false);
    // On a phone the form fills the first screen, so once there are results it
    // folds into a one-line summary; "Change" opens it again. Wide screens
    // always show the form.
    const [formOpen, setFormOpen] = useState(!canSearch(initial));

    // The search that produced what is on screen.
    const [asked, setAsked] = useState<Query | null>(null);
    const [result, setResult] = useState<SearchResult | null>(null);
    const [others, setOthers] = useState<SearchResult | null>(null);
    const [loading, setLoading] = useState(false);
    const [loadingMore, setLoadingMore] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [allAreas, setAllAreas] = useState(false);
    const [showFilters, setShowFilters] = useState(false);
    const resultsRef = useRef<HTMLDivElement>(null);
    const pickerRef = useRef<HTMLDivElement>(null);

    const insurerBySlug = useMemo(() => new Map((meta?.insurers ?? []).map((i) => [i.slug, i])), [meta]);
    const label = (slug: string) => insurerBySlug.get(slug)?.label ?? slug.replace(/_/g, " ");
    const sortedInsurers = useMemo(() => [...(meta?.insurers ?? [])].sort((a, b) => a.label.localeCompare(b.label)), [meta]);
    const allCities = useMemo(
        () => (meta?.states ?? [])
            .flatMap((st) => st.cities.map((c) => ({ name: c.name, state: st.name, hospitals: c.hospitals })))
            .sort((a, b) => a.name.localeCompare(b.name) || b.hospitals - a.hospitals),
        [meta],
    );
    const picked = list(insurer);
    const joinIns = (csv: string, all: boolean) => list(csv).map(label).join(t(all ? "hosp.and" : "hosp.or"));

    const loadMeta = () => {
        setMetaError(false);
        apiFetch("/api/hospitals/meta")
            .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
            .then(setMeta)
            .catch(() => setMetaError(true));
    };
    useEffect(loadMeta, []);

    // The insurer picker closes on a tap or click anywhere outside it.
    useEffect(() => {
        if (!pickerOpen) return;
        const onDown = (e: PointerEvent) => {
            if (pickerRef.current && !pickerRef.current.contains(e.target as Node)) setPickerOpen(false);
        };
        document.addEventListener("pointerdown", onDown);
        return () => document.removeEventListener("pointerdown", onDown);
    }, [pickerOpen]);

    const toggleInsurer = (slug: string) => {
        setInsurer((cur) => {
            const now = list(cur);
            return (now.includes(slug) ? now.filter((x) => x !== slug) : [...now, slug]).join(",");
        });
    };

    /** "Mumbai", "Mumbai, Maharashtra" or "400064" -> the place to search. */
    const resolvePlace = (text: string): Pick<Query, "city" | "state" | "pincode"> | null | "none" => {
        const v = text.trim();
        if (!v) return "none";
        if (PIN.test(v)) return { city: "", state: "", pincode: v };
        const [c, st] = v.split(",").map((x) => x.trim().toLowerCase());
        const hit = allCities
            .filter((x) => x.name.toLowerCase() === c && (!st || x.state.toLowerCase() === st))
            .sort((a, b) => b.hospitals - a.hospitals)[0];
        return hit ? { city: hit.name, state: hit.state, pincode: "" } : null;
    };

    // The last search tried, so "Try again" repeats it after a failed request.
    const lastTried = useRef<Query | null>(null);
    const retry = () => {
        if (metaError) loadMeta();
        if (lastTried.current) run(lastTried.current, "none");
        else setError(null);
    };

    const run = async (q: Query, mode: "push" | "replace" | "none") => {
        if (!canSearch(q)) {
            setError(t("hosp.need_input"));
            return;
        }
        lastTried.current = q;
        if (mode !== "none") writeUrl(q, mode === "replace");
        setLoading(true);
        setError(null);
        try {
            const r = await apiFetch(`/api/hospitals/search?${toSearch(q)}`);
            const body = await r.json().catch(() => null);
            if (!r.ok || !body) throw new Error(body?.error || t("hosp.err_load"));
            let other: SearchResult | null = null;
            // None of the picked insurers lists a match: show who does.
            if (q.insurer && body.total === 0 && body.totalAnyInsurer > 0) {
                const r2 = await apiFetch(`/api/hospitals/search?${toSearch({ ...q, insurer: "", match: "any" })}`);
                if (r2.ok) other = await r2.json();
            }
            setResult(body);
            setOthers(other);
            setAsked(q);
            if (mode === "push") requestAnimationFrame(() => resultsRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
        } catch (e: any) {
            setError(e?.message || t("hosp.err_load"));
        } finally {
            setLoading(false);
        }
    };

    // A shared link or Back: run what the URL says.
    useEffect(() => {
        if (canSearch(initial)) run(initial, "none");
        const onPop = () => {
            const q = readUrl();
            setInsurer(q.insurer);
            setName(q.q);
            setPlaceText(q.pincode || (q.city ? (q.state ? `${q.city}, ${q.state}` : q.city) : ""));
            if (canSearch(q)) run(q, "none");
            else { setResult(null); setAsked(null); setOthers(null); }
        };
        window.addEventListener("popstate", onPop);
        return () => window.removeEventListener("popstate", onPop);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const onSubmit = (e: React.FormEvent) => {
        e.preventDefault();
        setPickerOpen(false);
        const place = resolvePlace(placeText);
        if (place === null) {
            setError(t("hosp.city_unknown", { c: placeText.trim() }));
            return;
        }
        const base = place === "none" ? { city: "", state: "", pincode: "" } : place;
        setFormOpen(false);
        // A new search starts its filters fresh, except the order.
        run({ ...EMPTY, sort: asked?.sort ?? "insurers", insurer, q: name, ...base }, "push");
    };

    const refine = (patch: Partial<Query>) => {
        if (!asked) return;
        run({ ...asked, ...patch }, "replace");
    };

    const toggleArea = (pin: string) => {
        if (!asked) return;
        const now = list(asked.areas);
        refine({ areas: (now.includes(pin) ? now.filter((x) => x !== pin) : [...now, pin]).join(",") });
    };

    const loadMore = async () => {
        if (!asked || !result) return;
        setLoadingMore(true);
        try {
            const p = toSearch(asked);
            p.set("offset", String(result.results.length));
            const r = await apiFetch(`/api/hospitals/search?${p}`);
            if (!r.ok) throw new Error();
            const body: SearchResult = await r.json();
            setResult({ ...result, results: [...result.results, ...body.results] });
        } catch {
            setError(t("hosp.err_load"));
        } finally {
            setLoadingMore(false);
        }
    };

    // ── The answer above the list ─────────────────────────────────────
    // "Mumbai", or "Mumbai (400064, 400080)" once areas are picked.
    const place = (() => {
        if (!asked) return "";
        const base = asked.pincode || asked.city || asked.state;
        const a = list(asked.areas);
        if (!a.length) return base;
        return `${base} (${a.slice(0, 3).join(", ")}${a.length > 3 ? ` +${a.length - 3}` : ""})`;
    })();
    const askedIns = asked ? list(asked.insurer) : [];
    const allMode = !!asked && asked.match === "all" && askedIns.length > 1;
    const answer = (() => {
        if (!result || !asked) return null;
        const nm = asked.q.trim();
        const ins = joinIns(asked.insurer, allMode);
        const n = result.total;
        if (nm && ins) {
            return n > 0
                ? { tone: "yes" as const, text: t(n === 1 ? "hosp.yes_one" : "hosp.yes_n", { n, q: nm, ins }), sub: "" }
                : { tone: "no" as const, text: t("hosp.no_line", { q: nm, ins }), sub: "" };
        }
        if (nm) return n > 0 ? { tone: "info" as const, text: t("hosp.name_any", { n, q: nm }), sub: "" } : null;
        if (ins) {
            const per = askedIns
                .map((s) => `${label(s)} ${(result.insurerCounts.find((c) => c.insurer_slug === s)?.hospital_count ?? 0).toLocaleString("en-IN")}`)
                .join(", ");
            const sub = [
                askedIns.length > 1 && !allMode ? t("hosp.r_all_line", { n: result.allCount.toLocaleString("en-IN") }) : "",
                askedIns.length > 1 ? `${per}.` : "",
                t("hosp.r_out_of", { t: result.totalAnyInsurer.toLocaleString("en-IN"), place }),
            ].filter(Boolean).join(" ");
            return { tone: n > 0 ? ("yes" as const) : ("no" as const), text: t("hosp.r_ins", { n: n.toLocaleString("en-IN"), place, ins }), sub };
        }
        return { tone: "info" as const, text: t("hosp.r_any", { n: n.toLocaleString("en-IN"), place }), sub: "" };
    })();

    const shown = others ?? result;

    const shareUrl = (() => {
        if (!answer || !shown || typeof window === "undefined") return "";
        const lines = shown.results.slice(0, 10).map((h, i) => `${i + 1}. ${h.name}, ${h.city}${h.pincode ? ` ${h.pincode}` : ""}`);
        const text = [answer.text, "", ...lines, "", `${t("hosp.share_full")} ${window.location.origin}${window.location.pathname}?${toSearch(asked!)}`].join("\n");
        return `https://wa.me/?text=${encodeURIComponent(text)}`;
    })();

    const pins = result?.pinCounts ?? [];
    const pickedAreas = asked ? list(asked.areas) : [];
    const areaRows = allAreas ? pins : [...pins.slice(0, AREAS_SHOWN), ...pins.slice(AREAS_SHOWN).filter((p) => pickedAreas.includes(p.pin))];
    const showAreaFilter = !!asked && !asked.pincode && pins.length > 1;

    return (
        <div className="bg-[var(--color-cream-main)] text-[var(--color-text-main)] font-sans min-h-screen flex flex-col">
            <Header />

            <main className="flex-grow pt-[72px]">
                {/* ── Search ─────────────────────────────────────────────── */}
                <section className="on-ink bg-[var(--color-navy-900)] text-white">
                    <div className="container-editorial py-8 sm:py-10">
                        <h1 className="font-serif font-bold tracking-[-0.02em] leading-[1.1] text-3xl sm:text-[40px] mb-2 !text-white">
                            {t("hosp.h_a")} <span className="italic text-[var(--color-teal-300,#5EEAD4)]">{t("hosp.h_b")}</span>
                        </h1>
                        <p className={`text-[17px] text-white/80 mb-6 max-w-2xl ${formOpen ? "" : "hidden lg:block"}`}>{t("hosp.sub")}</p>

                        {!formOpen && asked && (
                            <button
                                type="button"
                                onClick={() => setFormOpen(true)}
                                aria-expanded={false}
                                aria-controls="hf-form"
                                className="lg:hidden mt-2 w-full flex items-center gap-3 text-left rounded-2xl bg-white text-[var(--color-text-main)] px-4 py-3"
                            >
                                <Search className="w-5 h-5 shrink-0 text-[var(--color-teal-700)]" aria-hidden="true" />
                                <span className="flex-1 min-w-0">
                                    <span className="block text-[16px] font-bold truncate">{askedIns.length ? askedIns.map(label).join(", ") : t("hosp.f_none")}</span>
                                    <span className="block text-[14px] text-[var(--color-text-secondary)] truncate">{[place, asked.q.trim()].filter(Boolean).join(" · ")}</span>
                                </span>
                                <span className="text-[15px] font-semibold text-[var(--color-teal-700)]">{t("hosp.change")}</span>
                            </button>
                        )}

                        <form id="hf-form" onSubmit={onSubmit} className={`rounded-2xl bg-white p-3 text-[var(--color-text-main)] gap-3 lg:grid-cols-[2fr_1.2fr_1.2fr_auto] lg:items-stretch ${formOpen ? "grid" : "hidden lg:grid"}`}>
                            {/* Insurers */}
                            <div ref={pickerRef} className="relative rounded-xl border border-[var(--color-border-light)] px-3 py-2">
                                <span id="hf-ins-label" className="block text-[14px] font-semibold text-[var(--color-text-secondary)] mb-1.5">{t("hosp.f_insurer")}</span>
                                <div className="flex flex-wrap gap-2 items-center" aria-labelledby="hf-ins-label">
                                    {picked.map((s) => (
                                        <span key={s} className="inline-flex items-center gap-1.5 rounded-full border border-[var(--color-teal-600)] bg-[var(--color-teal-50)] text-[var(--color-teal-900,#134E4A)] font-semibold text-[15px] pl-3 pr-1 py-1">
                                            {label(s)}
                                            <button
                                                type="button"
                                                onClick={() => toggleInsurer(s)}
                                                aria-label={t("hosp.f_remove", { ins: label(s) })}
                                                className="w-7 h-7 rounded-full inline-flex items-center justify-center hover:bg-[var(--color-teal-100)]"
                                            >
                                                <X className="w-4 h-4" aria-hidden="true" />
                                            </button>
                                        </span>
                                    ))}
                                    <button
                                        type="button"
                                        onClick={() => setPickerOpen((v) => !v)}
                                        aria-expanded={pickerOpen}
                                        aria-controls="hf-ins-panel"
                                        className="inline-flex items-center gap-1.5 rounded-full border border-dashed border-[var(--color-border-medium)] px-3 min-h-[36px] text-[15px] font-semibold text-[var(--color-teal-700)] hover:border-[var(--color-teal-600)]"
                                    >
                                        <Plus className="w-4 h-4" aria-hidden="true" />
                                        {picked.length ? t("hosp.f_add_more") : t("hosp.f_add")}
                                    </button>
                                    {!picked.length && <span className="text-[15px] text-[var(--color-text-secondary)]">{t("hosp.f_none")}</span>}
                                </div>
                                {pickerOpen && (
                                    <div
                                        id="hf-ins-panel"
                                        onKeyDown={(e) => { if (e.key === "Escape") setPickerOpen(false); }}
                                        className="absolute left-0 right-0 lg:right-auto lg:w-[520px] top-full mt-2 z-30 rounded-2xl border border-[var(--color-border-light)] bg-white p-4 shadow-[0_24px_60px_-20px_rgba(15,23,42,0.45)]"
                                    >
                                        <fieldset>
                                            <legend className="text-[15px] font-semibold mb-3">{t("hosp.f_pick")}</legend>
                                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-[340px] overflow-y-auto">
                                                {sortedInsurers.map((i) => {
                                                    const on = picked.includes(i.slug);
                                                    return (
                                                        <label
                                                            key={i.slug}
                                                            className={`flex items-center gap-3 min-h-[46px] rounded-xl border px-3 cursor-pointer text-[16px] ${on ? "border-[var(--color-teal-600)] bg-[var(--color-teal-50)] font-semibold" : "border-[var(--color-border-light)]"}`}
                                                        >
                                                            <input type="checkbox" checked={on} onChange={() => toggleInsurer(i.slug)} className="w-5 h-5 shrink-0 accent-[var(--color-teal-600)]" />
                                                            {i.label}
                                                        </label>
                                                    );
                                                })}
                                            </div>
                                        </fieldset>
                                        <div className="mt-3 flex justify-between items-center gap-3">
                                            <span className="text-[14px] text-[var(--color-text-secondary)]">{t("hosp.f_pick_help")}</span>
                                            <button type="button" onClick={() => setPickerOpen(false)} className="min-h-[44px] px-5 rounded-xl bg-[var(--color-cta)] text-white font-semibold text-[16px]">{t("hosp.f_done")}</button>
                                        </div>
                                    </div>
                                )}
                            </div>

                            {/* City or pincode */}
                            <div className="rounded-xl border border-[var(--color-border-light)] px-3 py-2">
                                <label htmlFor="hf-place" className="block text-[14px] font-semibold text-[var(--color-text-secondary)] mb-0.5">{t("hosp.f_place")}</label>
                                <input
                                    id="hf-place"
                                    list="hf-cities"
                                    autoComplete="off"
                                    value={placeText}
                                    maxLength={80}
                                    onChange={(e) => setPlaceText(e.target.value)}
                                    aria-describedby="hf-place-help"
                                    className="w-full bg-transparent border-0 p-0 py-1 text-[17px] focus:outline-none"
                                />
                                <datalist id="hf-cities">
                                    {allCities.map((c) => <option key={`${c.name}|${c.state}`} value={`${c.name}, ${c.state}`} />)}
                                </datalist>
                                <span id="hf-place-help" className="block text-[13px] text-[var(--color-text-secondary)]">{t("hosp.f_place_help")}</span>
                            </div>

                            {/* Hospital name */}
                            <div className="rounded-xl border border-[var(--color-border-light)] px-3 py-2">
                                <label htmlFor="hf-name" className="block text-[14px] font-semibold text-[var(--color-text-secondary)] mb-0.5">{t("hosp.f_name")}</label>
                                <input
                                    id="hf-name"
                                    type="search"
                                    autoComplete="off"
                                    value={name}
                                    maxLength={80}
                                    onChange={(e) => setName(e.target.value)}
                                    aria-describedby="hf-name-help"
                                    className="w-full bg-transparent border-0 p-0 py-1 text-[17px] focus:outline-none"
                                />
                                <span id="hf-name-help" className="block text-[13px] text-[var(--color-text-secondary)]">{t("hosp.f_name_help")}</span>
                            </div>

                            <button
                                type="submit"
                                disabled={loading}
                                className="min-h-[52px] lg:min-w-[150px] rounded-xl bg-[var(--color-cta)] text-white text-[17px] font-semibold hover:bg-[var(--color-cta-hover)] transition-colors inline-flex items-center justify-center gap-2 px-6 disabled:opacity-60"
                            >
                                <Search className="w-5 h-5" aria-hidden="true" />
                                {loading ? t("hosp.searching") : t("hosp.search")}
                            </button>
                        </form>

                        {(error || metaError) && (
                            <div role="alert" className="mt-3 rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-[16px] text-red-800 flex flex-wrap items-center gap-3">
                                <span>{error || t("hosp.err_load")}</span>
                                {(metaError || lastTried.current) && <button type="button" onClick={retry} className="font-semibold underline min-h-[36px]">{t("hosp.retry")}</button>}
                            </div>
                        )}
                        <p className={`mt-3 text-[14px] text-white/70 ${formOpen ? "" : "hidden lg:block"}`}>{t("hosp.confirm")}</p>
                    </div>
                </section>

                {/* ── Results ────────────────────────────────────────────── */}
                <div ref={resultsRef} className="scroll-mt-20">
                    {loading && !result && (
                        <div className="container-editorial py-8 space-y-3" aria-hidden="true">
                            {[0, 1, 2, 3].map((i) => <div key={i} className="h-20 rounded-2xl bg-white border border-[var(--color-border-light)] animate-pulse" />)}
                        </div>
                    )}

                    {result && asked && (
                        <div className={`container-editorial py-8 flex flex-wrap gap-7 items-start ${loading ? "opacity-60" : ""}`} aria-busy={loading}>
                            {/* Filters */}
                            <aside className="w-full lg:w-[280px] lg:shrink-0">
                                <button
                                    type="button"
                                    onClick={() => setShowFilters((v) => !v)}
                                    aria-expanded={showFilters}
                                    className="lg:hidden w-full min-h-[48px] rounded-xl border border-[var(--color-border-medium)] bg-white px-4 inline-flex items-center justify-between text-[16px] font-semibold"
                                >
                                    <span className="inline-flex items-center gap-2"><SlidersHorizontal className="w-5 h-5" aria-hidden="true" />{t("hosp.filters")}</span>
                                    <ChevronDown className={`w-5 h-5 transition-transform ${showFilters ? "rotate-180" : ""}`} aria-hidden="true" />
                                </button>
                                <div className={`${showFilters ? "block" : "hidden"} lg:block mt-3 lg:mt-0 space-y-6`}>
                                    {askedIns.length > 1 && (
                                        <fieldset>
                                            <legend className="text-[15px] font-bold mb-2">{t("hosp.acc_h")}</legend>
                                            {(["any", "all"] as const).map((m) => {
                                                const on = asked.match === m;
                                                return (
                                                    <label key={m} className={`flex items-center gap-3 min-h-[46px] rounded-xl border px-3 mb-2 cursor-pointer text-[16px] ${on ? "border-[var(--color-teal-600)] bg-[var(--color-teal-50)] font-semibold" : "border-[var(--color-border-light)] bg-white"}`}>
                                                        <input type="radio" name="hf-match" checked={on} onChange={() => refine({ match: m })} className="w-[18px] h-[18px] accent-[var(--color-teal-600)]" />
                                                        {t(m === "any" ? "hosp.acc_any" : "hosp.acc_all")}
                                                        <span className="ml-auto tabular-nums text-[var(--color-text-secondary)] font-normal">{(m === "any" ? result.anyCount : result.allCount).toLocaleString("en-IN")}</span>
                                                    </label>
                                                );
                                            })}
                                        </fieldset>
                                    )}

                                    {showAreaFilter && (
                                        <fieldset>
                                            <legend className="text-[15px] font-bold mb-2">{t("hosp.area_h")}</legend>
                                            <div className={`space-y-0.5 ${allAreas ? "max-h-[360px] overflow-y-auto pr-1" : ""}`}>
                                                {areaRows.map((p) => (
                                                    <label key={p.pin} className="flex items-center gap-3 min-h-[40px] px-1 text-[16px] cursor-pointer">
                                                        <input type="checkbox" checked={pickedAreas.includes(p.pin)} onChange={() => toggleArea(p.pin)} className="w-[18px] h-[18px] accent-[var(--color-teal-600)]" />
                                                        <span className="tabular-nums">{p.pin}</span>
                                                        <span className="ml-auto tabular-nums text-[var(--color-text-secondary)]">{p.count}</span>
                                                    </label>
                                                ))}
                                            </div>
                                            <div className="flex flex-wrap gap-x-4 gap-y-1 mt-1">
                                                {pins.length > AREAS_SHOWN && (
                                                    <button type="button" onClick={() => setAllAreas((v) => !v)} className="text-[15px] font-semibold text-[var(--color-teal-700)] underline min-h-[36px]">
                                                        {allAreas ? t("hosp.area_less") : t("hosp.area_all", { n: pins.length })}
                                                    </button>
                                                )}
                                                {pickedAreas.length > 0 && (
                                                    <button type="button" onClick={() => refine({ areas: "" })} className="text-[15px] font-semibold text-[var(--color-teal-700)] underline min-h-[36px]">{t("hosp.area_clear")}</button>
                                                )}
                                            </div>
                                        </fieldset>
                                    )}

                                    <div>
                                        <label htmlFor="hf-sort" className="block text-[15px] font-bold mb-2">{t("hosp.sort_h")}</label>
                                        <select
                                            id="hf-sort"
                                            value={asked.sort}
                                            onChange={(e) => refine({ sort: e.target.value === "name" ? "name" : "insurers" })}
                                            className={field}
                                        >
                                            <option value="insurers">{t("hosp.sort_ins")}</option>
                                            <option value="name">{t("hosp.sort_name")}</option>
                                        </select>
                                    </div>

                                    {askedIns.length > 0 && (
                                        <div className="text-[14px] text-[var(--color-text-secondary)] leading-relaxed border-t border-[var(--color-border-light)] pt-3 space-y-1">
                                            {askedIns.map((s) => {
                                                const m = insurerBySlug.get(s);
                                                if (!m?.listDate) return null;
                                                return (
                                                    <p key={s}>
                                                        {t("hosp.list_date", { ins: m.label, d: fmtDate(m.listDate) })}
                                                        {isOld(m.listDate) && <strong className="block text-[var(--color-amber-800,#92400e)]">{t("hosp.old_list", { ins: m.label })}</strong>}
                                                    </p>
                                                );
                                            })}
                                        </div>
                                    )}
                                </div>
                            </aside>

                            {/* List */}
                            <section className="flex-[999_1_560px] min-w-0 space-y-4" aria-live="polite">
                                {answer && (
                                    <div className={`rounded-2xl border px-5 py-4 flex flex-wrap items-center gap-4 ${answer.tone === "no" ? "bg-[var(--color-amber-50,#fffbeb)] border-[var(--color-amber-200,#fde68a)]" : "bg-white border-[var(--color-border-light)]"}`}>
                                        <div className="flex-[1_1_340px]">
                                            <p className={`text-[20px] font-bold leading-snug ${answer.tone === "no" ? "text-[var(--color-amber-900,#78350f)]" : "text-[var(--color-navy-900)]"}`}>{answer.text}</p>
                                            {answer.sub && <p className="mt-1 text-[15px] text-[var(--color-text-secondary)]">{answer.sub}</p>}
                                        </div>
                                        {answer.tone !== "no" && shown && shown.results.length > 0 && shareUrl && (
                                            <a
                                                href={shareUrl}
                                                target="_blank"
                                                rel="noopener noreferrer"
                                                className="inline-flex items-center gap-2 min-h-[46px] px-4 rounded-xl border border-[var(--color-teal-200)] bg-[var(--color-teal-50)] text-[var(--color-teal-900,#134E4A)] font-semibold text-[15px]"
                                            >
                                                <Share2 className="w-[18px] h-[18px]" aria-hidden="true" />
                                                {t("hosp.share")}
                                            </a>
                                        )}
                                    </div>
                                )}

                                {others && (
                                    <p className="text-[17px] text-[var(--color-navy-900)]">
                                        {(() => {
                                            const one = others.total === 1;
                                            return t(asked.q.trim() ? (one ? "hosp.others_one" : "hosp.others_n") : (one ? "hosp.others_area_one" : "hosp.others_area_n"), { n: others.total });
                                        })()}
                                    </p>
                                )}

                                {shown && shown.results.length > 0 && (
                                    <ul className="rounded-2xl border border-[var(--color-border-light)] bg-white overflow-hidden divide-y divide-[var(--color-border-light)]">
                                        {shown.results.map((h) => <HospitalRow key={h.id} h={h} label={label} picked={askedIns} t={t} />)}
                                    </ul>
                                )}

                                {shown === result && result.results.length < result.total && (
                                    <div className="flex flex-wrap items-center justify-between gap-3">
                                        <p className="text-[15px] text-[var(--color-text-secondary)]">{t("hosp.showing", { a: result.results.length.toLocaleString("en-IN"), t: result.total.toLocaleString("en-IN") })}</p>
                                        <button
                                            type="button"
                                            onClick={loadMore}
                                            disabled={loadingMore}
                                            className="min-h-[48px] px-6 rounded-xl border border-[var(--color-teal-600)] bg-white text-[var(--color-teal-700)] text-[16px] font-semibold hover:bg-[var(--color-teal-50)] disabled:opacity-60"
                                        >
                                            {loadingMore ? t("hosp.searching") : t("hosp.more")}
                                        </button>
                                    </div>
                                )}

                                {result.nearby && result.nearby.results.length > 0 && (
                                    <div className="space-y-3 pt-2">
                                        <div>
                                            <h2 className="text-2xl font-serif font-bold text-[var(--color-navy-900)]">{t("hosp.nearby_h")}</h2>
                                            <p className="text-[16px] text-[var(--color-text-secondary)]">{t("hosp.nearby_d", { pin: asked.pincode, n: result.nearby.total })}</p>
                                        </div>
                                        <ul className="rounded-2xl border border-[var(--color-border-light)] bg-white overflow-hidden divide-y divide-[var(--color-border-light)]">
                                            {result.nearby.results.map((h) => <HospitalRow key={`nb-${h.id}`} h={h} label={label} picked={askedIns} t={t} />)}
                                        </ul>
                                    </div>
                                )}

                                {(!shown || shown.results.length === 0) && !result.nearby?.results.length && (
                                    <div className="rounded-2xl bg-white border border-[var(--color-border-light)] px-5 py-6 text-center">
                                        <h2 className="text-xl font-bold text-[var(--color-navy-900)] mb-1">{t("hosp.none_h")}</h2>
                                        <p className="text-[16px] text-[var(--color-text-secondary)]">{t("hosp.none_d")}</p>
                                    </div>
                                )}
                            </section>
                        </div>
                    )}
                </div>

                {/* ── How it works + which lists we hold ─────────────────── */}
                <section className="container-editorial pb-16 pt-6 grid gap-6 lg:grid-cols-2">
                    <div className="rounded-2xl bg-white border border-[var(--color-border-light)] p-6 sm:p-8 space-y-3">
                        <h2 className="text-2xl font-serif font-bold text-[var(--color-navy-900)]">{t("hosp.how_h")}</h2>
                        <p className="text-[17px] leading-relaxed text-[var(--color-text-secondary)]">{t("hosp.how1")}</p>
                        <p className="text-[17px] leading-relaxed text-[var(--color-text-secondary)]">{t("hosp.how2")}</p>
                        <p className="text-[17px] leading-relaxed text-[var(--color-text-secondary)]">{t("hosp.how3")}</p>
                        <a href="/learn/network-hospital-tpa" className="inline-block text-[16px] font-medium text-[var(--color-teal-700)] underline">{t("hosp.learn")}</a>
                    </div>

                    {meta && (
                        <div className="rounded-2xl bg-white border border-[var(--color-border-light)] p-6 sm:p-8">
                            <h2 className="text-2xl font-serif font-bold text-[var(--color-navy-900)] mb-1">{t("hosp.lists_h")}</h2>
                            <p className="text-[16px] text-[var(--color-text-secondary)] mb-4">
                                {t("hosp.lists_d", { h: meta.totals.hospitals.toLocaleString("en-IN"), c: meta.totals.cities.toLocaleString("en-IN"), i: meta.totals.insurers })}
                            </p>
                            <div className="overflow-x-auto -mx-2">
                                <table className="w-full text-[16px]">
                                    <thead>
                                        <tr className="text-left text-[var(--color-text-secondary)] border-b border-[var(--color-border-light)]">
                                            <th className="py-2 px-2 font-medium">{t("hosp.col_ins")}</th>
                                            <th className="py-2 px-2 font-medium">{t("hosp.col_date")}</th>
                                            <th className="py-2 px-2 font-medium text-right">{t("hosp.col_count")}</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {sortedInsurers.map((i) => (
                                            <tr key={i.slug} className="border-b border-[var(--color-border-light)] last:border-0">
                                                <td className="py-2 px-2 text-[var(--color-navy-900)]">{i.label}</td>
                                                <td className={`py-2 px-2 whitespace-nowrap ${isOld(i.listDate) ? "text-[var(--color-amber-800,#92400e)] font-medium" : ""}`}>
                                                    {fmtDate(i.listDate)}{isOld(i.listDate) ? ` (${t("hosp.old_short")})` : ""}
                                                </td>
                                                <td className="py-2 px-2 text-right tabular-nums">{i.hospitals.toLocaleString("en-IN")}</td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                            <p className="mt-4 text-[15px] text-[var(--color-text-secondary)]">{t("hosp.missing_d")}</p>
                        </div>
                    )}

                    <div className="lg:col-span-2 rounded-2xl bg-[var(--color-blue-50)] border border-[var(--color-blue-100)] p-5 flex gap-3">
                        <Info className="w-5 h-5 shrink-0 mt-0.5 text-[var(--color-blue-700)]" aria-hidden="true" />
                        <p className="text-[15px] leading-relaxed text-[var(--color-navy-900)]">{t("hosp.disc")}</p>
                    </div>
                </section>
            </main>

            <Footer />
        </div>
    );
}

function HospitalRow({ h, label, picked, t }: { h: Hospital; label: (s: string) => string; picked: string[]; t: (k: string, v?: any) => string }) {
    // Of the insurers the person picked, the ones this hospital takes.
    const yours = h.insurers.filter((s) => picked.includes(s)).map(label).sort((a, b) => a.localeCompare(b));
    const rest = h.insurers.length - yours.length;
    return (
        <li className="flex flex-wrap items-center gap-x-5 gap-y-3 px-5 py-4">
            <div className="flex-[1_1_320px] min-w-0">
                <Link href={`/find-provider/h/${h.id}`} className="text-[18px] font-bold text-[var(--color-navy-900)] hover:text-[var(--color-teal-700)] hover:underline">
                    {h.name}
                </Link>
                <p className="mt-0.5 text-[15px] text-[var(--color-text-secondary)] truncate">
                    <MapPin className="inline w-4 h-4 -mt-0.5 mr-1" aria-hidden="true" />
                    {h.city}{h.pincode ? ` ${h.pincode}` : ""}{h.address ? ` · ${h.address}` : ""}
                </p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
                {yours.map((n) => (
                    <span key={n} className="inline-flex items-center gap-1 rounded-full bg-[var(--color-teal-100)] text-[var(--color-teal-900,#134E4A)] font-semibold text-[14px] px-2.5 py-1">
                        <Check className="w-3.5 h-3.5" aria-hidden="true" />{n}
                    </span>
                ))}
                <span className="text-[14px] text-[var(--color-text-secondary)] px-1">
                    {yours.length
                        ? (rest > 0 ? t("hosp.more_ins", { n: rest }) : "")
                        : t(h.insurers.length === 1 ? "hosp.taken_one" : "hosp.taken_n", { n: h.insurers.length })}
                </span>
            </div>
            <div className="flex gap-2">
                <a
                    href={mapsUrl(h)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="min-h-[42px] inline-flex items-center px-3.5 rounded-xl border border-[var(--color-border-medium)] text-[15px] font-semibold text-[var(--color-navy-900)] hover:border-[var(--color-teal-600)]"
                >
                    {t("hosp.directions")}
                </a>
                <Link
                    href={`/find-provider/h/${h.id}`}
                    className="min-h-[42px] inline-flex items-center px-3.5 rounded-xl bg-[var(--color-cta)] text-white text-[15px] font-semibold hover:bg-[var(--color-cta-hover)]"
                >
                    {t("hosp.details")}
                </Link>
            </div>
        </li>
    );
}
