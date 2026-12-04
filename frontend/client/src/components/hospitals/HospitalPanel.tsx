import { useEffect, useRef, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { Loader2, Search, X } from "lucide-react";
import { apiFetch } from "@/lib/api";
import { useLanguage } from "@/i18n/LanguageContext";
import { KIND_ORDER, mapsUrl, useListDates, type Hospital, type HospitalKind } from "@/lib/hospitals";
import { KIND_TONE, KindIcon } from "@/components/hospitals/parts";

/*
 * One insurer's cashless hospitals in one city, opened over whatever page the
 * reader is on (the policy report first; compare, calculator and the advisor
 * portal later). A sheet from the bottom on a phone, a panel from the right on
 * wider screens. Radix Dialog gives it the focus trap, Escape and scroll lock.
 *
 * It only reads: city and insurer go to /api/hospitals/search as query
 * parameters, nothing about the person, and nothing is stored on the device.
 */

/** The server ignores a limit and pages by 25 (filter_engine.ts). */
const PAGE = 25;
/** Same rule as the server's WIDELY_ACCEPTED_MIN, for the "on N of 15" line. */
const LIST_COUNT = 15;

/** Words every list spells differently ("Hospital" vs "Hospitals", "Pvt Ltd").
 *  The search wants every word in the name, so these only cause false misses. */
const FILLER = new Set(["hospital", "hospitals", "clinic", "clinics", "pvt", "private", "ltd", "limited", "the", "and", "of"]);
export function searchWords(raw: string): string {
    const words = raw.toLowerCase().replace(/[^a-z0-9\u0900-\u097f]+/g, " ").split(" ").filter(Boolean);
    const kept = words.filter((w) => !FILLER.has(w));
    return (kept.length ? kept : words).join(" ");
}
export const nameHas = (name: string, words: string) => {
    const n = name.toLowerCase().replace(/[^a-z0-9\u0900-\u097f]+/g, " ");
    return words.split(" ").every((w) => n.includes(w));
};

interface SearchResult {
    total: number;
    totalAnyInsurer?: number;
    results: Hospital[];
    kindCounts: Record<string, number>;
}

export interface HospitalPanelProps {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    /** Slug in /api/hospitals, e.g. "star_health". */
    insurer: string;
    insurerLabel: string;
    listDate: string | null;
    /** A city the API knows (it answered a search for it). */
    city: string;
    /** Search to start with, e.g. a hospital name the reader typed. */
    initialQuery?: string;
}

export function HospitalPanel({ open, onOpenChange, insurer, insurerLabel, listDate, city, initialQuery = "" }: HospitalPanelProps) {
    const { t } = useLanguage();
    const { fmtDate } = useListDates();
    const [q, setQ] = useState(initialQuery);
    const [wide, setWide] = useState(false);
    const [kind, setKind] = useState<HospitalKind | "">("");
    const [data, setData] = useState<SearchResult | null>(null);
    const [rows, setRows] = useState<Hospital[]>([]);
    const [loading, setLoading] = useState(false);
    const [failed, setFailed] = useState(false);
    /** Not on this list, but a hospital by this name is on another insurer's list here. */
    const [onOtherList, setOnOtherList] = useState(false);
    const seq = useRef(0);
    const searchBox = useRef<HTMLInputElement>(null);
    const words = searchWords(q);

    // A new opening starts from what the reader typed on the page.
    useEffect(() => { if (open) { setQ(initialQuery); setWide(false); setKind(""); } }, [open, initialQuery]);

    const params = (offset: number) => {
        const p = new URLSearchParams({ insurer, city, limit: String(PAGE), offset: String(offset) });
        if (words) p.set("q", words);
        if (wide) p.set("wide", "1");
        if (kind) p.set("kind", kind);
        return p;
    };

    // Typing waits a moment before searching; toggles search at once.
    useEffect(() => {
        if (!open) return;
        const id = ++seq.current;
        setLoading(true);
        const timer = setTimeout(async () => {
            setLoading(true);
            setFailed(false);
            try {
                const r = await apiFetch(`/api/hospitals/search?${params(0)}`);
                if (!r.ok) throw new Error(String(r.status));
                const j: SearchResult = await r.json();
                // totalAnyInsurer also counts address matches, so check the names before
                // saying the hospital is on another insurer's list.
                let other = false;
                if (!j.total && words && (j.totalAnyInsurer ?? 0) > 0) {
                    const a = await apiFetch(`/api/hospitals/search?${new URLSearchParams({ city, q: words })}`);
                    if (a.ok) other = ((await a.json()).results as Hospital[]).some((h) => nameHas(h.name, words));
                }
                if (id !== seq.current) return;
                setOnOtherList(other);
                setData(j);
                setRows(j.results);
            } catch {
                if (id === seq.current) { setFailed(true); setData(null); setRows([]); }
            } finally {
                if (id === seq.current) setLoading(false);
            }
        }, q === initialQuery ? 0 : 350);
        return () => clearTimeout(timer);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [open, q, wide, kind, insurer, city]);

    const more = async () => {
        const id = seq.current;
        setLoading(true);
        try {
            const r = await apiFetch(`/api/hospitals/search?${params(rows.length)}`);
            if (!r.ok) throw new Error(String(r.status));
            const j: SearchResult = await r.json();
            if (id === seq.current) setRows((old) => {
                const seen = new Set(old.map((h) => h.id));
                return [...old, ...j.results.filter((h) => !seen.has(h.id))];
            });
        } catch {
            /* the button stays; the reader can tap it again */
        } finally {
            if (id === seq.current) setLoading(false);
        }
    };

    const total = data?.total ?? 0;
    const filtered = wide || !!kind;
    // The server falls back to the address when no name matches. Say so, never "found".
    const addressOnly = !!words && rows.length > 0 && !rows.some((h) => nameHas(h.name, words));
    const finderUrl = (() => {
        const p = new URLSearchParams({ insurer, city });
        if (q.trim()) p.set("q", q.trim());
        if (wide) p.set("wide", "1");
        if (kind) p.set("kind", kind);
        return `/find-provider?${p}`;
    })();
    const shareUrl = (() => {
        if (typeof window === "undefined") return "";
        const head = t("hosp_panel.share_head", { n: total.toLocaleString("en-IN"), city, ins: insurerLabel, date: listDate ? fmtDate(listDate) : "" });
        const lines = rows.slice(0, 10).map((h, i) => `${i + 1}. ${h.name}, ${h.area || h.city}${h.pincode ? ` ${h.pincode}` : ""}`);
        return `https://wa.me/?text=${encodeURIComponent([head, "", ...lines, "", t("hosp_panel.note"), "", `${t("hosp.share_full")} ${window.location.origin}${finderUrl}`].join("\n"))}`;
    })();

    const kindsHere = KIND_ORDER.filter((k) => (data?.kindCounts?.[k] ?? 0) > 0 || k === kind);
    const chip = "inline-flex items-center gap-1.5 shrink-0 min-h-[44px] px-4 rounded-full border text-[15px] font-medium";

    return (
        <Dialog.Root open={open} onOpenChange={onOpenChange}>
            <Dialog.Portal>
                <Dialog.Overlay className="fixed inset-0 z-[70] bg-[#0B1120]/40" />
                <Dialog.Content
                    aria-describedby={undefined}
                    onOpenAutoFocus={(e) => { if (initialQuery) { e.preventDefault(); searchBox.current?.focus(); } }}
                    className="fixed z-[71] bg-[#FBF7F0] flex flex-col shadow-[0_-12px_40px_rgba(11,17,32,0.18)] outline-none
                        inset-x-0 bottom-0 max-h-[88dvh] h-[88dvh] rounded-t-[22px]
                        sm:inset-y-0 sm:right-0 sm:left-auto sm:bottom-auto sm:h-full sm:max-h-none sm:w-[480px] sm:rounded-none sm:border-l sm:border-[#EFE6D8]"
                >
                    <div aria-hidden="true" className="sm:hidden mx-auto mt-2.5 h-[5px] w-11 rounded-full bg-[#D6CBB8]" />
                    <div className="px-4 sm:px-6 pt-3 sm:pt-6 pb-3 border-b border-[#EFE6D8] bg-[#F6EEDF] sm:bg-[#F6EEDF] space-y-3">
                        <div className="flex items-start gap-3">
                            <div className="flex-1 min-w-0">
                                <Dialog.Title className="font-serif text-[22px] leading-snug font-bold text-[var(--color-navy-900)]">
                                    {data && !loading
                                        ? t(`${filtered ? "hosp_panel.title_filtered" : "hosp_panel.title"}${total === 1 ? "_1" : ""}`, { n: total.toLocaleString("en-IN"), city, ins: insurerLabel })
                                        : t("hosp_panel.title_loading", { city, ins: insurerLabel })}
                                </Dialog.Title>
                                {listDate && (
                                    <p className="mt-1 text-[14px] text-[#6B5B45]">{t("hosp_panel.list_date", { ins: insurerLabel, date: fmtDate(listDate) })}</p>
                                )}
                            </div>
                            <Dialog.Close
                                aria-label={t("hosp_panel.close")}
                                className="shrink-0 w-11 h-11 rounded-xl border border-[#D6CBB8] bg-white inline-flex items-center justify-center text-[#1F2937] hover:border-[var(--color-teal-600)]"
                            >
                                <X className="w-5 h-5" aria-hidden="true" />
                            </Dialog.Close>
                        </div>
                        <label className="flex items-center gap-2.5 rounded-2xl border border-[#EFE6D8] bg-white px-3 min-h-[48px] focus-within:border-[var(--color-teal-600)]">
                            <Search className="w-5 h-5 text-[var(--color-teal-600)] shrink-0" aria-hidden="true" />
                            <span className="sr-only">{t("hosp_panel.search_label")}</span>
                            <input
                                ref={searchBox}
                                type="search"
                                value={q}
                                onChange={(e) => setQ(e.target.value)}
                                placeholder={t("hosp_panel.search_ph")}
                                className="flex-1 min-w-0 bg-transparent outline-none text-[16px] text-[#1F2937] placeholder:text-[#78716C]"
                            />
                        </label>
                        <div className="flex gap-2 overflow-x-auto -mx-1 px-1 pb-1">
                            <button
                                type="button"
                                aria-pressed={wide}
                                onClick={() => setWide((w) => !w)}
                                className={`${chip} ${wide ? "border-[#C2410C] bg-[#FDEBD3] text-[#9A3412] font-semibold" : "border-[#EFE6D8] bg-white text-[#1F2937]"}`}
                            >
                                ★ {t("hosp.wide_filter")}
                            </button>
                            <label className={`${chip} border-[#EFE6D8] bg-white text-[#1F2937] pr-2`}>
                                <span className="sr-only">{t("hosp_panel.kind_label")}</span>
                                <select
                                    value={kind}
                                    onChange={(e) => setKind(e.target.value as HospitalKind | "")}
                                    className="bg-transparent outline-none text-[15px] min-h-[40px] cursor-pointer"
                                >
                                    <option value="">{t("hosp_panel.kind_all")}</option>
                                    {kindsHere.map((k) => (
                                        <option key={k} value={k}>{t(`hosp.kf_${k}`)} ({(data?.kindCounts?.[k] ?? 0).toLocaleString("en-IN")})</option>
                                    ))}
                                </select>
                            </label>
                        </div>
                    </div>

                    <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-4" aria-live="polite" aria-busy={loading}>
                        {failed ? (
                            <p className="text-[16px] text-[#57534E]">{t("hosp_panel.failed")}</p>
                        ) : data && total === 0 ? (
                            <p className="text-[16px] leading-relaxed text-[#57534E]">
                                {!q.trim()
                                    ? t("hosp_panel.none")
                                    : onOtherList && !filtered
                                        ? t("hosp_panel.none_other", { name: q.trim(), ins: insurerLabel })
                                        : t("hosp_panel.none_name", { name: q.trim(), ins: insurerLabel })}
                            </p>
                        ) : (
                            <>
                                {data && words && !loading && (
                                    <p className="mb-3 text-[15px] text-[#57534E]">
                                        {addressOnly
                                            ? t("hosp_panel.address_only", { name: q.trim() })
                                            : t(total === 1 ? "hosp_panel.found_name_1" : "hosp_panel.found_name", { n: total.toLocaleString("en-IN") })}
                                    </p>
                                )}
                                <ul className="space-y-2.5">
                                    {rows.map((h) => {
                                        const tone = KIND_TONE[h.kind];
                                        return (
                                            <li key={h.id} className="rounded-[18px] border border-[#EFE6D8] bg-white p-3.5 flex gap-3 items-start">
                                                <span className="shrink-0 w-10 h-10 rounded-xl inline-flex items-center justify-center" style={{ color: tone.fg, background: tone.bg }}>
                                                    <KindIcon kind={h.kind} size={20} />
                                                </span>
                                                <div className="flex-1 min-w-0">
                                                    <p className="text-[14px] font-bold uppercase tracking-wide" style={{ color: tone.fg }}>
                                                        {[t(`hosp.k_${h.kind}`), h.area || h.city].filter(Boolean).join(" · ")}
                                                    </p>
                                                    <a
                                                        href={`/find-provider/h/${h.id}`}
                                                        target="_blank"
                                                        rel="noopener"
                                                        className="block mt-0.5 text-[16px] font-bold leading-snug text-[var(--color-navy-900)] hover:underline"
                                                    >
                                                        {h.name}
                                                    </a>
                                                    <p className="mt-1 text-[14px] text-[#57534E]">
                                                        {h.wide ? `★ ${t("hosp.wide_badge")} · ` : ""}{t("hosp_panel.on_lists", { n: h.insurers.length, of: LIST_COUNT })}
                                                    </p>
                                                </div>
                                                <a
                                                    href={mapsUrl(h)}
                                                    target="_blank"
                                                    rel="noopener noreferrer"
                                                    className="shrink-0 min-h-[44px] inline-flex items-center px-3 rounded-xl border border-[#D6CBB8] text-[14px] font-semibold text-[#1F2937] hover:border-[var(--color-teal-600)]"
                                                >
                                                    {t("hosp.directions")}
                                                </a>
                                            </li>
                                        );
                                    })}
                                </ul>
                                {loading && (
                                    <p className="mt-4 flex items-center gap-2 text-[15px] text-[#57534E]">
                                        <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" /> {t("hosp_panel.loading")}
                                    </p>
                                )}
                                {!loading && rows.length < total && (
                                    <button
                                        type="button"
                                        onClick={more}
                                        className="mt-4 w-full min-h-[48px] rounded-xl border border-[#D6CBB8] bg-white text-[15px] font-semibold text-[#1F2937] hover:border-[var(--color-teal-600)]"
                                    >
                                        {t("hosp.more")}
                                    </button>
                                )}
                                <p className="mt-5 text-[14px] leading-relaxed text-[#6B5B45]">{t("hosp_panel.note")}</p>
                            </>
                        )}
                    </div>

                    <div className="px-4 sm:px-6 py-3 border-t border-[#EFE6D8] bg-white grid grid-cols-2 gap-2.5 pb-[max(12px,env(safe-area-inset-bottom))]">
                        {rows.length ? (
                            <a
                                href={shareUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="min-h-[48px] inline-flex items-center justify-center rounded-xl bg-[var(--color-teal-600)] text-white text-[15px] font-semibold text-center px-2"
                            >
                                {t("hosp_panel.share")}
                            </a>
                        ) : (
                            <button type="button" disabled className="min-h-[48px] rounded-xl bg-[var(--color-teal-600)] text-white text-[15px] font-semibold px-2 opacity-50">
                                {t("hosp_panel.share")}
                            </button>
                        )}
                        <a
                            href={finderUrl}
                            target="_blank"
                            rel="noopener"
                            className="min-h-[48px] inline-flex items-center justify-center rounded-xl border border-[var(--color-teal-600)] text-[var(--color-teal-600)] text-[15px] font-semibold text-center px-2"
                        >
                            {t("hosp_panel.full")}
                        </a>
                    </div>
                </Dialog.Content>
            </Dialog.Portal>
        </Dialog.Root>
    );
}
