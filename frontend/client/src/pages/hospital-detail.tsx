import { useEffect, useState } from "react";
import { Link } from "wouter";
import { Header } from "@/components/Header";
import { Footer } from "@/components/Footer";
import { ArrowLeft, Check, MapPin, Share2 } from "lucide-react";
import { apiFetch } from "@/lib/api";
import { useSEO } from "@/hooks/use-seo";
import { useLanguage } from "@/i18n/LanguageContext";
import { mapsUrl, useListDates, type Hospital, type InsurerMeta } from "@/lib/hospitals";

/*
 * One hospital: which insurers give cashless there, which lists do not
 * include it, directions, and what to do before a planned admission. Reached
 * from the finder's Details button and from shared links, so it loads by id
 * on its own (/api/hospitals/h/:id).
 */

interface Detail {
    hospital: Hospital;
    notOn: string[];
    insurers: InsurerMeta[];
}

export default function HospitalDetail({ id }: { id: string }) {
    const { t } = useLanguage();
    const { fmtDate, isOld } = useListDates();
    const [data, setData] = useState<Detail | null>(null);
    const [state, setState] = useState<"loading" | "ok" | "missing" | "error">("loading");

    useSEO({
        title: data ? `${data.hospital.name}, ${data.hospital.city}: cashless insurers | IndSure` : "Hospital | IndSure",
        description: data ? t("hosp.d_seo", { name: data.hospital.name, n: data.hospital.insurers.length }) : "",
        noindex: true,
    });

    const load = () => {
        setState("loading");
        apiFetch(`/api/hospitals/h/${encodeURIComponent(id)}`)
            .then(async (r) => {
                if (r.status === 404) { setState("missing"); return; }
                if (!r.ok) throw new Error();
                setData(await r.json());
                setState("ok");
            })
            .catch(() => setState("error"));
    };
    useEffect(load, [id]);

    const back = (
        <button
            type="button"
            onClick={() => (window.history.length > 1 ? window.history.back() : (window.location.href = "/find-provider"))}
            className="inline-flex items-center gap-2 min-h-[44px] text-[16px] font-semibold text-[var(--color-teal-700)]"
        >
            <ArrowLeft className="w-5 h-5" aria-hidden="true" />
            {t("hosp.d_back")}
        </button>
    );

    const byslug = new Map((data?.insurers ?? []).map((i) => [i.slug, i]));
    const label = (s: string) => byslug.get(s)?.label ?? s;
    const yes = data ? [...data.hospital.insurers].sort((a, b) => label(a).localeCompare(label(b))) : [];
    const no = data ? [...data.notOn].sort((a, b) => label(a).localeCompare(label(b))) : [];
    const h = data?.hospital;

    const shareUrl = h && typeof window !== "undefined"
        ? `https://wa.me/?text=${encodeURIComponent(
            `${h.name}\n${[h.address, h.city, h.pincode].filter(Boolean).join(", ")}\n\n${t("hosp.d_yes")}: ${yes.map(label).join(", ")}\n\n${window.location.href}`,
        )}`
        : "";

    return (
        <div className="bg-[var(--color-cream-main)] text-[var(--color-text-main)] font-sans min-h-screen flex flex-col">
            <Header />
            <main className="flex-grow pt-[88px] pb-16">
                <div className="container-editorial max-w-3xl space-y-5">
                    {back}

                    {state === "loading" && (
                        <div className="space-y-3" aria-hidden="true">
                            <div className="h-10 w-3/4 rounded-lg bg-white animate-pulse" />
                            <div className="h-40 rounded-2xl bg-white animate-pulse" />
                        </div>
                    )}

                    {(state === "missing" || state === "error") && (
                        <div role="alert" className="rounded-2xl bg-white border border-[var(--color-border-light)] p-6 space-y-3">
                            <p className="text-[18px] font-semibold">{state === "missing" ? t("hosp.d_missing") : t("hosp.err_load")}</p>
                            <div className="flex gap-3 flex-wrap">
                                {state === "error" && <button type="button" onClick={load} className="min-h-[44px] px-4 rounded-xl border border-[var(--color-teal-600)] text-[var(--color-teal-700)] font-semibold">{t("hosp.retry")}</button>}
                                <Link href="/find-provider" className="min-h-[44px] inline-flex items-center px-4 rounded-xl bg-[var(--color-cta)] text-white font-semibold">{t("hosp.d_find")}</Link>
                            </div>
                        </div>
                    )}

                    {state === "ok" && h && data && (
                        <>
                            <div>
                                <h1 className="font-serif font-bold text-3xl sm:text-4xl leading-tight text-[var(--color-navy-900)]">{h.name}</h1>
                                <p className="mt-2 text-[17px] text-[var(--color-text-secondary)] leading-relaxed">
                                    <MapPin className="inline w-4 h-4 -mt-0.5 mr-1" aria-hidden="true" />
                                    {[h.address, `${h.city}${h.pincode ? ` ${h.pincode}` : ""}`, h.state].filter(Boolean).join(", ")}
                                </p>
                                <p className="mt-3 inline-block rounded-full bg-white border border-[var(--color-border-light)] px-3 py-1 text-[14px] font-semibold text-[var(--color-text-secondary)]">
                                    {t("hosp.d_on_n", { n: yes.length, t: data.insurers.length })}
                                </p>
                            </div>

                            <div className="flex flex-wrap gap-3">
                                <a href={mapsUrl(h)} target="_blank" rel="noopener noreferrer" className="flex-1 min-w-[150px] min-h-[50px] inline-flex items-center justify-center gap-2 rounded-xl bg-[var(--color-cta)] text-white text-[16px] font-semibold hover:bg-[var(--color-cta-hover)]">
                                    <MapPin className="w-5 h-5" aria-hidden="true" />{t("hosp.directions")}
                                </a>
                                <a href={shareUrl} target="_blank" rel="noopener noreferrer" className="flex-1 min-w-[150px] min-h-[50px] inline-flex items-center justify-center gap-2 rounded-xl border border-[var(--color-teal-600)] bg-white text-[var(--color-teal-700)] text-[16px] font-semibold">
                                    <Share2 className="w-5 h-5" aria-hidden="true" />{t("hosp.d_share")}
                                </a>
                            </div>

                            <section className="rounded-2xl bg-white border border-[var(--color-border-light)] p-5 sm:p-6">
                                <h2 className="text-[18px] font-bold mb-3">{t("hosp.d_yes")}</h2>
                                <ul className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-2.5 text-[16px]">
                                    {yes.map((s) => {
                                        const m = byslug.get(s);
                                        return (
                                            <li key={s} className="flex items-start gap-2">
                                                <Check className="w-5 h-5 shrink-0 text-[var(--color-teal-700)] mt-0.5" aria-hidden="true" />
                                                <span>
                                                    <span className="font-semibold">{label(s)}</span>
                                                    {m?.listDate && (
                                                        <span className={`block text-[13px] ${isOld(m.listDate) ? "text-[var(--color-amber-800,#92400e)]" : "text-[var(--color-text-secondary)]"}`}>
                                                            {t("hosp.d_list_dated", { d: fmtDate(m.listDate) })}{isOld(m.listDate) ? ` (${t("hosp.old_short")})` : ""}
                                                        </span>
                                                    )}
                                                </span>
                                            </li>
                                        );
                                    })}
                                </ul>
                                {no.length ? (
                                    <>
                                        <h2 className="text-[18px] font-bold mt-6 mb-2">{t("hosp.d_no")}</h2>
                                        <p className="text-[16px] text-[var(--color-text-secondary)] leading-relaxed">
                                            {no.map(label).join(", ")}. {t("hosp.d_no_note")}
                                        </p>
                                    </>
                                ) : (
                                    <p className="mt-5 text-[16px] text-[var(--color-text-secondary)]">{t("hosp.d_none_no")}</p>
                                )}
                                <p className="mt-4 text-[14px] text-[var(--color-text-secondary)]">{t("hosp.missing_short")}</p>
                            </section>

                            <section className="rounded-2xl bg-[var(--color-teal-50)] border border-[var(--color-teal-200)] p-5 sm:p-6">
                                <h2 className="text-[18px] font-bold mb-2 text-[var(--color-teal-900,#134E4A)]">{t("hosp.d_before")}</h2>
                                <ol className="list-decimal pl-5 space-y-1.5 text-[16px] text-[var(--color-teal-900,#134E4A)] leading-relaxed">
                                    <li>{t("hosp.d_b1")}</li>
                                    <li>{t("hosp.d_b2")}</li>
                                    <li>{t("hosp.d_b3")}</li>
                                </ol>
                            </section>

                            <p className="text-[14px] text-[var(--color-text-secondary)] leading-relaxed">{t("hosp.disc")}</p>
                        </>
                    )}
                </div>
            </main>
            <Footer />
        </div>
    );
}
