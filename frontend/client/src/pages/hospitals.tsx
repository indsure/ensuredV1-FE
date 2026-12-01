import { useEffect, useMemo, useRef, useState } from "react";
import { Header } from "@/components/Header";
import { Footer } from "@/components/Footer";
import { Building2, ChevronDown, ExternalLink, Info, MapPin, Search } from "lucide-react";
import { apiFetch } from "@/lib/api";
import { Eyebrow } from "@/components/marketing";
import { useSEO } from "@/hooks/use-seo";
import { seoFor } from "@/data/seo-pages";
import { useLanguage } from "@/i18n/LanguageContext";

/*
 * Cashless hospital finder.
 *
 * The question people bring here is "does my insurer give cashless at this
 * hospital?" or "which hospitals near me take my insurer?", so the page asks
 * for the insurer and a hospital name or pincode, and answers with a plain
 * yes or no and the list itself. Every number comes from /api/hospitals,
 * which counts each hospital once however many insurers list it.
 */

interface InsurerMeta {
    slug: string;
    label: string;
    listDate: string | null;
    hospitals: number;
}

interface Meta {
    builtAt: string;
    totals: { hospitals: number; insurers: number; cities: number; pincodes: number };
    insurers: InsurerMeta[];
    states: { name: string; hospitals: number; cities: { name: string; hospitals: number }[] }[];
}

interface Hospital {
    name: string;
    address: string;
    city: string;
    state: string;
    pincode: string | null;
    insurers: string[];
}

interface SearchResult {
    total: number;
    totalAnyInsurer: number;
    offset: number;
    limit: number;
    results: Hospital[];
    insurerCounts: { insurer_slug: string; hospital_count: number }[];
    nearby: { total: number; results: Hospital[] } | null;
}

interface Query {
    insurer: string;
    q: string;
    state: string;
    city: string;
}

const EMPTY: Query = { insurer: "", q: "", state: "", city: "" };
const PIN = /^[1-9]\d{5}$/;
const OLD_LIST_DAYS = 365;

function readUrl(): Query {
    if (typeof window === "undefined") return EMPTY;
    const p = new URLSearchParams(window.location.search);
    return {
        insurer: p.get("insurer") ?? "",
        q: p.get("q") ?? "",
        state: p.get("state") ?? "",
        city: p.get("city") ?? "",
    };
}

function writeUrl(q: Query) {
    const p = new URLSearchParams();
    (Object.keys(q) as (keyof Query)[]).forEach((k) => q[k] && p.set(k, q[k]));
    const url = `${window.location.pathname}${p.toString() ? `?${p}` : ""}`;
    if (url !== `${window.location.pathname}${window.location.search}`) window.history.pushState(null, "", url);
}

/** The search box holds a name or a pincode; split it for the API. */
function toParams(q: Query, offset = 0, withInsurer = true) {
    const p = new URLSearchParams();
    const text = q.q.trim();
    if (PIN.test(text)) p.set("pincode", text);
    else if (text) p.set("q", text);
    if (withInsurer && q.insurer) p.set("insurer", q.insurer);
    if (q.state) p.set("state", q.state);
    if (q.city) p.set("city", q.city);
    if (offset) p.set("offset", String(offset));
    return p;
}

function canSearch(q: Query) {
    const text = q.q.trim();
    return PIN.test(text) || text.replace(/[^a-z0-9]/gi, "").length >= 3 || !!q.city || !!q.state;
}

function mapsUrl(h: Hospital) {
    const query = [h.name, h.address, h.city, h.pincode].filter(Boolean).join(", ");
    return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
}

export default function HospitalFinder() {
    const { t, locale } = useLanguage();
    useSEO(seoFor("/find-provider"));

    const [meta, setMeta] = useState<Meta | null>(null);
    const [metaError, setMetaError] = useState(false);
    const [form, setForm] = useState<Query>(readUrl);
    const [asked, setAsked] = useState<Query | null>(null);
    const [result, setResult] = useState<SearchResult | null>(null);
    // Filled only when the chosen insurer has none of the matches: the same
    // search across every insurer, so the person sees who does list it.
    const [others, setOthers] = useState<SearchResult | null>(null);
    const [loading, setLoading] = useState(false);
    const [loadingMore, setLoadingMore] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [showPlace, setShowPlace] = useState(() => !!(form.state || form.city));
    const resultsRef = useRef<HTMLDivElement>(null);

    const insurerBySlug = useMemo(() => new Map((meta?.insurers ?? []).map((i) => [i.slug, i])), [meta]);
    const label = (slug: string) => insurerBySlug.get(slug)?.label ?? slug.replace(/_/g, " ");
    const cities = useMemo(() => meta?.states.find((s) => s.name === form.state)?.cities ?? [], [meta, form.state]);

    const fmtDate = (iso: string | null) => {
        if (!iso) return "";
        const d = new Date(`${iso}T00:00:00`);
        return d.toLocaleDateString(locale === "hi" ? "hi-IN" : "en-IN", { day: "numeric", month: "short", year: "numeric" });
    };
    const isOld = (iso: string | null) => !!iso && (Date.now() - new Date(`${iso}T00:00:00`).getTime()) / 86400000 > OLD_LIST_DAYS;

    const loadMeta = () => {
        setMetaError(false);
        apiFetch("/api/hospitals/meta")
            .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
            .then(setMeta)
            .catch(() => setMetaError(true));
    };
    useEffect(loadMeta, []);

    const run = async (q: Query, pushUrl: boolean) => {
        if (!canSearch(q)) {
            setError(t("hosp.need_input"));
            return;
        }
        if (pushUrl) writeUrl(q);
        setLoading(true);
        setError(null);
        setOthers(null);
        try {
            const r = await apiFetch(`/api/hospitals/search?${toParams(q)}`);
            const body = await r.json().catch(() => null);
            if (!r.ok || !body) throw new Error(body?.error || t("hosp.err_load"));
            setResult(body);
            setAsked(q);
            if (q.insurer && body.total === 0 && body.totalAnyInsurer > 0) {
                const r2 = await apiFetch(`/api/hospitals/search?${toParams(q, 0, false)}`);
                if (r2.ok) setOthers(await r2.json());
            }
            requestAnimationFrame(() => resultsRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
        } catch (e: any) {
            setError(e?.message || t("hosp.err_load"));
        } finally {
            setLoading(false);
        }
    };

    // Open a shared link or come back with Back: run what the URL says.
    useEffect(() => {
        const initial = readUrl();
        if (canSearch(initial)) run(initial, false);
        const onPop = () => {
            const q = readUrl();
            setForm(q);
            if (canSearch(q)) run(q, false);
            else { setResult(null); setAsked(null); setOthers(null); }
        };
        window.addEventListener("popstate", onPop);
        return () => window.removeEventListener("popstate", onPop);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const loadMore = async () => {
        if (!asked || !result) return;
        setLoadingMore(true);
        try {
            const r = await apiFetch(`/api/hospitals/search?${toParams(asked, result.results.length)}`);
            if (!r.ok) throw new Error();
            const body: SearchResult = await r.json();
            setResult({ ...result, results: [...result.results, ...body.results] });
        } catch {
            setError(t("hosp.err_load"));
        } finally {
            setLoadingMore(false);
        }
    };

    const onSubmit = (e: React.FormEvent) => {
        e.preventDefault();
        run(form, true);
    };

    const set = (patch: Partial<Query>) => setForm((f) => ({ ...f, ...patch }));

    // ── The one-line answer above the list ───────────────────────────────
    const answer = (() => {
        if (!result || !asked) return null;
        const text = asked.q.trim();
        const pin = PIN.test(text) ? text : "";
        const name = !pin ? text : "";
        const place = pin || asked.city || asked.state || "";
        const ins = asked.insurer ? label(asked.insurer) : "";
        const n = result.total;
        if (name && ins) {
            return n > 0
                ? { tone: "yes" as const, text: t(n === 1 ? "hosp.yes_one" : "hosp.yes_n", { n, q: name, ins }) }
                : { tone: "no" as const, text: t("hosp.no_line", { q: name, ins }) };
        }
        if (name) return n > 0 ? { tone: "info" as const, text: t("hosp.name_any", { n, q: name }) } : null;
        if (ins) return { tone: n > 0 ? ("yes" as const) : ("no" as const), text: t("hosp.area_ins", { n, place, ins, t: result.totalAnyInsurer }) };
        return { tone: "info" as const, text: t("hosp.area_any", { n, place }) };
    })();

    const shown = others ?? result;

    return (
        <div className="bg-[var(--color-cream-main)] text-[var(--color-text-main)] font-sans min-h-screen flex flex-col">
            <Header />

            <main className="flex-grow pt-28 sm:pt-32 pb-16">
                {/* ── Search ─────────────────────────────────────────── */}
                <section className="px-4">
                    <div className="mx-auto w-full max-w-3xl">
                        <div className="text-center mb-8 flex flex-col items-center gap-4">
                            <Eyebrow accent="var(--lob-travel)" icon={Building2}>{t("hosp.eyebrow")}</Eyebrow>
                            <h1 className="font-serif font-bold tracking-[-0.03em] leading-[1.08] text-4xl sm:text-5xl text-[var(--color-navy-900)]">
                                {t("hosp.h_a")} <span className="italic text-[var(--lob-travel)]">{t("hosp.h_b")}</span>
                            </h1>
                            <p className="max-w-2xl text-lg leading-relaxed text-[var(--color-text-secondary)]">{t("hosp.sub")}</p>
                        </div>

                        <form onSubmit={onSubmit} className="rounded-2xl bg-white border border-[var(--color-border-light)] p-5 sm:p-7 shadow-[0_20px_50px_-30px_rgba(15,23,42,0.45)] space-y-5">
                            <div>
                                <label htmlFor="hf-insurer" className="block text-[17px] font-semibold text-[var(--color-navy-900)] mb-2">
                                    {t("hosp.insurer")}
                                </label>
                                <select
                                    id="hf-insurer"
                                    value={form.insurer}
                                    onChange={(e) => set({ insurer: e.target.value })}
                                    className="w-full h-13 min-h-[52px] rounded-xl border border-[var(--color-border-medium)] bg-white px-4 text-[17px] text-[var(--color-text-main)] focus:outline-none focus:border-[var(--color-teal-600)] focus:ring-2 focus:ring-[var(--color-teal-100)]"
                                >
                                    <option value="">{t("hosp.any_insurer")}</option>
                                    {(meta?.insurers ?? []).map((i) => (
                                        <option key={i.slug} value={i.slug}>{i.label}</option>
                                    ))}
                                </select>
                            </div>

                            <div>
                                <label htmlFor="hf-q" className="block text-[17px] font-semibold text-[var(--color-navy-900)] mb-2">
                                    {t("hosp.search_label")}
                                </label>
                                <input
                                    id="hf-q"
                                    type="search"
                                    inputMode="search"
                                    autoComplete="off"
                                    value={form.q}
                                    maxLength={80}
                                    onChange={(e) => set({ q: e.target.value })}
                                    aria-describedby="hf-q-help"
                                    className="w-full min-h-[52px] rounded-xl border border-[var(--color-border-medium)] bg-white px-4 text-[17px] text-[var(--color-text-main)] focus:outline-none focus:border-[var(--color-teal-600)] focus:ring-2 focus:ring-[var(--color-teal-100)]"
                                />
                                <p id="hf-q-help" className="mt-1.5 text-[15px] text-[var(--color-text-secondary)]">{t("hosp.search_help")}</p>
                            </div>

                            <div>
                                <button
                                    type="button"
                                    onClick={() => setShowPlace((v) => !v)}
                                    aria-expanded={showPlace}
                                    className="inline-flex items-center gap-1.5 text-[16px] font-medium text-[var(--color-teal-700)] hover:underline"
                                >
                                    <MapPin className="w-4 h-4" aria-hidden="true" />
                                    {t("hosp.more_options")}
                                    <ChevronDown className={`w-4 h-4 transition-transform ${showPlace ? "rotate-180" : ""}`} aria-hidden="true" />
                                </button>
                                {showPlace && (
                                    <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-4">
                                        <div>
                                            <label htmlFor="hf-state" className="block text-[16px] font-medium text-[var(--color-navy-900)] mb-1.5">{t("hosp.state")}</label>
                                            <select
                                                id="hf-state"
                                                value={form.state}
                                                onChange={(e) => set({ state: e.target.value, city: "" })}
                                                className="w-full min-h-[48px] rounded-xl border border-[var(--color-border-medium)] bg-white px-3 text-[16px] focus:outline-none focus:border-[var(--color-teal-600)]"
                                            >
                                                <option value="">{t("hosp.any_state")}</option>
                                                {(meta?.states ?? []).map((s) => <option key={s.name} value={s.name}>{s.name}</option>)}
                                            </select>
                                        </div>
                                        <div>
                                            <label htmlFor="hf-city" className="block text-[16px] font-medium text-[var(--color-navy-900)] mb-1.5">{t("hosp.city")}</label>
                                            <select
                                                id="hf-city"
                                                value={form.city}
                                                disabled={!form.state}
                                                onChange={(e) => set({ city: e.target.value })}
                                                className="w-full min-h-[48px] rounded-xl border border-[var(--color-border-medium)] bg-white px-3 text-[16px] focus:outline-none focus:border-[var(--color-teal-600)] disabled:bg-[var(--color-cream-main)] disabled:text-[var(--color-text-secondary)]"
                                            >
                                                <option value="">{form.state ? t("hosp.any_city") : t("hosp.state_first")}</option>
                                                {cities.map((c) => <option key={c.name} value={c.name}>{c.name}</option>)}
                                            </select>
                                        </div>
                                    </div>
                                )}
                            </div>

                            <button
                                type="submit"
                                disabled={loading}
                                className="w-full min-h-[52px] rounded-xl bg-[var(--color-cta)] text-white text-[17px] font-semibold hover:bg-[var(--color-cta-hover)] transition-colors inline-flex items-center justify-center gap-2 disabled:opacity-60"
                            >
                                <Search className="w-5 h-5" aria-hidden="true" />
                                {loading ? t("hosp.searching") : t("hosp.find")}
                            </button>

                            {(error || metaError) && (
                                <div role="alert" className="rounded-xl border border-[var(--color-red-200,#fecaca)] bg-[var(--color-red-50,#fef2f2)] px-4 py-3 text-[16px] text-[var(--color-red-800,#991b1b)] flex flex-wrap items-center gap-3">
                                    <span>{error || t("hosp.err_load")}</span>
                                    {metaError && (
                                        <button type="button" onClick={loadMeta} className="font-semibold underline">{t("hosp.retry")}</button>
                                    )}
                                </div>
                            )}
                        </form>

                        <p className="mt-4 text-center text-[15px] text-[var(--color-text-secondary)]">{t("hosp.confirm")}</p>
                    </div>
                </section>

                {/* ── Results ────────────────────────────────────────── */}
                <div ref={resultsRef} className="scroll-mt-28">
                    {result && asked && !loading && (
                        <section className="px-4 mt-10" aria-live="polite">
                            <div className="mx-auto w-full max-w-3xl space-y-6">
                                {answer && (
                                    <div
                                        className={`rounded-2xl px-5 py-4 text-[18px] leading-relaxed font-semibold border ${
                                            answer.tone === "yes"
                                                ? "bg-[var(--color-teal-50)] border-[var(--color-teal-200)] text-[var(--color-teal-900,#134e4a)]"
                                                : answer.tone === "no"
                                                    ? "bg-[var(--color-amber-50,#fffbeb)] border-[var(--color-amber-200,#fde68a)] text-[var(--color-amber-900,#78350f)]"
                                                    : "bg-white border-[var(--color-border-light)] text-[var(--color-navy-900)]"
                                        }`}
                                    >
                                        {answer.text}
                                    </div>
                                )}

                                {asked.insurer && (() => {
                                    const m = insurerBySlug.get(asked.insurer);
                                    if (!m?.listDate) return null;
                                    return (
                                        <p className="text-[15px] text-[var(--color-text-secondary)]">
                                            {t("hosp.list_date", { ins: m.label, d: fmtDate(m.listDate) })}
                                            {isOld(m.listDate) && <strong className="block mt-1 text-[var(--color-amber-800,#92400e)]">{t("hosp.old_list", { ins: m.label })}</strong>}
                                        </p>
                                    );
                                })()}

                                {others && (
                                    <p className="text-[17px] text-[var(--color-navy-900)]">
                                        {(() => {
                                            const byName = !!asked.q.trim() && !PIN.test(asked.q.trim());
                                            const one = others.total === 1;
                                            return t(byName ? (one ? "hosp.others_one" : "hosp.others_n") : (one ? "hosp.others_area_one" : "hosp.others_area_n"), { n: others.total });
                                        })()}
                                    </p>
                                )}

                                {/* No name typed: how many of the hospitals here each insurer takes. */}
                                {!asked.q.trim() || PIN.test(asked.q.trim()) ? (
                                    result.insurerCounts.length > 0 && (
                                        <details className="rounded-2xl bg-white border border-[var(--color-border-light)] px-5 py-4">
                                            <summary className="cursor-pointer text-[17px] font-semibold text-[var(--color-navy-900)]">
                                                {t("hosp.by_insurer_h")}
                                            </summary>
                                            <ul className="mt-3 divide-y divide-[var(--color-border-light)]">
                                                {result.insurerCounts.map((c) => (
                                                    <li key={c.insurer_slug} className="flex items-center justify-between py-2 text-[16px]">
                                                        <span className={c.insurer_slug === asked.insurer ? "font-semibold text-[var(--color-navy-900)]" : ""}>{label(c.insurer_slug)}</span>
                                                        <span className="tabular-nums text-[var(--color-text-secondary)]">
                                                            {t("hosp.of_n", { n: c.hospital_count, t: result.totalAnyInsurer })}
                                                        </span>
                                                    </li>
                                                ))}
                                            </ul>
                                        </details>
                                    )
                                ) : null}

                                {shown && shown.results.length > 0 && (
                                    <ul className="space-y-4">
                                        {shown.results.map((h, i) => (
                                            <HospitalCard key={`${h.name}-${h.pincode}-${i}`} h={h} label={label} highlight={asked.insurer} t={t} />
                                        ))}
                                    </ul>
                                )}

                                {shown === result && result.results.length < result.total && (
                                    <div className="text-center space-y-2">
                                        <p className="text-[15px] text-[var(--color-text-secondary)]">{t("hosp.showing", { a: result.results.length, t: result.total })}</p>
                                        <button
                                            type="button"
                                            onClick={loadMore}
                                            disabled={loadingMore}
                                            className="min-h-[48px] px-6 rounded-xl border border-[var(--color-teal-600)] text-[var(--color-teal-700)] text-[16px] font-semibold hover:bg-[var(--color-teal-50)] disabled:opacity-60"
                                        >
                                            {loadingMore ? t("hosp.searching") : t("hosp.more")}
                                        </button>
                                    </div>
                                )}

                                {result.nearby && result.nearby.results.length > 0 && (
                                    <div className="space-y-4 pt-2">
                                        <div>
                                            <h2 className="text-2xl font-serif font-bold text-[var(--color-navy-900)]">{t("hosp.nearby_h")}</h2>
                                            <p className="text-[16px] text-[var(--color-text-secondary)]">{t("hosp.nearby_d", { pin: asked.q.trim(), n: result.nearby.total })}</p>
                                        </div>
                                        <ul className="space-y-4">
                                            {result.nearby.results.map((h, i) => (
                                                <HospitalCard key={`nb-${h.name}-${h.pincode}-${i}`} h={h} label={label} highlight={asked.insurer} t={t} />
                                            ))}
                                        </ul>
                                    </div>
                                )}

                                {(!shown || shown.results.length === 0) && !(result.nearby?.results.length) && (
                                    <div className="rounded-2xl bg-white border border-[var(--color-border-light)] px-5 py-6 text-center">
                                        <h2 className="text-xl font-bold text-[var(--color-navy-900)] mb-1">{t("hosp.none_h")}</h2>
                                        <p className="text-[16px] text-[var(--color-text-secondary)]">{t("hosp.none_d")}</p>
                                    </div>
                                )}
                            </div>
                        </section>
                    )}
                </div>

                {/* ── How it works + which lists we hold ─────────────── */}
                <section className="px-4 mt-16">
                    <div className="mx-auto w-full max-w-3xl space-y-8">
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
                                    {t("hosp.lists_d", {
                                        h: meta.totals.hospitals.toLocaleString("en-IN"),
                                        c: meta.totals.cities.toLocaleString("en-IN"),
                                        i: meta.totals.insurers,
                                    })}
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
                                            {[...meta.insurers].sort((a, b) => a.label.localeCompare(b.label)).map((i) => (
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

                        <div className="rounded-2xl bg-[var(--color-blue-50)] border border-[var(--color-blue-100)] p-5 flex gap-3">
                            <Info className="w-5 h-5 shrink-0 mt-0.5 text-[var(--color-blue-700)]" aria-hidden="true" />
                            <p className="text-[15px] leading-relaxed text-[var(--color-navy-900)]">{t("hosp.disc")}</p>
                        </div>
                    </div>
                </section>
            </main>

            <Footer />
        </div>
    );
}

function HospitalCard({ h, label, highlight, t }: { h: Hospital; label: (s: string) => string; highlight: string; t: (k: string, v?: any) => string }) {
    const [open, setOpen] = useState(false);
    const names = h.insurers.map(label).sort((a, b) => a.localeCompare(b));
    return (
        <li className="rounded-2xl bg-white border border-[var(--color-border-light)] p-5">
            <h3 className="text-[19px] font-bold leading-snug text-[var(--color-navy-900)]">{h.name}</h3>
            {h.address && <p className="mt-1 text-[16px] leading-relaxed text-[var(--color-text-secondary)]">{h.address}</p>}
            <p className="mt-1 text-[16px] font-medium text-[var(--color-navy-900)]">
                {h.city}{h.pincode ? ` ${h.pincode}` : ""}, {h.state}
            </p>
            <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2">
                <button
                    type="button"
                    onClick={() => setOpen((v) => !v)}
                    aria-expanded={open}
                    className="text-[16px] font-medium text-[var(--color-teal-700)] hover:underline inline-flex items-center gap-1"
                >
                    {t(h.insurers.length === 1 ? "hosp.taken_one" : "hosp.taken_n", { n: h.insurers.length })}
                    <ChevronDown className={`w-4 h-4 transition-transform ${open ? "rotate-180" : ""}`} aria-hidden="true" />
                </button>
                <a
                    href={mapsUrl(h)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-[16px] font-medium text-[var(--color-teal-700)] hover:underline inline-flex items-center gap-1"
                >
                    {t("hosp.maps")}
                    <ExternalLink className="w-4 h-4" aria-hidden="true" />
                </a>
            </div>
            {open && (
                <ul className="mt-3 flex flex-wrap gap-2">
                    {h.insurers.map((s) => ({ s, n: label(s) })).sort((a, b) => a.n.localeCompare(b.n)).map(({ s, n }) => (
                        <li
                            key={s}
                            className={`rounded-full px-3 py-1 text-[15px] border ${s === highlight ? "bg-[var(--color-teal-50)] border-[var(--color-teal-600)] font-semibold" : "border-[var(--color-border-light)]"}`}
                        >
                            {n}
                        </li>
                    ))}
                </ul>
            )}
            {names.length === 0 && null}
        </li>
    );
}
