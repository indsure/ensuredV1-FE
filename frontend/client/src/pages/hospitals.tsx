import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link } from "wouter";
import { Header } from "@/components/Header";
import { Footer } from "@/components/Footer";
import { Check, ChevronDown, Info, LocateFixed, Map as MapIcon, MapPin, Plus, Search, Share2, Star, X } from "lucide-react";
import { apiFetch } from "@/lib/api";
import { useSEO } from "@/hooks/use-seo";
import { seoFor } from "@/data/seo-pages";
import { useLanguage } from "@/i18n/LanguageContext";
import { KIND_ORDER, mapsUrl, useListDates, type Hospital, type HospitalKind, type InsurerMeta } from "@/lib/hospitals";
import { HospitalIllustration, KIND_TONE, KindIcon } from "@/components/hospitals/parts";
import { HospitalMap, type MapPoint } from "@/components/hospitals/HospitalMap";

/*
 * Cashless hospital finder (v2).
 *
 * People come with one of two questions: "which hospitals near me take my
 * insurer?" and "does my insurer give cashless at this hospital?". The page
 * asks for the insurers, a city or pincode, and an optional hospital name,
 * then lists the hospitals by name. Filters (any vs all of the picked
 * insurers, kind of care, widely accepted, area, order) re-run the search at
 * once and live in the URL. Every number comes from /api/hospitals, which
 * counts each hospital once however many insurers list it.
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
    pinCounts: MapPoint[];
    kindCounts: Partial<Record<HospitalKind, number>>;
    wideCount: number;
    beforeKindWide: number;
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
    kind: HospitalKind | "";
    wide: boolean;
}

const EMPTY: Query = { insurer: "", q: "", city: "", state: "", pincode: "", match: "any", areas: "", sort: "insurers", kind: "", wide: false };
const PIN = /^[1-9]\d{5}$/;
const AREAS_SHOWN = 8;
const POPULAR = ["Pune", "Hyderabad", "Bengaluru", "Mumbai", "Chennai", "Ahmedabad", "Delhi", "Kolkata"];
const CHEVRON = "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%2357534E' stroke-width='2'%3E%3Cpath d='M6 9l6 6 6-6'/%3E%3C/svg%3E\")";

const list = (csv: string) => csv.split(",").filter(Boolean);
const isKind = (v: string | null): v is HospitalKind => !!v && ([...KIND_ORDER, "general"] as string[]).includes(v);

function readUrl(): Query {
    if (typeof window === "undefined") return EMPTY;
    const p = new URLSearchParams(window.location.search);
    const kind = p.get("kind");
    const q: Query = {
        insurer: p.get("insurer") ?? "",
        q: p.get("q") ?? "",
        city: p.get("city") ?? "",
        state: p.get("state") ?? "",
        pincode: p.get("pincode") ?? "",
        match: p.get("match") === "all" ? "all" : "any",
        areas: p.get("areas") ?? "",
        sort: p.get("sort") === "name" ? "name" : "insurers",
        kind: isKind(kind) ? kind : "",
        wide: p.get("wide") === "1",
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
    if (q.kind) p.set("kind", q.kind);
    if (q.wide) p.set("wide", "1");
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

const AREA_PANEL_W = 320;
const chip = "inline-flex items-center gap-1.5 shrink-0 min-h-[42px] px-4 rounded-full border text-[15px] font-medium transition-colors";
const chipOff = "border-[#EFE6D8] bg-white text-[#1F2937] hover:border-[var(--color-teal-600)]";
const chipOn = "border-[var(--color-teal-600)] bg-[#E6F4F1] text-[#115E59] font-semibold";

/** `embedded`: inside the advisor portal (/agent/hospitals): no public header or
 *  footer, not indexed, shares and hospital pages point at the public finder. */
export default function HospitalFinder({ embedded = false }: { embedded?: boolean; params?: unknown } = {}) {
    const { t } = useLanguage();
    const { fmtDate, isOld } = useListDates();
    useSEO(embedded ? { ...seoFor("/find-provider"), noindex: true, canonical: "/find-provider" } : seoFor("/find-provider"));

    const initial = useMemo(readUrl, []);
    const [meta, setMeta] = useState<Meta | null>(null);
    const [metaError, setMetaError] = useState(false);

    // The form: what the person is typing, before they press Search.
    const [insurer, setInsurer] = useState(initial.insurer);
    const [placeText, setPlaceText] = useState(initial.pincode || (initial.city ? (initial.state ? `${initial.city}, ${initial.state}` : initial.city) : ""));
    const [name, setName] = useState(initial.q);
    const [pendingKind, setPendingKind] = useState<HospitalKind | "">(initial.kind);
    const [pickerOpen, setPickerOpen] = useState(false);
    // On a phone the form fills the first screen, so once there are results it
    // folds into a one-line summary; "Change" opens it again.
    const [formOpen, setFormOpen] = useState(!canSearch(initial));

    // The search that produced what is on screen.
    const [asked, setAsked] = useState<Query | null>(null);
    const [result, setResult] = useState<SearchResult | null>(null);
    const [others, setOthers] = useState<SearchResult | null>(null);
    const [loading, setLoading] = useState(false);
    const [loadingMore, setLoadingMore] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [allAreas, setAllAreas] = useState(false);
    // The filter row wraps, so the Area chip can sit near the right edge of a
    // phone. On open, keep its panel inside the filter row (measured, not the
    // window: a phone's window grows to fit whatever overflows it).
    const [areaPanel, setAreaPanel] = useState({ left: 0, width: AREA_PANEL_W });
    const placeAreaPanel = (summary: HTMLElement) => {
        const details = summary.parentElement;
        const row = details?.parentElement;
        if (!details || !row) return;
        const r = row.getBoundingClientRect();
        const width = Math.min(AREA_PANEL_W, r.width);
        setAreaPanel({ width, left: Math.min(0, r.right - width - details.getBoundingClientRect().left) });
    };
    const [bigMap, setBigMap] = useState(false);
    const [locating, setLocating] = useState(false);
    const [locNote, setLocNote] = useState<string | null>(null);
    // The side map card shows only when the page itself is wide: inside the portal
    // the sidebar takes room, so the window width is not enough. 1024px matches the
    // @5xl (container) classes below. Checked in script, not just CSS, so a phone
    // never downloads the map library until "Map" is tapped.
    const mainRef = useRef<HTMLElement>(null);
    const [wide, setWide] = useState(() => !embedded && typeof window !== "undefined" && window.matchMedia("(min-width: 1024px)").matches);
    useEffect(() => {
        const el = mainRef.current;
        if (!el || typeof ResizeObserver === "undefined") return;
        const ro = new ResizeObserver(() => setWide(el.clientWidth >= 1024));
        ro.observe(el);
        return () => ro.disconnect();
    }, []);
    const resultsRef = useRef<HTMLDivElement>(null);
    const pickerRef = useRef<HTMLDivElement>(null);
    const placeRef = useRef<HTMLInputElement>(null);
    const lastTried = useRef<Query | null>(null);

    const insurerBySlug = useMemo(() => new Map((meta?.insurers ?? []).map((i) => [i.slug, i])), [meta]);
    const label = (slug: string) => insurerBySlug.get(slug)?.label ?? slug.replace(/_/g, " ");
    const sortedInsurers = useMemo(() => [...(meta?.insurers ?? [])].sort((a, b) => a.label.localeCompare(b.label)), [meta]);
    const allCities = useMemo(
        () => (meta?.states ?? [])
            .flatMap((st) => st.cities.map((c) => ({ name: c.name, state: st.name, hospitals: c.hospitals })))
            .sort((a, b) => a.name.localeCompare(b.name) || b.hospitals - a.hospitals),
        [meta],
    );
    const popular = useMemo(
        () => POPULAR.map((c) => allCities.filter((x) => x.name === c).sort((a, b) => b.hospitals - a.hospitals)[0]).filter(Boolean),
        [allCities],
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

    // The big map closes with Escape, like the insurer picker.
    useEffect(() => {
        if (!bigMap) return;
        const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setBigMap(false); };
        document.addEventListener("keydown", onKey);
        return () => document.removeEventListener("keydown", onKey);
    }, [bigMap]);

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
                const r2 = await apiFetch(`/api/hospitals/search?${toSearch({ ...q, insurer: "", match: "any", kind: "", wide: false })}`);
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

    const retry = () => {
        if (metaError) loadMeta();
        if (lastTried.current) run(lastTried.current, "none");
        else setError(null);
    };

    // A shared link or Back: run what the URL says.
    useEffect(() => {
        if (canSearch(initial)) run(initial, "none");
        const onPop = () => {
            const q = readUrl();
            setInsurer(q.insurer);
            setName(q.q);
            setPendingKind(q.kind);
            setPlaceText(q.pincode || (q.city ? (q.state ? `${q.city}, ${q.state}` : q.city) : ""));
            if (canSearch(q)) run(q, "none");
            else { setResult(null); setAsked(null); setOthers(null); setFormOpen(true); }
        };
        window.addEventListener("popstate", onPop);
        return () => window.removeEventListener("popstate", onPop);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const searchWith = (place: Pick<Query, "city" | "state" | "pincode">) => {
        setFormOpen(false);
        setPickerOpen(false);
        // A new search starts its filters fresh, keeping the order and any kind of care picked on the start screen.
        run({ ...EMPTY, sort: asked?.sort ?? "insurers", kind: pendingKind, insurer, q: name, ...place }, "push");
    };

    const onSubmit = (e: React.FormEvent) => {
        e.preventDefault();
        const place = resolvePlace(placeText);
        if (place === null) {
            setError(t("hosp.city_unknown", { c: placeText.trim() }));
            return;
        }
        searchWith(place === "none" ? { city: "", state: "", pincode: "" } : place);
    };

    const pickCity = (c: { name: string; state: string }) => {
        setPlaceText(`${c.name}, ${c.state}`);
        searchWith({ city: c.name, state: c.state, pincode: "" });
    };

    const pickKind = (k: HospitalKind) => {
        setPendingKind((cur) => (cur === k ? "" : k));
        if (!placeText.trim()) placeRef.current?.focus();
    };

    /** "Use my location": the browser asks first; the point goes to our server in a
     *  request body, is used to find the nearest pincode, and is not kept. */
    const useLocation = () => {
        setLocNote(null);
        if (!("geolocation" in navigator)) { setLocNote(t("hosp.loc_denied")); return; }
        setLocating(true);
        navigator.geolocation.getCurrentPosition(
            async (pos) => {
                try {
                    const r = await apiFetch("/api/hospitals/near", {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({ lat: pos.coords.latitude, lng: pos.coords.longitude }),
                    });
                    const body = await r.json().catch(() => null);
                    if (!r.ok || !body?.pincode) { setLocNote(body?.error || t("hosp.loc_none")); return; }
                    setPlaceText(body.pincode);
                    setLocNote(t("hosp.loc_found", { area: body.area || body.city, pin: body.pincode }));
                    searchWith({ city: "", state: "", pincode: body.pincode });
                } catch {
                    setLocNote(t("hosp.err_load"));
                } finally {
                    setLocating(false);
                }
            },
            () => { setLocating(false); setLocNote(t("hosp.loc_denied")); },
            { enableHighAccuracy: false, timeout: 15000, maximumAge: 300000 },
        );
    };

    const pickFromMap = (pin: string) => {
        setBigMap(false);
        if (!asked) return;
        // A pincode search has one area already; otherwise narrow to the tapped one.
        if (asked.pincode) return;
        refine({ areas: pin });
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
    const place = (() => {
        if (!asked) return "";
        const base = asked.pincode || asked.city || asked.state;
        const a = list(asked.areas);
        if (!a.length) return base;
        const nameOf = (pin: string) => result?.pinCounts.find((p) => p.pin === pin)?.area || pin;
        return `${base} (${a.slice(0, 2).map(nameOf).join(", ")}${a.length > 2 ? ` +${a.length - 2}` : ""})`;
    })();
    const mapPoints = (result?.pinCounts ?? []).filter((p) => p.lat != null && p.lng != null);
    const hasMap = mapPoints.length > 0;
    const askedIns = asked ? list(asked.insurer) : [];
    const allMode = !!asked && asked.match === "all" && askedIns.length > 1;
    const kindWord = asked?.kind ? t(`hosp.kp_${asked.kind}`) : t("hosp.kp_any");
    const answer = (() => {
        if (!result || !asked) return null;
        const nm = asked.q.trim();
        const ins = joinIns(asked.insurer, allMode);
        const n = result.total;
        if (nm && ins) {
            return n > 0
                ? { tone: "yes" as const, text: t(n === 1 ? "hosp.yes_one" : "hosp.yes_n", { n, q: nm, ins }), em: "", sub: "" }
                : { tone: "no" as const, text: t("hosp.no_line", { q: nm, ins }), em: "", sub: "" };
        }
        if (nm) return n > 0 ? { tone: "info" as const, text: t("hosp.name_any", { n, q: nm }), em: "", sub: "" } : null;
        const nTxt = n.toLocaleString("en-IN");
        if (ins) {
            const sub = [
                asked.wide ? t("hosp.r_wide_on") : "",
                askedIns.length > 1 && !allMode ? t("hosp.r_all_line", { n: result.allCount.toLocaleString("en-IN") }) : "",
                result.wideCount && !asked.wide ? t("hosp.r_wide_line", { n: result.wideCount.toLocaleString("en-IN") }) : "",
            ].filter(Boolean).join(" ");
            return { tone: n > 0 ? ("yes" as const) : ("no" as const), text: t("hosp.r2_ins", { n: nTxt, kind: kindWord, place }), em: ins, sub };
        }
        return { tone: "info" as const, text: t("hosp.r2_any", { n: nTxt, kind: kindWord, place }), em: "", sub: asked.wide ? t("hosp.r_wide_on") : "" };
    })();

    const shown = others ?? result;

    const shareUrl = (() => {
        if (!answer || !shown || typeof window === "undefined") return "";
        const head = answer.em ? `${answer.text} ${answer.em}` : answer.text;
        const lines = shown.results.slice(0, 10).map((h, i) => `${i + 1}. ${h.name}, ${h.city}${h.pincode ? ` ${h.pincode}` : ""}`);
        // Always the public page: a customer cannot open /agent/hospitals.
        const text = [head, "", ...lines, "", `${t("hosp.share_full")} ${window.location.origin}/find-provider?${toSearch(asked!)}`].join("\n");
        return `https://wa.me/?text=${encodeURIComponent(text)}`;
    })();

    const pins = result?.pinCounts ?? [];
    const pickedAreas = asked ? list(asked.areas) : [];
    const areaRows = allAreas ? pins : [...pins.slice(0, AREAS_SHOWN), ...pins.slice(AREAS_SHOWN).filter((p) => pickedAreas.includes(p.pin))];
    const showAreaFilter = !!asked && !asked.pincode && pins.length > 1;
    const kindOptions = KIND_ORDER.filter((k) => (result?.kindCounts?.[k] ?? 0) > 0 || asked?.kind === k);

    return (
        <div className="bg-[#FBF7F0] text-[#1F2937] font-sans min-h-screen flex flex-col">
            {!embedded && <Header />}

            <main ref={mainRef} className={`@container flex-grow ${embedded ? "" : "pt-[72px]"}`}>
                {/* ── Search ─────────────────────────────────────────────── */}
                <section className="bg-gradient-to-b from-[#F6EEDF] to-[#FBF7F0] border-b border-[#EFE6D8]">
                    <div className="container-editorial py-6 sm:py-8 flex flex-wrap items-center gap-6">
                        <div className="flex-[1_1_640px] min-w-0">
                            <p className="text-[13px] font-bold tracking-[0.08em] uppercase text-[#9A4A0E] mb-2">{t("hosp.eyebrow")}</p>
                            <h1 className={`font-serif font-bold tracking-[-0.02em] leading-[1.1] text-3xl sm:text-[40px] mb-4 text-[var(--color-navy-900)] ${formOpen ? "" : "hidden @5xl:block"}`}>
                                {t("hosp.h_a")} <span className="italic text-[var(--color-teal-700)]">{t("hosp.h_b")}</span>
                            </h1>

                            {!formOpen && asked && (
                                <button
                                    type="button"
                                    onClick={() => setFormOpen(true)}
                                    aria-expanded={false}
                                    aria-controls="hf-form"
                                    className="@5xl:hidden w-full flex items-center gap-3 text-left rounded-2xl bg-white border border-[#EFE6D8] px-4 py-3"
                                >
                                    <Search className="w-5 h-5 shrink-0 text-[var(--color-teal-700)]" aria-hidden="true" />
                                    <span className="flex-1 min-w-0">
                                        <span className="block text-[16px] font-bold truncate">{askedIns.length ? askedIns.map(label).join(", ") : t("hosp.f_none")}</span>
                                        <span className="block text-[14px] text-[#6B5B45] truncate">{[place, asked.kind ? t(`hosp.kf_${asked.kind}`) : "", asked.q.trim()].filter(Boolean).join(" · ")}</span>
                                    </span>
                                    <span className="text-[15px] font-semibold text-[var(--color-teal-700)]">{t("hosp.change")}</span>
                                </button>
                            )}

                            <form
                                id="hf-form"
                                onSubmit={onSubmit}
                                className={`rounded-[22px] bg-white border border-[#EFE6D8] p-2.5 gap-2 shadow-[0_16px_40px_-24px_rgba(120,80,30,0.35)] @5xl:grid-cols-[2fr_1.2fr_1.2fr_auto] @5xl:items-stretch ${formOpen ? "grid" : "hidden @5xl:grid"}`}
                            >
                                {/* Insurers */}
                                <div ref={pickerRef} className="relative rounded-2xl px-3 py-2">
                                    <span id="hf-ins-label" className="block text-[13px] font-bold text-[#6B5B45] mb-1.5">{t("hosp.f_insurer")}</span>
                                    <div className="flex flex-wrap gap-2 items-center" aria-labelledby="hf-ins-label">
                                        {picked.map((s) => (
                                            <span key={s} className="inline-flex items-center gap-1 rounded-full bg-[#E6F4F1] text-[#115E59] font-semibold text-[15px] pl-3 pr-1 py-1">
                                                {label(s)}
                                                <button type="button" onClick={() => toggleInsurer(s)} aria-label={t("hosp.f_remove", { ins: label(s) })} className="w-7 h-7 rounded-full inline-flex items-center justify-center hover:bg-[#CDE7DF]">
                                                    <X className="w-4 h-4" aria-hidden="true" />
                                                </button>
                                            </span>
                                        ))}
                                        <button
                                            type="button"
                                            onClick={() => setPickerOpen((v) => !v)}
                                            aria-expanded={pickerOpen}
                                            aria-controls="hf-ins-panel"
                                            className="inline-flex items-center gap-1.5 rounded-full border border-dashed border-[#C9B99E] px-3 min-h-[36px] text-[15px] font-semibold text-[var(--color-teal-700)] hover:border-[var(--color-teal-600)]"
                                        >
                                            <Plus className="w-4 h-4" aria-hidden="true" />
                                            {picked.length ? t("hosp.f_add_more") : t("hosp.f_add")}
                                        </button>
                                        {!picked.length && <span className="text-[15px] text-[#6B5B45]">{t("hosp.f_none")}</span>}
                                    </div>
                                    {pickerOpen && (
                                        <div
                                            id="hf-ins-panel"
                                            onKeyDown={(e) => { if (e.key === "Escape") setPickerOpen(false); }}
                                            className="absolute left-0 right-0 @5xl:right-auto @5xl:w-[520px] top-full mt-2 z-30 rounded-3xl border border-[#EFE6D8] bg-white p-4 shadow-[0_24px_60px_-20px_rgba(60,40,10,0.4)]"
                                        >
                                            <fieldset>
                                                <legend className="text-[15px] font-semibold mb-3">{t("hosp.f_pick")}</legend>
                                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-[340px] overflow-y-auto">
                                                    {sortedInsurers.map((i) => {
                                                        const on = picked.includes(i.slug);
                                                        return (
                                                            <label key={i.slug} className={`flex items-center gap-3 min-h-[46px] rounded-2xl border px-3 cursor-pointer text-[16px] ${on ? "border-[var(--color-teal-600)] bg-[#E6F4F1] font-semibold" : "border-[#EFE6D8]"}`}>
                                                                <input type="checkbox" checked={on} onChange={() => toggleInsurer(i.slug)} className="w-5 h-5 shrink-0 accent-[var(--color-teal-600)]" />
                                                                {i.label}
                                                            </label>
                                                        );
                                                    })}
                                                </div>
                                            </fieldset>
                                            <div className="mt-3 flex justify-between items-center gap-3">
                                                <span className="text-[14px] text-[#6B5B45]">{t("hosp.f_pick_help")}</span>
                                                <button type="button" onClick={() => setPickerOpen(false)} className="min-h-[44px] px-5 rounded-2xl bg-[var(--color-cta)] text-white font-semibold text-[16px]">{t("hosp.f_done")}</button>
                                            </div>
                                        </div>
                                    )}
                                </div>

                                {/* City or pincode */}
                                <div className="rounded-2xl px-3 py-2 @5xl:border-l @5xl:border-[#F1E9DC] @5xl:rounded-none">
                                    <label htmlFor="hf-place" className="block text-[13px] font-bold text-[#6B5B45] mb-0.5">{t("hosp.f_place")}</label>
                                    <div className="flex items-center gap-2">
                                        <MapPin className="w-[18px] h-[18px] shrink-0 text-[#C2410C]" aria-hidden="true" />
                                        <input
                                            id="hf-place"
                                            ref={placeRef}
                                            list="hf-cities"
                                            autoComplete="off"
                                            value={placeText}
                                            maxLength={80}
                                            onChange={(e) => setPlaceText(e.target.value)}
                                            aria-describedby="hf-place-help"
                                            className="w-full bg-transparent border-0 p-0 py-1 text-[17px] focus:outline-none"
                                        />
                                    </div>
                                    <datalist id="hf-cities">
                                        {allCities.map((c) => <option key={`${c.name}|${c.state}`} value={`${c.name}, ${c.state}`} />)}
                                    </datalist>
                                    <span id="hf-place-help" className="block text-[13px] text-[#78716C]">{t("hosp.f_place_help")}</span>
                                    <button type="button" onClick={useLocation} disabled={locating} className="mt-1 inline-flex items-center gap-1.5 min-h-[32px] text-[14px] font-semibold text-[var(--color-teal-700)] disabled:opacity-60">
                                        <LocateFixed className="w-4 h-4" aria-hidden="true" />{locating ? t("hosp.loc_finding") : t("hosp.loc_btn")}
                                    </button>
                                </div>

                                {/* Hospital name */}
                                <div className="rounded-2xl px-3 py-2 @5xl:border-l @5xl:border-[#F1E9DC] @5xl:rounded-none">
                                    <label htmlFor="hf-name" className="block text-[13px] font-bold text-[#6B5B45] mb-0.5">{t("hosp.f_name")}</label>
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
                                    <span id="hf-name-help" className="block text-[13px] text-[#78716C]">{t("hosp.f_name_help")}</span>
                                </div>

                                <button
                                    type="submit"
                                    disabled={loading}
                                    className="min-h-[54px] @5xl:min-w-[140px] rounded-2xl bg-[var(--color-cta)] text-white text-[17px] font-semibold hover:bg-[var(--color-cta-hover)] transition-colors inline-flex items-center justify-center gap-2 px-6 disabled:opacity-60"
                                >
                                    <Search className="w-5 h-5" aria-hidden="true" />
                                    {loading ? t("hosp.searching") : t("hosp.search")}
                                </button>
                            </form>

                            {(error || metaError) && (
                                <div role="alert" className="mt-3 rounded-2xl border border-red-300 bg-red-50 px-4 py-3 text-[16px] text-red-800 flex flex-wrap items-center gap-3">
                                    <span>{error || t("hosp.err_load")}</span>
                                    {(metaError || lastTried.current) && <button type="button" onClick={retry} className="font-semibold underline min-h-[36px]">{t("hosp.retry")}</button>}
                                </div>
                            )}
                            {locNote && <p role="status" className="mt-3 text-[15px] text-[#6B3A0C]">{locNote}</p>}
                        </div>
                        <HospitalIllustration className="hidden md:block w-[220px] h-[150px] shrink-0" />
                    </div>
                </section>

                {/* ── Start: before any search ───────────────────────────── */}
                {!asked && !loading && (
                    <section className="container-editorial py-8 grid gap-8 @5xl:grid-cols-[3fr_2fr]">
                        <div>
                            <h2 className="text-[20px] font-bold text-[var(--color-navy-900)] mb-3">{t("hosp.popular_h")}</h2>
                            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                                {popular.map((c) => (
                                    <button
                                        key={`${c.name}|${c.state}`}
                                        type="button"
                                        onClick={() => pickCity(c)}
                                        className="text-left rounded-2xl bg-white border border-[#EFE6D8] px-4 py-3 min-h-[64px] hover:border-[var(--color-teal-600)] transition-colors"
                                    >
                                        <span className="block text-[17px] font-semibold text-[var(--color-navy-900)]">{c.name}</span>
                                        <span className="block text-[13px] text-[#78716C]">{t("hosp.n_hospitals", { n: c.hospitals.toLocaleString("en-IN") })}</span>
                                    </button>
                                ))}
                            </div>
                        </div>
                        <div>
                            <h2 className="text-[20px] font-bold text-[var(--color-navy-900)] mb-3">{t("hosp.care_h")}</h2>
                            <div className="flex flex-wrap gap-2">
                                {KIND_ORDER.filter((k) => k !== "dental").map((k) => {
                                    const on = pendingKind === k;
                                    const tone = KIND_TONE[k];
                                    return (
                                        <button
                                            key={k}
                                            type="button"
                                            onClick={() => pickKind(k)}
                                            aria-pressed={on}
                                            style={{ color: tone.fg, background: on ? "#FFFFFF" : tone.bg, borderColor: on ? tone.fg : "transparent" }}
                                            className="inline-flex items-center gap-2 min-h-[44px] px-4 rounded-full border-2 text-[15px] font-semibold"
                                        >
                                            <KindIcon kind={k} size={18} />
                                            {t(`hosp.kf_${k}`)}
                                        </button>
                                    );
                                })}
                            </div>
                            <p className="mt-3 text-[14px] text-[#78716C]">{pendingKind ? t("hosp.care_then_city") : t("hosp.care_help")}</p>
                        </div>
                    </section>
                )}

                {/* ── Results ────────────────────────────────────────────── */}
                <div ref={resultsRef} className="scroll-mt-20">
                    {loading && !result && (
                        <div className="container-editorial py-8 space-y-4" aria-hidden="true">
                            {[0, 1, 2].map((i) => <div key={i} className="h-40 rounded-3xl bg-white border border-[#EFE6D8] animate-pulse" />)}
                        </div>
                    )}

                    {result && asked && (
                        <div className={`content-in container-editorial pt-7 pb-10 ${loading ? "opacity-60" : ""}`} aria-busy={loading}>
                            {answer && (
                                <div className="mb-4">
                                    <h2 className={`font-serif font-bold text-[26px] sm:text-[32px] leading-tight ${answer.tone === "no" ? "text-[#78350F]" : "text-[var(--color-navy-900)]"}`}>
                                        {answer.text}{answer.em && <> <span className="italic text-[var(--color-teal-700)]">{answer.em}</span></>}
                                    </h2>
                                    {answer.sub && <p className="mt-1.5 text-[16px] text-[#6B5B45]">{answer.sub}</p>}
                                </div>
                            )}

                            {/* Filters. They wrap rather than scroll sideways: on a phone the
                                Any/All switch alone filled the screen, so the other filters
                                sat out of sight with nothing to say they were there. */}
                            <div className="flex flex-wrap gap-2 items-center pb-2" role="group" aria-label={t("hosp.filters")}>
                                {askedIns.length > 1 && (
                                    <div role="radiogroup" aria-label={t("hosp.acc_h")} className="inline-flex max-w-full rounded-full border border-[#EFE6D8] bg-white p-1">
                                        {(["any", "all"] as const).map((m) => {
                                            const on = asked.match === m;
                                            return (
                                                <button key={m} type="button" role="radio" aria-checked={on} onClick={() => !on && refine({ match: m })}
                                                    className={`min-h-[36px] px-4 py-1 rounded-full text-[15px] leading-tight ${on ? "bg-[var(--color-cta)] text-white font-semibold" : "text-[#44403C]"}`}>
                                                    {t(m === "any" ? "hosp.acc_any" : "hosp.acc_all")} · {(m === "any" ? result.anyCount : result.allCount).toLocaleString("en-IN")}
                                                </button>
                                            );
                                        })}
                                    </div>
                                )}

                                <button type="button" aria-pressed={asked.wide} onClick={() => refine({ wide: !asked.wide })}
                                    className={`${chip} font-semibold whitespace-nowrap ${asked.wide ? "border-[#9A4A0E] bg-white text-[#9A4A0E]" : "border-[#F5C99B] bg-[#FDEBD3] text-[#9A4A0E]"}`}>
                                    <Star className="w-4 h-4" aria-hidden="true" fill={asked.wide ? "currentColor" : "none"} />
                                    {t("hosp.wide_filter")} · {result.wideCount.toLocaleString("en-IN")}
                                </button>

                                <label className="sr-only" htmlFor="hf-kind">{t("hosp.type_h")}</label>
                                <select id="hf-kind" value={asked.kind} onChange={(e) => refine({ kind: (e.target.value || "") as HospitalKind | "" })}
                                    className={`${chip} pr-9 appearance-none bg-no-repeat bg-[length:16px] bg-[position:right_12px_center] ${asked.kind ? chipOn : chipOff}`}
                                    style={{ backgroundImage: CHEVRON }}>
                                    <option value="">{t("hosp.type_all")}</option>
                                    {kindOptions.map((k) => <option key={k} value={k}>{t(`hosp.kf_${k}`)} · {result.kindCounts[k] ?? 0}</option>)}
                                </select>

                                {showAreaFilter && (
                                    <details className="relative shrink-0 group">
                                        <summary onClick={(e) => placeAreaPanel(e.currentTarget)} className={`${chip} ${pickedAreas.length ? chipOn : chipOff} list-none cursor-pointer whitespace-nowrap [&::-webkit-details-marker]:hidden`}>
                                            {pickedAreas.length === 1
                                                ? (pins.find((p) => p.pin === pickedAreas[0])?.area || pickedAreas[0])
                                                : pickedAreas.length ? t("hosp.area_n", { n: pickedAreas.length }) : t("hosp.area_btn")}
                                            <ChevronDown className="w-4 h-4 group-open:rotate-180 transition-transform" aria-hidden="true" />
                                        </summary>
                                        <div style={{ left: areaPanel.left, width: areaPanel.width }} className="absolute z-30 mt-2 rounded-3xl border border-[#EFE6D8] bg-white p-3 shadow-[0_24px_60px_-20px_rgba(60,40,10,0.4)]">
                                            {/* min-w-0: a fieldset will not shrink below its widest row by
                                                default, so long area names pushed the list and its scrollbar
                                                out past the panel's right edge. Now long names truncate. */}
                                            <fieldset className="min-w-0">
                                                <legend className="text-[14px] font-bold mb-1 px-1">{t("hosp.area_h")}</legend>
                                                <div className={`space-y-0.5 ${allAreas ? "max-h-[320px] overflow-y-auto pr-2" : ""}`}>
                                                    {areaRows.map((p) => (
                                                        <label key={p.pin} className="flex items-center gap-3 min-h-[40px] px-1 text-[16px] cursor-pointer">
                                                            <input type="checkbox" checked={pickedAreas.includes(p.pin)} onChange={() => toggleArea(p.pin)} className="w-[18px] h-[18px] shrink-0 accent-[var(--color-teal-600)]" />
                                                            <span className="min-w-0 truncate">{p.area ? <>{p.area} <span className="text-[#78716C] tabular-nums">{p.pin}</span></> : <span className="tabular-nums">{p.pin}</span>}</span>
                                                            <span className="ml-auto shrink-0 tabular-nums text-[#78716C]">{p.count}</span>
                                                        </label>
                                                    ))}
                                                </div>
                                            </fieldset>
                                            <div className="flex flex-wrap gap-x-4 mt-1 px-1">
                                                {pins.length > AREAS_SHOWN && (
                                                    <button type="button" onClick={() => setAllAreas((v) => !v)} className="text-[15px] font-semibold text-[var(--color-teal-700)] underline min-h-[36px]">
                                                        {allAreas ? t("hosp.area_less") : t("hosp.area_all", { n: pins.length })}
                                                    </button>
                                                )}
                                                {pickedAreas.length > 0 && (
                                                    <button type="button" onClick={() => refine({ areas: "" })} className="text-[15px] font-semibold text-[var(--color-teal-700)] underline min-h-[36px]">{t("hosp.area_clear")}</button>
                                                )}
                                            </div>
                                        </div>
                                    </details>
                                )}

                                <label className="sr-only" htmlFor="hf-sort">{t("hosp.sort_h")}</label>
                                <select id="hf-sort" value={asked.sort} onChange={(e) => refine({ sort: e.target.value === "name" ? "name" : "insurers" })}
                                    className={`${chip} ${chipOff} pr-9 appearance-none bg-no-repeat bg-[length:16px] bg-[position:right_12px_center]`}
                                    style={{ backgroundImage: CHEVRON }}>
                                    <option value="insurers">{t("hosp.sort_ins")}</option>
                                    <option value="name">{t("hosp.sort_name")}</option>
                                </select>

                                {hasMap && (
                                    <button type="button" onClick={() => setBigMap(true)} className={`${chip} ${chipOff} @5xl:hidden font-semibold`}>
                                        <MapIcon className="w-4 h-4" aria-hidden="true" />{t("hosp.map_btn")}
                                    </button>
                                )}
                                <span className="hidden @5xl:block flex-1" />
                                {answer && answer.tone !== "no" && shown && shown.results.length > 0 && shareUrl && (
                                    <a href={shareUrl} target="_blank" rel="noopener noreferrer" className={`${chip} whitespace-nowrap border-[var(--color-teal-600)] bg-white text-[var(--color-teal-700)] font-semibold`}>
                                        <Share2 className="w-4 h-4" aria-hidden="true" />{t("hosp.share")}
                                    </a>
                                )}
                            </div>

                            <div className="mt-5 flex flex-wrap gap-6 items-start">
                                {/* List */}
                                <section className="flex-[999_1_620px] min-w-0 space-y-4" aria-live="polite">
                                    {others && (
                                        <p className="text-[17px] text-[var(--color-navy-900)]">
                                            {(() => {
                                                const one = others.total === 1;
                                                return t(asked.q.trim() ? (one ? "hosp.others_one" : "hosp.others_n") : (one ? "hosp.others_area_one" : "hosp.others_area_n"), { n: others.total });
                                            })()}
                                        </p>
                                    )}

                                    {shown && shown.results.length > 0 && (
                                        <ul className="space-y-4">
                                            {shown.results.map((h) => <HospitalCard key={h.id} h={h} label={label} picked={askedIns} t={t} newTab={embedded} />)}
                                        </ul>
                                    )}

                                    {shown === result && result.results.length < result.total && (
                                        <div className="flex flex-col items-center gap-2 pt-1">
                                            <button type="button" onClick={loadMore} disabled={loadingMore}
                                                className="min-h-[50px] px-7 rounded-full border border-[var(--color-teal-600)] bg-white text-[var(--color-teal-700)] text-[16px] font-semibold hover:bg-[#E6F4F1] disabled:opacity-60">
                                                {loadingMore ? t("hosp.searching") : t("hosp.more")}
                                            </button>
                                            <p className="text-[14px] text-[#78716C]">{t("hosp.showing", { a: result.results.length.toLocaleString("en-IN"), t: result.total.toLocaleString("en-IN") })}</p>
                                        </div>
                                    )}

                                    {result.nearby && result.nearby.results.length > 0 && (
                                        <div className="space-y-3 pt-2">
                                            <div>
                                                <h2 className="text-2xl font-serif font-bold text-[var(--color-navy-900)]">{t("hosp.nearby_h")}</h2>
                                                <p className="text-[16px] text-[#6B5B45]">{t("hosp.nearby_d", { pin: asked.pincode, n: result.nearby.total })}</p>
                                            </div>
                                            <ul className="space-y-4">
                                                {result.nearby.results.map((h) => <HospitalCard key={`nb-${h.id}`} h={h} label={label} picked={askedIns} t={t} newTab={embedded} />)}
                                            </ul>
                                        </div>
                                    )}

                                    {(!shown || shown.results.length === 0) && !result.nearby?.results.length && (
                                        <div className="rounded-3xl bg-white border border-[#EFE6D8] px-5 py-7 text-center">
                                            <h2 className="text-xl font-bold text-[var(--color-navy-900)] mb-1">{t("hosp.none_h")}</h2>
                                            <p className="text-[16px] text-[#6B5B45]">{t("hosp.none_d")}</p>
                                        </div>
                                    )}
                                </section>

                                {/* Side: the lists behind this answer */}
                                <aside className="flex-[1_1_300px] @5xl:max-w-[360px] min-w-0 space-y-4">
                                    {hasMap && wide && (
                                        <div className="rounded-3xl bg-white border border-[#EFE6D8] overflow-hidden">
                                            {!bigMap && (
                                                <HospitalMap points={mapPoints} selected={pickedAreas.length ? pickedAreas : asked.pincode ? [asked.pincode] : []} onPick={pickFromMap} className="h-[280px]" label={t("hosp.map_label")} />
                                            )}
                                            <div className="p-4">
                                                <p className="text-[14px] text-[#57534E] leading-relaxed">{t("hosp.map_caption")}</p>
                                                <button type="button" onClick={() => setBigMap(true)} className="mt-3 w-full min-h-[44px] rounded-2xl bg-[#F6EEDF] text-[#6B3A0C] font-semibold text-[15px]">{t("hosp.map_big")}</button>
                                            </div>
                                        </div>
                                    )}
                                    <div className="rounded-3xl bg-white border border-[#EFE6D8] p-5">
                                        <h2 className="text-[17px] font-bold text-[var(--color-navy-900)] mb-2">{t("hosp.lists_used")}</h2>
                                        {askedIns.length ? (
                                            <ul className="space-y-1.5 text-[15px] text-[#57534E]">
                                                {askedIns.map((s) => {
                                                    const m = insurerBySlug.get(s);
                                                    return (
                                                        <li key={s}>
                                                            <span className="font-semibold text-[#1F2937]">{label(s)}</span>{m?.listDate ? `, ${t("hosp.d_list_dated", { d: fmtDate(m.listDate) })}` : ""}
                                                            {m && isOld(m.listDate) && <span className="block text-[14px] font-semibold text-[#9A4A0E]">{t("hosp.old_list", { ins: m.label })}</span>}
                                                        </li>
                                                    );
                                                })}
                                            </ul>
                                        ) : (
                                            <p className="text-[15px] text-[#57534E]">{t("hosp.lists_all", { n: meta?.totals.insurers ?? 15 })}</p>
                                        )}
                                        <p className="mt-3 text-[14px] text-[#78716C] leading-relaxed">{t("hosp.confirm")}</p>
                                    </div>
                                </aside>
                            </div>
                        </div>
                    )}
                </div>

                {/* ── How it works + which lists we hold ─────────────────── */}
                <section className="container-editorial pb-16 pt-6 grid gap-6 @5xl:grid-cols-2 [&>*]:min-w-0">
                    <div className="rounded-3xl bg-white border border-[#EFE6D8] p-6 sm:p-8 space-y-3">
                        <h2 className="text-2xl font-serif font-bold text-[var(--color-navy-900)]">{t("hosp.how_h")}</h2>
                        <p className="text-[17px] leading-relaxed text-[#57534E]">{t("hosp.how1")}</p>
                        <p className="text-[17px] leading-relaxed text-[#57534E]">{t("hosp.how2")}</p>
                        <p className="text-[17px] leading-relaxed text-[#57534E]">{t("hosp.how3")}</p>
                        <p className="text-[17px] leading-relaxed text-[#57534E]">{t("hosp.how_kinds")}</p>
                        <a href="/learn/network-hospital-tpa" {...(embedded ? { target: "_blank", rel: "noopener" } : {})} className="inline-block text-[16px] font-medium text-[var(--color-teal-700)] underline">{t("hosp.learn")}</a>
                    </div>

                    {meta && (
                        <div className="rounded-3xl bg-white border border-[#EFE6D8] p-6 sm:p-8">
                            <h2 className="text-2xl font-serif font-bold text-[var(--color-navy-900)] mb-1">{t("hosp.lists_h")}</h2>
                            <p className="text-[16px] text-[#57534E] mb-4">
                                {t("hosp.lists_d", { h: meta.totals.hospitals.toLocaleString("en-IN"), c: meta.totals.cities.toLocaleString("en-IN"), i: meta.totals.insurers })}
                            </p>
                            <div className="overflow-x-auto -mx-2">
                                <table className="w-full text-[16px]">
                                    <thead>
                                        <tr className="text-left text-[#6B5B45] border-b border-[#EFE6D8]">
                                            <th className="py-2 px-2 font-medium">{t("hosp.col_ins")}</th>
                                            <th className="py-2 px-2 font-medium">{t("hosp.col_date")}</th>
                                            <th className="py-2 px-2 font-medium text-right">{t("hosp.col_count")}</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {sortedInsurers.map((i) => (
                                            <tr key={i.slug} className="border-b border-[#F1E9DC] last:border-0">
                                                <td className="py-2 px-2 text-[var(--color-navy-900)]">{i.label}</td>
                                                <td className={`py-2 px-2 whitespace-nowrap ${isOld(i.listDate) ? "text-[#9A4A0E] font-medium" : ""}`}>
                                                    {fmtDate(i.listDate)}{isOld(i.listDate) ? ` (${t("hosp.old_short")})` : ""}
                                                </td>
                                                <td className="py-2 px-2 text-right tabular-nums">{i.hospitals.toLocaleString("en-IN")}</td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                            <p className="mt-4 text-[15px] text-[#57534E]">{t("hosp.missing_d")}</p>
                        </div>
                    )}

                    <div className="@5xl:col-span-2 rounded-3xl bg-[#FDF3E4] border border-[#F5D9B0] p-5 flex gap-3">
                        <Info className="w-5 h-5 shrink-0 mt-0.5 text-[#9A4A0E]" aria-hidden="true" />
                        <p className="text-[15px] leading-relaxed text-[#6B3A0C]">{t("hosp.disc")}</p>
                    </div>
                </section>
            </main>

            {bigMap && result && asked && (
                <div className="fixed inset-0 z-[60] bg-[#FBF7F0] flex flex-col" role="dialog" aria-modal="true" aria-label={t("hosp.map_label")}>
                    <div className="flex items-center gap-3 px-4 py-3 border-b border-[#EFE6D8] bg-white">
                        <div className="flex-1 min-w-0">
                            <p className="text-[16px] font-bold truncate text-[var(--color-navy-900)]">{answer ? (answer.em ? `${answer.text} ${answer.em}` : answer.text) : place}</p>
                            <p className="text-[13px] text-[#78716C]">{t("hosp.map_caption")}</p>
                        </div>
                        <button type="button" onClick={() => setBigMap(false)} autoFocus className="min-h-[44px] px-4 rounded-2xl border border-[#D6CBB8] font-semibold text-[15px] inline-flex items-center gap-1.5">
                            <X className="w-4 h-4" aria-hidden="true" />{t("hosp.map_close")}
                        </button>
                    </div>
                    <HospitalMap points={mapPoints} selected={pickedAreas.length ? pickedAreas : asked.pincode ? [asked.pincode] : []} onPick={pickFromMap} className="flex-1" label={t("hosp.map_label")} />
                </div>
            )}

            {!embedded && <Footer />}
        </div>
    );
}

function HospitalCard({ h, label, picked, t, newTab = false }: { h: Hospital; label: (s: string) => string; picked: string[]; t: (k: string, v?: any) => string; newTab?: boolean }) {
    // Inside the portal the hospital's public page opens in a new tab, so the advisor keeps the search.
    const DetailLink = ({ className, children }: { className: string; children: ReactNode }) =>
        newTab
            ? <a href={`/find-provider/h/${h.id}`} target="_blank" rel="noopener" className={className}>{children}</a>
            : <Link href={`/find-provider/h/${h.id}`} className={className}>{children}</Link>;
    const tone = KIND_TONE[h.kind];
    // Of the insurers the person picked, the ones this hospital takes; then the rest by name.
    const yours = h.insurers.filter((s) => picked.includes(s)).map(label).sort((a, b) => a.localeCompare(b));
    const rest = h.insurers.filter((s) => !picked.includes(s)).map(label).sort((a, b) => a.localeCompare(b));
    const restLine = rest.length
        ? t(yours.length ? "hosp.also_with" : "hosp.cashless_with", {
            list: rest.slice(0, 3).join(", ") + (rest.length > 3 ? t("hosp.and_more", { n: rest.length - 3 }) : ""),
        })
        : "";
    const place = `${h.city}${h.pincode ? ` ${h.pincode}` : ""}`;
    const share = `https://wa.me/?text=${encodeURIComponent(`${h.name}\n${[h.address, place].filter(Boolean).join(", ")}\n${typeof window !== "undefined" ? `${window.location.origin}/find-provider/h/${h.id}` : ""}`)}`;
    return (
        <li className="rounded-3xl bg-white border border-[#EFE6D8] p-5 sm:p-6 shadow-[0_2px_0_rgba(120,80,30,0.04)]">
            <div className="flex gap-4 items-start">
                <span className="hidden sm:inline-flex w-[52px] h-[52px] shrink-0 rounded-2xl items-center justify-center" style={{ color: tone.fg, background: tone.bg }}>
                    <KindIcon kind={h.kind} size={24} />
                </span>
                <div className="flex-1 min-w-0">
                    <p className="text-[13px] font-bold tracking-[0.04em] uppercase" style={{ color: tone.fg }}>
                        {t(`hosp.k_${h.kind}`)} · {h.area || h.city}
                    </p>
                    <DetailLink className="block mt-0.5 font-serif text-[21px] sm:text-[22px] font-bold leading-snug text-[var(--color-navy-900)] hover:text-[var(--color-teal-700)]">
                        {h.name}
                    </DetailLink>
                    <p className="mt-1.5 text-[15px] text-[#57534E] leading-relaxed">{[h.address, place].filter(Boolean).join(", ")}</p>

                    <div className="flex flex-wrap gap-2 mt-3.5 items-center">
                        {h.wide && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-[#FDEBD3] text-[#9A4A0E] font-bold text-[14px] px-3 py-1">
                                <Star className="w-3.5 h-3.5" fill="currentColor" aria-hidden="true" />{t("hosp.wide_badge")}
                            </span>
                        )}
                        {yours.map((n) => (
                            <span key={n} className="inline-flex items-center gap-1 rounded-full bg-[#E6F4F1] text-[#115E59] font-semibold text-[14px] px-3 py-1">
                                <Check className="w-3.5 h-3.5" aria-hidden="true" />{n}
                            </span>
                        ))}
                    </div>
                    {restLine && <p className="mt-2 text-[14px] text-[#78716C]">{restLine}</p>}

                    <div className="flex flex-wrap gap-2.5 mt-4">
                        <a href={mapsUrl(h)} target="_blank" rel="noopener noreferrer" className="min-h-[46px] inline-flex items-center px-5 rounded-2xl bg-[var(--color-cta)] text-white text-[15px] font-semibold hover:bg-[var(--color-cta-hover)]">
                            {t("hosp.directions")}
                        </a>
                        <DetailLink className="min-h-[46px] inline-flex items-center px-5 rounded-2xl border border-[#D6CBB8] text-[15px] font-semibold text-[#1F2937] hover:border-[var(--color-teal-600)]">
                            {t("hosp.all_details")}
                        </DetailLink>
                        <a href={share} target="_blank" rel="noopener noreferrer" className="min-h-[46px] inline-flex items-center px-5 rounded-2xl border border-[#D6CBB8] text-[15px] font-semibold text-[#1F2937] hover:border-[var(--color-teal-600)]">
                            {t("hosp.d_share")}
                        </a>
                    </div>
                </div>
            </div>
        </li>
    );
}
