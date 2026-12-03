import { useEffect, useState } from "react";
import { Link } from "wouter";
import { Header } from "@/components/Header";
import { Footer } from "@/components/Footer";
import { ArrowLeft, Check, Copy, MapPin, Share2, Star, X } from "lucide-react";
import { apiFetch } from "@/lib/api";
import { useSEO } from "@/hooks/use-seo";
import { useLanguage } from "@/i18n/LanguageContext";
import { mapsUrl, useListDates, type Hospital, type InsurerMeta } from "@/lib/hospitals";
import { KIND_TONE, KindIcon } from "@/components/hospitals/parts";
import { HospitalMap } from "@/components/hospitals/HospitalMap";

/*
 * One hospital (v2): which of our insurer lists include it, insurer by
 * insurer with each list's date, directions, sharing, what to do before a
 * planned admission, and the other hospitals in the same pincode. Reached
 * from the finder and from shared links, so it loads by id on its own
 * (/api/hospitals/h/:id).
 */

interface Detail {
    hospital: Hospital;
    notOn: string[];
    insurers: InsurerMeta[];
    samePinTotal: number;
    samePin: Hospital[];
}

export default function HospitalDetail({ id }: { id: string }) {
    const { t } = useLanguage();
    const { fmtDate, isOld } = useListDates();
    const [data, setData] = useState<Detail | null>(null);
    const [state, setState] = useState<"loading" | "ok" | "missing" | "error">("loading");
    const [copied, setCopied] = useState(false);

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
    useEffect(() => { window.scrollTo(0, 0); }, [id]);

    const goBack = () => (window.history.length > 1 ? window.history.back() : (window.location.href = "/find-provider"));

    const h = data?.hospital;
    const place = h ? `${h.city}${h.pincode ? ` ${h.pincode}` : ""}` : "";
    const fullAddress = h ? [h.address, place, h.state].filter(Boolean).join(", ") : "";
    const tone = h ? KIND_TONE[h.kind] : KIND_TONE.general;
    // Every insurer list we hold, in name order, marked yes or no for this hospital.
    const grid = data
        ? [...data.insurers].sort((a, b) => a.label.localeCompare(b.label)).map((m) => ({ ...m, yes: data.hospital.insurers.includes(m.slug) }))
        : [];
    const yesCount = grid.filter((g) => g.yes).length;

    const shareUrl = h && typeof window !== "undefined"
        ? `https://wa.me/?text=${encodeURIComponent(
            `${h.name}\n${fullAddress}\n\n${t("hosp.d_yes")}: ${grid.filter((g) => g.yes).map((g) => g.label).join(", ")}\n\n${window.location.href}`,
        )}`
        : "";

    const copyAddress = async () => {
        try {
            await navigator.clipboard.writeText(`${h!.name}, ${fullAddress}`);
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
        } catch {
            setCopied(false);
        }
    };

    return (
        <div className="bg-[#FBF7F0] text-[#1F2937] font-sans min-h-screen flex flex-col">
            <Header />
            <main className="flex-grow pt-[72px]">
                <section className="bg-gradient-to-b from-[#F6EEDF] to-[#FBF7F0] border-b border-[#EFE6D8]">
                    <div className="container-editorial max-w-6xl py-6 sm:py-8">
                        <button type="button" onClick={goBack} className="inline-flex items-center gap-2 min-h-[44px] text-[16px] font-semibold text-[var(--color-teal-700)]">
                            <ArrowLeft className="w-5 h-5" aria-hidden="true" />
                            {t("hosp.d_back")}
                        </button>

                        {state === "loading" && (
                            <div className="mt-4 space-y-3" aria-hidden="true">
                                <div className="h-10 w-3/4 rounded-xl bg-white animate-pulse" />
                                <div className="h-6 w-1/2 rounded-xl bg-white animate-pulse" />
                            </div>
                        )}

                        {(state === "missing" || state === "error") && (
                            <div role="alert" className="mt-4 rounded-3xl bg-white border border-[#EFE6D8] p-6 space-y-3">
                                <p className="text-[18px] font-semibold">{state === "missing" ? t("hosp.d_missing") : t("hosp.err_load")}</p>
                                <div className="flex gap-3 flex-wrap">
                                    {state === "error" && <button type="button" onClick={load} className="min-h-[44px] px-4 rounded-2xl border border-[var(--color-teal-600)] text-[var(--color-teal-700)] font-semibold">{t("hosp.retry")}</button>}
                                    <Link href="/find-provider" className="min-h-[44px] inline-flex items-center px-4 rounded-2xl bg-[var(--color-cta)] text-white font-semibold">{t("hosp.d_find")}</Link>
                                </div>
                            </div>
                        )}

                        {state === "ok" && h && (
                            <div className="mt-3 flex flex-wrap gap-5 items-end justify-between">
                                <div className="flex-[1_1_560px] min-w-0">
                                    <div className="flex flex-wrap gap-2 mb-3">
                                        <span className="inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[13px] font-bold" style={{ color: tone.fg, background: tone.bg }}>
                                            <KindIcon kind={h.kind} size={15} />{t(`hosp.k_${h.kind}`)} · {h.area || h.city}
                                        </span>
                                        {h.wide && (
                                            <span className="inline-flex items-center gap-1 rounded-full bg-[#FDEBD3] text-[#9A4A0E] font-bold text-[13px] px-3 py-1">
                                                <Star className="w-3.5 h-3.5" fill="currentColor" aria-hidden="true" />{t("hosp.wide_badge")}
                                            </span>
                                        )}
                                    </div>
                                    <h1 className="font-serif font-bold text-[32px] sm:text-[42px] leading-[1.08] tracking-[-0.015em] text-[var(--color-navy-900)]">{h.name}</h1>
                                    <p className="mt-2.5 text-[17px] sm:text-[18px] text-[#57534E] leading-relaxed">
                                        <MapPin className="inline w-[18px] h-[18px] -mt-1 mr-1 text-[#C2410C]" aria-hidden="true" />{fullAddress}
                                    </p>
                                </div>
                                <div className="flex flex-wrap gap-2.5">
                                    <a href={mapsUrl(h)} target="_blank" rel="noopener noreferrer" className="min-h-[50px] inline-flex items-center gap-2 px-5 rounded-2xl bg-[var(--color-cta)] text-white text-[16px] font-semibold hover:bg-[var(--color-cta-hover)]">
                                        <MapPin className="w-5 h-5" aria-hidden="true" />{t("hosp.directions")}
                                    </a>
                                    <a href={shareUrl} target="_blank" rel="noopener noreferrer" className="min-h-[50px] inline-flex items-center gap-2 px-5 rounded-2xl border border-[var(--color-teal-600)] bg-white text-[var(--color-teal-700)] text-[16px] font-semibold">
                                        <Share2 className="w-5 h-5" aria-hidden="true" />{t("hosp.d_share_wa")}
                                    </a>
                                    <button type="button" onClick={copyAddress} className="min-h-[50px] inline-flex items-center gap-2 px-5 rounded-2xl border border-[#D6CBB8] bg-white text-[#1F2937] text-[16px] font-semibold">
                                        <Copy className="w-5 h-5" aria-hidden="true" />{copied ? t("hosp.d_copied") : t("hosp.d_copy")}
                                    </button>
                                </div>
                            </div>
                        )}
                    </div>
                </section>

                {state === "ok" && h && data && (
                    <div className="container-editorial max-w-6xl py-7 pb-16 flex flex-wrap gap-6 items-start">
                        <section className="flex-[999_1_580px] min-w-0 rounded-3xl bg-white border border-[#EFE6D8] p-5 sm:p-7">
                            <h2 className="font-serif font-bold text-[24px] sm:text-[26px] text-[var(--color-navy-900)]">
                                {t("hosp.d_grid_h_a")} <span className="text-[var(--color-teal-700)]">{t("hosp.d_grid_h_b", { n: yesCount, t: grid.length })}</span>
                            </h2>
                            <p className="mt-1.5 mb-5 text-[15px] text-[#57534E] leading-relaxed">{t("hosp.d_grid_sub")}</p>
                            <ul className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-2.5">
                                {grid.map((g) => {
                                    const old = isOld(g.listDate);
                                    return (
                                        <li key={g.slug} className={`flex gap-3 items-start rounded-2xl p-3.5 border ${g.yes ? "bg-[#F1F8F5] border-[#CDE7DF]" : "bg-[#FAF7F2] border-[#EFE6D8]"}`}>
                                            <span className={`w-7 h-7 shrink-0 rounded-full inline-flex items-center justify-center ${g.yes ? "bg-[var(--color-teal-700)] text-white" : "bg-[#EDE5D8] text-[#78716C]"}`}>
                                                {g.yes ? <Check className="w-4 h-4" aria-hidden="true" /> : <X className="w-4 h-4" aria-hidden="true" />}
                                            </span>
                                            <span className="min-w-0">
                                                <span className={`block text-[16px] font-semibold ${g.yes ? "text-[var(--color-navy-900)]" : "text-[#78716C]"}`}>
                                                    {g.label}<span className="sr-only">: {g.yes ? t("hosp.d_yes_short") : t("hosp.d_no_short")}</span>
                                                </span>
                                                <span className={`block text-[13px] ${old ? "text-[#9A4A0E]" : "text-[#78716C]"}`} aria-hidden="true">
                                                    {g.yes ? t("hosp.d_yes_short") : t("hosp.d_no_short")}{g.listDate ? ` · ${t("hosp.d_list_dated", { d: fmtDate(g.listDate) })}` : ""}{old ? ` (${t("hosp.old_short")})` : ""}
                                                </span>
                                            </span>
                                        </li>
                                    );
                                })}
                            </ul>
                            <p className="mt-5 text-[14px] text-[#78716C] leading-relaxed">{t("hosp.missing_short")}</p>
                        </section>

                        <div className="flex-[1_1_300px] lg:max-w-[380px] min-w-0 space-y-5">
                            {h.lat != null && h.lng != null && h.pincode && (
                                <div className="rounded-3xl bg-white border border-[#EFE6D8] overflow-hidden">
                                    <HospitalMap single points={[{ pin: h.pincode, count: 1, area: h.area, lat: h.lat, lng: h.lng }]} className="h-[200px]" label={t("hosp.map_label")} />
                                    <p className="px-4 py-3 text-[13px] text-[#78716C]">{t("hosp.d_map_caption", { pin: h.pincode })}</p>
                                </div>
                            )}
                            <section className="rounded-3xl bg-[#FDF3E4] border border-[#F5D9B0] p-5 sm:p-6">
                                <h2 className="text-[18px] font-bold mb-2 text-[#6B3A0C]">{t("hosp.d_before")}</h2>
                                <ol className="list-decimal pl-5 space-y-1.5 text-[16px] text-[#6B3A0C] leading-relaxed">
                                    <li>{t("hosp.d_b1")}</li>
                                    <li>{t("hosp.d_b2")}</li>
                                    <li>{t("hosp.d_b3")}</li>
                                </ol>
                            </section>

                            {data.samePin.length > 0 && (
                                <section className="rounded-3xl bg-white border border-[#EFE6D8] p-5 sm:p-6">
                                    <h2 className="text-[18px] font-bold text-[var(--color-navy-900)]">{t("hosp.d_same_pin_h", { pin: h.area ? `${h.area} (${h.pincode})` : h.pincode ?? "" })}</h2>
                                    <p className="text-[14px] text-[#78716C] mb-3">{t("hosp.d_same_pin_n", { n: data.samePinTotal })}</p>
                                    <ul className="space-y-1">
                                        {data.samePin.map((o) => (
                                            <li key={o.id} className="border-t border-[#F1E9DC] first:border-0">
                                                <Link href={`/find-provider/h/${o.id}`} className="flex items-center gap-3 py-2.5 group">
                                                    <span className="w-9 h-9 shrink-0 rounded-xl inline-flex items-center justify-center" style={{ color: KIND_TONE[o.kind].fg, background: KIND_TONE[o.kind].bg }}>
                                                        <KindIcon kind={o.kind} size={18} />
                                                    </span>
                                                    <span className="flex-1 min-w-0">
                                                        <span className="block text-[15px] font-semibold text-[var(--color-navy-900)] group-hover:text-[var(--color-teal-700)]">{o.name}</span>
                                                        <span className="block text-[13px] text-[#78716C]">{t(`hosp.k_${o.kind}`)}</span>
                                                    </span>
                                                    <span className="shrink-0 rounded-full bg-[#E6F4F1] text-[#115E59] text-[13px] font-semibold px-2.5 py-0.5">{t("hosp.d_n_lists", { n: o.insurers.length })}</span>
                                                </Link>
                                            </li>
                                        ))}
                                    </ul>
                                </section>
                            )}

                            <p className="text-[14px] text-[#78716C] leading-relaxed px-1">{t("hosp.disc")}</p>
                        </div>
                    </div>
                )}
            </main>
            <Footer />
        </div>
    );
}
