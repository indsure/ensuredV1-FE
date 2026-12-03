import { useEffect, useState } from "react";
import { Hospital as HospitalIcon } from "lucide-react";
import { apiFetch } from "@/lib/api";
import { useLanguage } from "@/i18n/LanguageContext";
import { mapsUrl, useListDates, type Hospital, type InsurerMeta } from "@/lib/hospitals";
import { KIND_TONE, KindIcon } from "@/components/hospitals/parts";
import { HospitalPanel } from "@/components/hospitals/HospitalPanel";

/*
 * "Where can you go cashless?" inside a health policy report's Network & Access
 * card (founder, 2026-12-03: moved there from answer 2).
 * It needs the policy's insurer (one of the lists we hold) and a city the
 * hospital search knows. Without both it renders nothing, rather than a count
 * that belongs to nobody.
 *
 * Wording stays on the list, never on the policy: "on Star Health's list we
 * hold, dated ...". A hospital missing from a list is not proof it refuses
 * cashless, and a hospital on it can still drop out, so the block says so.
 */

const SHOWN = 5;

interface Facts {
    total: number;
    anyTotal: number;
    top: Hospital[];
    meta: InsurerMeta;
    /** The five are general hospitals (else: the first five of the whole list). */
    general: boolean;
    city: string;
}

/** "Pune, Maharashtra" -> "Pune", "Pune 411001" -> "Pune", "Mumbai Suburban" -> "Mumbai".
 *  The search takes a city name on its own. */
export function cityForSearch(raw?: string | null): string | null {
    const c = (raw ?? "")
        .split(",")[0]
        .replace(/[-s]*d{6}/g, " ")
        .replace(/s+(suburban|urban|rural|district|city)$/i, "")
        .replace(/s+/g, " ")
        .trim();
    return c.length >= 2 ? c : null;
}

export function ReportHospitals({ insurerSlug, city: rawCity, onShown, inCard = false }: {
    insurerSlug: string | null;
    city?: string | null;
    /** Told whether the block is on screen, so the report can fall back to the policy's own count. */
    onShown?: (shown: boolean) => void;
    /** Inside a card that already has a header: no big heading, no outer box. */
    inCard?: boolean;
}) {
    const { t } = useLanguage();
    const { fmtDate } = useListDates();
    const [facts, setFacts] = useState<Facts | null>(null);
    const [typed, setTyped] = useState("");
    const [panel, setPanel] = useState<{ open: boolean; q: string }>({ open: false, q: "" });
    const city = cityForSearch(rawCity);

    useEffect(() => {
        setFacts(null);
        onShown?.(false);
        if (!insurerSlug || !city) return;
        let gone = false;
        (async () => {
            try {
                const p = new URLSearchParams({ insurer: insurerSlug, city });
                // The names come from general hospitals: sorted by how many lists carry them,
                // the first rows of the whole list are often eye clinics that tie on 15 of 15.
                const g = new URLSearchParams({ insurer: insurerSlug, city, kind: "general" });
                const [sr, gr, mr] = await Promise.all([
                    apiFetch(`/api/hospitals/search?${p}`),
                    apiFetch(`/api/hospitals/search?${g}`),
                    apiFetch("/api/hospitals/meta"),
                ]);
                if (!sr.ok || !mr.ok) return; // unknown city or no list: show nothing
                const s = await sr.json();
                const m = await mr.json();
                const gen = gr.ok ? await gr.json() : null;
                const meta: InsurerMeta | undefined = m.insurers?.find((i: InsurerMeta) => i.slug === insurerSlug);
                if (gone || !meta || !s.total) return;
                const general = (gen?.results?.length ?? 0) >= SHOWN;
                const top: Hospital[] = (general ? gen.results : s.results).slice(0, SHOWN);
                setFacts({ total: s.total, anyTotal: s.totalAnyInsurer, top, meta, city, general });
                onShown?.(true);
            } catch {
                /* network trouble: the block stays hidden */
            }
        })();
        return () => { gone = true; };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [insurerSlug, city]);

    if (!facts) return null;
    const n = facts.total.toLocaleString("en-IN");
    const ins = facts.meta.label;

    return (
        <section className={inCard ? "mb-6 pb-6 border-b border-[var(--color-border-light)] print:hidden" : "mb-16 print:hidden"} aria-labelledby="rpt-hosp-h">
            <div className={`flex items-center gap-3 ${inCard ? "mb-1" : "mb-2"}`}>
                <HospitalIcon className={`${inCard ? "w-5 h-5" : "w-6 h-6"} text-[var(--color-teal-600)]`} aria-hidden="true" />
                <h3 id="rpt-hosp-h" className={inCard ? "font-serif text-xl text-[var(--color-navy-900)]" : "font-serif text-2xl text-[var(--color-navy-900)]"}>{t("rpt_hosp.title")}</h3>
            </div>
            <p className={`text-[15px] text-[var(--color-text-secondary)] ${inCard ? "mb-5" : "mb-6"}`}>{t("rpt_hosp.sub", { ins, date: fmtDate(facts.meta.listDate) })}</p>

            <div className={inCard ? "space-y-6" : "bg-white border border-[var(--color-border-light)] rounded-2xl p-5 sm:p-6 space-y-6"}>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
                    <div>
                        <p className="text-[14px] font-semibold uppercase tracking-wider text-[var(--color-text-secondary)]">{t("rpt_hosp.f_ins", { ins, city: facts.city })}</p>
                        <p className="mt-1 text-3xl font-bold text-[var(--color-green-primary)]">{n}</p>
                        <p className="mt-0.5 text-[14px] text-[var(--color-text-secondary)]">{t("rpt_hosp.f_ins_d")}</p>
                    </div>
                    <div>
                        <p className="text-[14px] font-semibold uppercase tracking-wider text-[var(--color-text-secondary)]">{t("rpt_hosp.f_any", { city: facts.city })}</p>
                        <p className="mt-1 text-3xl font-bold text-[var(--color-navy-900)]">{facts.anyTotal.toLocaleString("en-IN")}</p>
                        <p className="mt-0.5 text-[14px] text-[var(--color-text-secondary)]">{t("rpt_hosp.f_any_d")}</p>
                    </div>
                </div>

                <form
                    onSubmit={(e) => { e.preventDefault(); setPanel({ open: true, q: typed.trim() }); }}
                    className="space-y-2"
                >
                    <label htmlFor="rpt-hosp-q" className="block text-[16px] font-semibold text-[var(--color-navy-900)]">{t("rpt_hosp.check")}</label>
                    <div className="flex gap-2">
                        <input
                            id="rpt-hosp-q"
                            type="search"
                            value={typed}
                            onChange={(e) => setTyped(e.target.value)}
                            placeholder={t("rpt_hosp.check_ph")}
                            className="flex-1 min-w-0 min-h-[48px] rounded-xl border border-[var(--color-border-light)] px-3 text-[16px] outline-none focus:border-[var(--color-teal-600)]"
                        />
                        <button type="submit" className="shrink-0 min-h-[48px] px-5 rounded-xl bg-[var(--color-teal-600)] text-white text-[15px] font-semibold">
                            {t("rpt_hosp.check_btn")}
                        </button>
                    </div>
                </form>

                <div>
                    <p className="text-[15px] font-semibold text-[var(--color-navy-900)] mb-3">{t(facts.general ? "rpt_hosp.some" : "rpt_hosp.some_all", { ins, city: facts.city })}</p>
                    <ul className="divide-y divide-[var(--color-border-light)] border-y border-[var(--color-border-light)]">
                        {facts.top.map((h) => {
                            const tone = KIND_TONE[h.kind];
                            return (
                                <li key={h.id} className="py-3 flex items-center gap-3">
                                    <span className="shrink-0 w-10 h-10 rounded-xl inline-flex items-center justify-center" style={{ color: tone.fg, background: tone.bg }}>
                                        <KindIcon kind={h.kind} size={20} />
                                    </span>
                                    <div className="flex-1 min-w-0">
                                        <a href={`/find-provider/h/${h.id}`} target="_blank" rel="noopener" className="block text-[16px] font-semibold leading-snug text-[var(--color-navy-900)] hover:underline">
                                            {h.name}
                                        </a>
                                        <p className="text-[14px] text-[var(--color-text-secondary)]">
                                            {[t(`hosp.k_${h.kind}`), h.area || h.city].filter(Boolean).join(" · ")}
                                            {h.wide ? ` · ★ ${t("hosp.wide_badge")}` : ""}
                                        </p>
                                    </div>
                                    <a
                                        href={mapsUrl(h)}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="shrink-0 min-h-[44px] inline-flex items-center px-3 rounded-xl border border-[var(--color-border-light)] text-[14px] font-semibold text-[var(--color-navy-900)] hover:border-[var(--color-teal-600)]"
                                    >
                                        {t("hosp.directions")}
                                    </a>
                                </li>
                            );
                        })}
                    </ul>
                    <p className="mt-2 text-[14px] text-[var(--color-text-secondary)]">{t("rpt_hosp.order")}</p>
                </div>

                <div className="flex flex-col sm:flex-row sm:items-center gap-3 sm:justify-between">
                    <p className="text-[14px] text-[var(--color-text-secondary)]">{t("hosp_panel.note")}</p>
                    <button
                        type="button"
                        onClick={() => setPanel({ open: true, q: "" })}
                        className="shrink-0 min-h-[48px] px-5 rounded-xl border border-[var(--color-teal-600)] text-[var(--color-teal-600)] text-[15px] font-semibold"
                    >
                        {t("rpt_hosp.all", { n })}
                    </button>
                </div>
            </div>

            <HospitalPanel
                open={panel.open}
                onOpenChange={(open) => setPanel((p) => ({ ...p, open }))}
                insurer={facts.meta.slug}
                insurerLabel={ins}
                listDate={facts.meta.listDate}
                city={facts.city}
                initialQuery={panel.q}
            />
        </section>
    );
}
