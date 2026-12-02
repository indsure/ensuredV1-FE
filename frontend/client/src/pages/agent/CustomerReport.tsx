/**
 * Family report: every policy a family holds with the advisor, on one page, plus a PDF.
 * Plan: docs/plans/2026-12-02-family-report.md. The model is built in shared/familyReport.ts
 * and the page and the PDF both render it, so they never disagree.
 */
import { useCallback, useEffect, useState } from "react";
import { useLocation, useParams } from "wouter";
import { differenceInCalendarDays, format } from "date-fns";
import { Calculator, Download, ExternalLink, Loader2 } from "lucide-react";

import { useAgent } from "@/context/AgentContext";
import { BackLink } from "@/components/agent/BackLink";
import { InlineErrorState } from "@/components/agent/InlineErrorState";
import { Button } from "@/components/ui/button";
import { toast } from "@/hooks/use-toast";
import { useLanguage } from "@/i18n/LanguageContext";
import { dateLocale, tOr } from "@/i18n";
import { formatAmount } from "@/lib/customers";
import { inr, licYearlyPremium, payerName, planLabel } from "@/lib/lic";
import { buildPdfBrand, fileStem, myAdvisorIdentity } from "@/lib/pdfBrand";
import { loadFamilyReport, type FamilyReportData } from "@/lib/familyReportData";
import { joinNames, type PolicyCard, type SharedProblem } from "@shared/familyReport";

const lowerFirst = (x: string) => x.charAt(0).toLowerCase() + x.slice(1);
const NF_KEY: Record<string, string> = { health: "nf_health", term: "nf_term", life: "nf_life", motor: "nf_motor" };

export default function CustomerReport() {
  const { id } = useParams<{ id: string }>();
  const [, setLocation] = useLocation();
  const { agent } = useAgent();
  const { t, locale } = useLanguage();
  const dl = { locale: dateLocale(locale) };
  const fr = (k: string, v?: Record<string, unknown>) => t(`family_report.${k}`, v as any);
  const names = (xs: string[]) => joinNames(xs, fr("and"));
  const day = (iso: string) => format(new Date(`${iso.slice(0, 10)}T00:00:00`), "d MMM yyyy", dl);
  const tl = (ty: string) => tOr(t, `common.type_${ty}`, ty);

  const [data, setData] = useState<FamilyReportData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [advisorName, setAdvisorName] = useState<string | null>(null);
  const [downloading, setDownloading] = useState(false);

  const load = useCallback(async () => {
    if (!id || !agent?.agentId) return;
    setLoading(true);
    setError(null);
    try {
      const d = await loadFamilyReport(agent.agentId, id);
      if (!d) throw new Error(fr("not_found"));
      setData(d);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : t("common.unknown_error"));
    } finally {
      setLoading(false);
    }
  }, [id, agent?.agentId]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    let live = true;
    myAdvisorIdentity(agent).then((a) => { if (live) setAdvisorName(a?.name ?? null); }).catch(() => {});
    return () => { live = false; };
  }, [agent?.agentId]);

  async function downloadPdf() {
    if (!data || downloading) return;
    setDownloading(true);
    try {
      // Loaded on demand: react-pdf and the fonts are only fetched when someone downloads.
      const [{ pdf }, { FamilyReportPDF }, { registerPdfFonts }] = await Promise.all([
        import("@react-pdf/renderer"),
        import("@/components/FamilyReportPDF"),
        import("@/components/PolicyPDFDocument"),
      ]);
      registerPdfFonts();
      let brand = null;
      try { brand = await buildPdfBrand(await myAdvisorIdentity(agent)); } catch { brand = null; }
      const blob = await pdf(<FamilyReportPDF data={data} brand={brand} />).toBlob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${fileStem(data.customer.name, "family")}_family_report.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      console.error("Family report download failed:", err);
      toast({ variant: "destructive", title: fr("pdf_failed") });
    } finally {
      setDownloading(false);
    }
  }

  const backTo = `/agent/customers/${id}`;

  if (error) {
    return (
      <div className="space-y-4">
        <BackLink to={backTo} label={t("customer_detail.back")} />
        <InlineErrorState message={error === fr("not_found") ? error : undefined} onRetry={load} />
      </div>
    );
  }

  if (loading || !data) {
    return (
      <div className="space-y-4">
        <BackLink to={backTo} label={t("customer_detail.back")} />
        <div className="rounded-2xl bg-white p-10 text-center text-slate-500">{fr("loading")}</div>
      </div>
    );
  }

  const { customer, model, stats, calc, lic, people, familyCustomers, licToday } = data;
  // The customer page's own "next premium" rule, so the two pages always show the same date.
  const firstRenewal = stats.nextPremium?.date?.slice(0, 10) ?? null;
  const firstIn = firstRenewal ? differenceInCalendarDays(new Date(`${firstRenewal}T00:00:00`), new Date()) : null;
  const healthCards = model.cards.filter((c) => c.type === "health");
  const sameDay = model.switchGroups.length === 1 && model.switchCount > 1 && !!model.switchGroups[0].renews;

  return (
    <div className="space-y-6 pb-10 animate-in fade-in duration-500 print:space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <BackLink to={backTo} label={fr("back", { name: customer.name })} />
        <div className="flex flex-wrap gap-2">
          <Button className="min-h-11 bg-[#0F766E] hover:bg-[#0B5F59]" onClick={downloadPdf} disabled={downloading || model.cards.length === 0}>
            {downloading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Download className="mr-2 h-4 w-4" />}
            {downloading ? fr("downloading") : fr("download")}
          </Button>
        </div>
      </div>

      {/* HEADER */}
      <section className="rounded-2xl bg-white p-6 sm:p-8 shadow-sm border border-slate-100 flex flex-wrap items-start justify-between gap-5">
        <div className="min-w-0">
          <p className="text-sm font-bold uppercase tracking-widest text-[#0F766E]">{fr("title")}</p>
          <h1 className="mt-1 font-['Playfair_Display'] text-3xl sm:text-4xl font-bold text-slate-900 break-words">{customer.name}</h1>
          <p className="mt-2 text-base text-slate-600">
            {[people.length ? names(people) : null, customer.city, format(new Date(), "d MMM yyyy", dl)].filter(Boolean).join(" · ")}
          </p>
          {familyCustomers.length > 1 && (
            <p className="mt-1 text-sm text-slate-600">{fr("family_of", { count: familyCustomers.length })}: {names(familyCustomers.map((c) => c.name))}</p>
          )}
        </div>
        {advisorName && (
          <div className="text-right">
            <p className="text-sm text-slate-600">{fr("prepared_by")}</p>
            <p className="text-base font-bold text-slate-900">{advisorName}</p>
          </div>
        )}
      </section>

      {model.cards.length === 0 && lic.length === 0 ? (
        <section className="rounded-2xl bg-white p-10 text-center text-base text-slate-600 border border-slate-100">{fr("empty")}</section>
      ) : (
        <>
          {/* AT A GLANCE */}
          <section className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            <Stat label={fr("stat_people")} value={String(people.length || "—")} sub={people.length ? names(people) : null} />
            <Stat
              label={fr("stat_policies")}
              value={String(stats.policyCount)}
              sub={Object.entries(stats.byType).map(([ty, n]) => `${ty === "lic" ? t("layout.type_lic") : tl(ty)} × ${n}`).join(", ")}
            />
            <Stat
              label={fr("stat_premium")}
              value={stats.totalPremium != null ? formatAmount(Math.round(stats.totalPremium)) : "—"}
              sub={stats.totalPremium != null ? fr("premium_of", { priced: stats.pricedCount, total: stats.inForceCount }) : null}
            />
            <div className="rounded-2xl border border-orange-300 bg-orange-50 p-5">
              <p className="text-sm font-bold uppercase tracking-wide text-orange-900">{fr("stat_first_renewal")}</p>
              <p className="mt-1 text-2xl sm:text-3xl font-extrabold text-orange-900">{firstRenewal ? day(firstRenewal) : "—"}</p>
              {firstIn != null && <p className="mt-1 text-sm text-orange-900">{firstIn <= 0 ? fr("today") : fr("in_days", { count: firstIn })}</p>}
            </div>
          </section>

          {/* DO THIS FIRST */}
          <section className="rounded-2xl bg-[#0B1120] p-6 sm:p-8 text-white">
            <p className="text-sm font-bold uppercase tracking-widest text-teal-300">{fr("do_first")}</p>
            <p className="mt-2 text-xl sm:text-2xl font-bold leading-snug">
              {model.healthScored === 0
                ? fr("verdict_none")
                : model.switchCount > 0
                  ? (model.healthScored === 1 ? fr("verdict_switch_one") : fr("verdict_switch", { count: model.switchCount, total: model.healthScored }))
                  : model.healthScored === 1 ? fr("verdict_keep_one") : fr("verdict_keep", { total: model.healthScored })}
              {sameDay ? ` ${fr("same_day")}` : ""}
            </p>
            <ol className="mt-4 list-decimal space-y-2 pl-6 text-base sm:text-lg leading-relaxed text-slate-200">
              {model.switchGroups.map((g, i) => (
                <li key={i}>{g.renews ? fr("act_switch", { date: day(g.renews), names: names(g.holders) }) : fr("act_switch_nodate", { names: names(g.holders) })}</li>
              ))}
              {model.notOnFile.length > 0 && (
                <li>{fr("act_ask", { types: names(model.notOnFile.map((k) => (locale === "en" ? lowerFirst(fr(NF_KEY[k])) : fr(NF_KEY[k])))) })}</li>
              )}
              {model.switchGroups.length === 0 && model.notOnFile.length === 0 && <li>{fr("act_none")}</li>}
            </ol>
          </section>

          {/* SHARED PROBLEMS */}
          {model.shared.length > 0 && (
            <section className="rounded-2xl bg-white p-6 sm:p-8 border border-slate-100 shadow-sm">
              <h2 className="text-xl font-extrabold text-slate-900">{fr("shared_title")}</h2>
              <p className="mt-1 text-base text-slate-600">{fr("shared_sub")}</p>
              <div className="mt-4 grid gap-3 md:grid-cols-2">
                {model.shared.map((s) => <SharedCard key={s.key} s={s} fr={fr} names={names} />)}
              </div>
            </section>
          )}

          {/* EACH POLICY */}
          {model.cards.length > 0 && (
            <section className="space-y-4">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h2 className="text-xl font-extrabold text-slate-900">{fr("each")}</h2>
                {locale === "hi" && healthCards.length > 0 && <p className="text-sm text-slate-600">{fr("in_english")}</p>}
              </div>
              {model.cards.map((c) => (
                <PolicyCardView key={c.id} c={c} fr={fr} names={names} day={day} tl={tl} onOpen={() => setLocation(`/agent/policies/${c.id}`)} />
              ))}
            </section>
          )}

          {/* LIC */}
          {lic.length > 0 && (
            <section className="rounded-2xl bg-white p-6 sm:p-8 border border-slate-100 shadow-sm">
              <h2 className="text-xl font-extrabold text-slate-900">{fr("lic_title")}</h2>
              <ul className="mt-3 divide-y divide-slate-100">
                {lic.map((p) => {
                  const yearly = p.current ? licYearlyPremium(p.current) : null;
                  return (
                    <li key={p.policyNo} className="flex flex-wrap items-center justify-between gap-2 py-3">
                      <div>
                        <p className="text-base font-bold text-slate-900">{payerName(p.holderName)}</p>
                        <p className="text-sm text-slate-600">{planLabel(p.planNo)} · {p.policyNo}</p>
                      </div>
                      <div className="text-right text-sm text-slate-700">
                        {yearly != null && <p>{fr("lic_yearly", { amount: inr(yearly, locale) })}</p>}
                        {p.current?.dueDate && (
                          p.current.status !== "paid" && p.current.dueDate < licToday
                            ? <p className="font-semibold text-red-800">{fr("lic_overdue", { date: day(p.current.dueDate) })}</p>
                            : p.current.status === "paid"
                              ? <p>{fr("lic_paid", { date: day(p.current.dueDate) })}</p>
                              : <p>{fr("lic_due", { date: day(p.current.dueDate) })}</p>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </section>
          )}

          {/* COVER NEXT TO THE CALCULATOR */}
          <section className="rounded-2xl bg-white p-6 sm:p-8 border border-slate-100 shadow-sm">
            <h2 className="text-xl font-extrabold text-slate-900">{fr("calc_title")}</h2>
            {calc ? (
              <>
                <p className="mt-1 text-base text-slate-600">{fr("calc_sub", { date: day(calc.createdAt) })}</p>
                <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  {calc.floater != null && (
                    <div className="rounded-xl border border-teal-200 bg-teal-50 p-4">
                      <p className="text-sm font-semibold text-teal-900">{fr("calc_floater")}</p>
                      <p className="mt-1 text-2xl font-extrabold text-teal-900">{formatAmount(calc.floater)}</p>
                    </div>
                  )}
                  {calc.separate.map((s, i) => (
                    <div key={i} className="rounded-xl border border-teal-200 bg-teal-50 p-4">
                      <p className="text-sm font-semibold text-teal-900">{fr("calc_separate", { age: s.age })}</p>
                      <p className="mt-1 text-2xl font-extrabold text-teal-900">{formatAmount(s.total)}</p>
                    </div>
                  ))}
                  {healthCards.map((c) => (
                    <div key={c.id} className="rounded-xl bg-slate-50 p-4">
                      <p className="text-sm font-semibold text-slate-700">{fr("has", { name: c.members.length > 1 ? names(c.members.map((m) => m.name)) : c.holder })}</p>
                      <p className="mt-1 text-2xl font-extrabold text-slate-900">{formatAmount(c.cover)}</p>
                    </div>
                  ))}
                </div>
              </>
            ) : (
              <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
                <p className="text-base text-slate-600">{fr("calc_none")}</p>
                <Button className="min-h-11 bg-[#0F766E] hover:bg-[#0B5F59] print:hidden" onClick={() => setLocation(`/agent/calculator?customer=${customer.id}`)}>
                  <Calculator className="mr-2 h-4 w-4" /> {t("customer_detail.calc_need")}
                </Button>
              </div>
            )}
          </section>

          {/* NOT ON FILE */}
          <section className="rounded-2xl bg-white p-6 sm:p-8 border border-slate-100 shadow-sm">
            <h2 className="text-xl font-extrabold text-slate-900">{fr("not_on_file")}</h2>
            {model.notOnFile.length > 0 ? (
              <>
                <p className="mt-1 text-base text-slate-600">{fr("not_on_file_sub")}</p>
                <div className="mt-3 flex flex-wrap gap-2">
                  {model.notOnFile.map((k) => (
                    <span key={k} className="rounded-xl border border-dashed border-slate-400 px-4 py-2 text-base font-semibold text-slate-800">{fr(NF_KEY[k])}</span>
                  ))}
                </div>
              </>
            ) : (
              <p className="mt-1 text-base text-slate-600">{fr("all_on_file")}</p>
            )}
          </section>
        </>
      )}

      <p className="text-center text-sm text-slate-600">~researched by IndSure</p>
    </div>
  );
}

function Stat({ label, value, sub }: { label: string; value: string; sub: string | null }) {
  return (
    <div className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm min-w-0">
      <p className="text-sm font-bold uppercase tracking-wide text-slate-600">{label}</p>
      <p className="mt-1 text-2xl sm:text-3xl font-extrabold text-slate-900">{value}</p>
      {sub && <p className="mt-1 text-sm text-slate-600 break-words">{sub}</p>}
    </div>
  );
}

type Fr = (k: string, v?: Record<string, unknown>) => string;

function SharedCard({ s, fr, names }: { s: SharedProblem; fr: Fr; names: (x: string[]) => string }) {
  const tone = s.key === "room_rent" ? "border-red-200 bg-red-50 text-red-900" : "border-orange-200 bg-orange-50 text-orange-900";
  return (
    <div className={`rounded-xl border p-4 ${tone}`}>
      <p className="text-lg font-bold">{fr(`p_${s.key}`)}</p>
      <p className="mt-1 text-base">{fr("shared_count", { count: s.count, of: s.of, names: names(s.holders) })}</p>
      <p className="mt-1 text-sm">{fr(`p_${s.key}_d`)}</p>
    </div>
  );
}

function scoreTone(score: number) {
  return score >= 70 ? "bg-emerald-50 text-emerald-800 border-emerald-200" : score >= 50 ? "bg-amber-50 text-amber-900 border-amber-200" : "bg-red-50 text-red-800 border-red-200";
}

function PolicyCardView({ c, fr, names, day, tl, onOpen }: {
  c: PolicyCard; fr: Fr; names: (x: string[]) => string; day: (iso: string) => string; tl: (t: string) => string; onOpen: () => void;
}) {
  const portTone = c.port?.rec === "yes" ? "text-red-700" : c.port?.rec === "consider" ? "text-amber-800" : "text-emerald-700";
  return (
    <article className="rounded-2xl border border-slate-100 bg-white p-5 sm:p-6 shadow-sm break-inside-avoid">
      <div className="flex flex-wrap gap-6">
        <div className="min-w-0 flex-[1_1_260px] space-y-2">
          <p className="text-lg font-extrabold text-slate-900 break-words">{c.holder}</p>
          {c.members.length > 1 && <p className="text-sm text-slate-700">{fr("covers", { names: names(c.members.map((m) => m.name)) })}</p>}
          <p className="text-sm text-slate-600">{[tl(c.type), c.insurer, c.plan].filter(Boolean).join(" · ")}</p>
          <div className="flex flex-wrap items-center gap-2">
            {c.score != null && c.type === "health" && (
              <span className={`inline-flex h-9 min-w-12 items-center justify-center rounded-lg border px-2 text-base font-extrabold ${scoreTone(c.score)}`} title={fr("score")}>{c.score}</span>
            )}
            {c.advice === "switch" && <span className="rounded-full border border-red-200 bg-red-50 px-3 py-1 text-sm font-bold text-red-800">{fr("switch")}</span>}
            {c.advice === "keep" && <span className="rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-sm font-bold text-emerald-800">{fr("keep")}</span>}
            {c.motorVerdict && <span className="rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-sm font-semibold text-slate-800">{c.motorVerdict}</span>}
            {c.port && <span className="text-sm text-slate-700">{fr("port")}: <b className={portTone}>{fr(`port_${c.port.rec}`)}</b></span>}
          </div>
          <p className="text-base text-slate-800">
            {fr("cover")} <b>{formatAmount(c.cover)}</b>
            {c.renews && <> · {fr("renews")} <b>{day(c.renews)}</b></>}
          </p>
          {c.summary && <p className="text-base italic text-slate-700">"{c.summary}"</p>}
        </div>
        {(c.pains.length > 0 || c.actions.length > 0 || c.port?.reason || c.noFindings) && (
          <div className="min-w-0 flex-[2_1_420px] grid gap-5 sm:grid-cols-2">
            {c.noFindings ? (
              <p className="text-base text-slate-600 sm:col-span-2">{fr("no_findings")}</p>
            ) : (
              <>
                {c.pains.length > 0 && (
                  <div>
                    <p className="mb-2 text-sm font-bold uppercase tracking-wide text-red-800">{fr("wrong")}</p>
                    <ul className="list-disc space-y-1.5 pl-5 text-base leading-relaxed text-slate-800">
                      {c.pains.map((p, i) => <li key={i}>{p}</li>)}
                    </ul>
                  </div>
                )}
                {(c.actions.length > 0 || c.port?.reason) && (
                  <div>
                    <p className="mb-2 text-sm font-bold uppercase tracking-wide text-orange-900">{fr("todo")}</p>
                    <ul className="list-disc space-y-1.5 pl-5 text-base leading-relaxed text-slate-800">
                      {c.actions.map((a, i) => <li key={i}>{a}</li>)}
                    </ul>
                    {c.port?.reason && <p className="mt-2 text-sm leading-relaxed text-slate-600">{c.port.reason}</p>}
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </div>
      <button type="button" onClick={onOpen} className="mt-3 inline-flex min-h-11 items-center gap-1 text-sm font-semibold text-[#0F766E] hover:underline print:hidden">
        {fr("open_report")} <ExternalLink className="h-3.5 w-3.5" />
      </button>
    </article>
  );
}
