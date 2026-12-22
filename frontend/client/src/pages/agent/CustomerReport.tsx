/**
 * Family report: every policy a family holds with the advisor, on one page, plus a PDF.
 * Plan: docs/plans/2026-12-02-family-report.md. Look: design C "Action plan" (founder, 2026-12-03,
 * canvas https://claude.ai/artifact/HaP5kACCX3Lw4zmHNr9rLN): a date, a short to-do list, then why.
 *
 * The model and the to-do list are built in shared/familyReport.ts and the page and the PDF both
 * render them, so the two never disagree. The web page numbers its steps; only the printed PDF has
 * tick boxes, because a box ticked here would not be saved anywhere.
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
import LicMoneyComingIn from "@/components/agent/LicMoneyComingIn";
import { inr, licRefFigures, payerName, planLabel } from "@/lib/lic";
import { licPaysWords } from "@/lib/licPays";
import { buildPdfBrand, fileStem, myAdvisorIdentity } from "@/lib/pdfBrand";
import { loadFamilyReport, type FamilyReportData } from "@/lib/familyReportData";
import { buildTodo, joinNames, renewingOn, type PolicyCard, type SharedProblem, type TodoItem } from "@shared/familyReport";

const lowerFirst = (x: string) => x.charAt(0).toLowerCase() + x.slice(1);
const NF_KEY: Record<string, string> = { health: "nf_health", term: "nf_term", life: "nf_life", motor: "nf_motor" };

type Fr = (k: string, v?: Record<string, unknown>) => string;

export default function CustomerReport() {
  const { id } = useParams<{ id: string }>();
  const [, setLocation] = useLocation();
  const { agent } = useAgent();
  const { t, locale } = useLanguage();
  const dl = { locale: dateLocale(locale) };
  const fr: Fr = (k, v) => t(`family_report.${k}`, v as any);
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
  const daysLeft = firstRenewal ? differenceInCalendarDays(new Date(`${firstRenewal}T00:00:00`), new Date()) : null;
  const renewing = renewingOn(model, firstRenewal);
  const todo = buildTodo(model);
  const healthCards = model.cards.filter((c) => c.type === "health");
  const typeNames = (ks: string[]) => names(ks.map((k) => (locale === "en" ? lowerFirst(fr(NF_KEY[k])) : fr(NF_KEY[k]))));
  // Problems already given as a to-do reason are not repeated under "Also".
  const usedReasons = new Set(todo.flatMap((x) => (x.kind === "switch" && x.reason ? [x.reason] : [])));
  const otherShared = model.shared.filter((s) => !usedReasons.has(s.key));
  const empty = model.cards.length === 0 && lic.length === 0;

  return (
    <div className="pb-12 animate-in fade-in duration-500">
      <div className="mx-auto max-w-[880px] space-y-9 rounded-3xl bg-white px-5 py-6 sm:px-10 sm:py-10 shadow-sm border border-slate-100">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <BackLink to={backTo} label={fr("back", { name: customer.name })} />
          <Button
            variant="outline"
            className="min-h-12 rounded-xl border-slate-900 bg-white px-5 text-base font-bold text-slate-900 hover:bg-slate-50"
            onClick={downloadPdf}
            disabled={downloading || empty}
          >
            {downloading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Download className="mr-2 h-4 w-4" />}
            {downloading ? fr("downloading") : fr("download")}
          </Button>
        </div>

        {/* TITLE */}
        <header className="space-y-3">
          <p className="text-base text-slate-600">
            {advisorName ? <>{fr("prepared_by")} <b className="text-slate-900">{advisorName}</b> · </> : null}
            {format(new Date(), "d MMM yyyy", dl)}
          </p>
          <h1 className="font-['Playfair_Display'] text-4xl sm:text-5xl font-bold leading-tight text-slate-900 break-words">
            {fr("plan_title", { name: customer.name })}
          </h1>
          <p className="text-lg sm:text-xl leading-relaxed text-slate-700">
            {[
              fr("plan_sub_counts", { people: people.length || familyCustomers.length, policies: stats.policyCount }),
              stats.totalPremium != null ? fr("plan_sub_premium", { amount: formatAmount(Math.round(stats.totalPremium)) }) : null,
            ].filter(Boolean).join(" · ")}
          </p>
          {familyCustomers.length > 1 && (
            <p className="text-base text-slate-600">{fr("family_of", { count: familyCustomers.length })}: {names(familyCustomers.map((c) => c.name))}</p>
          )}
        </header>

        {empty ? (
          <p className="rounded-2xl bg-slate-50 p-8 text-center text-lg text-slate-700">{fr("empty")}</p>
        ) : (
          <>
            {/* DATE BANNER */}
            {firstRenewal && (
              <section className="flex items-center gap-5 rounded-2xl bg-orange-50 p-5 sm:p-6">
                <div className="flex h-24 w-20 shrink-0 flex-col items-center justify-center rounded-2xl border-2 border-orange-600 bg-white">
                  <span className="text-sm font-extrabold uppercase text-orange-800">{format(new Date(`${firstRenewal}T00:00:00`), "MMM", dl)}</span>
                  <span className="text-4xl font-extrabold leading-none text-orange-800">{format(new Date(`${firstRenewal}T00:00:00`), "d")}</span>
                </div>
                <div className="min-w-0">
                  <p className="text-xl sm:text-2xl font-extrabold text-orange-950">
                    {daysLeft != null && daysLeft <= 0 ? fr("banner_today") : fr("banner_days", { count: daysLeft ?? 0 })}
                  </p>
                  <p className="mt-1 text-base sm:text-lg text-orange-950">
                    {renewing.length
                      ? fr(renewing.length === 1 ? "banner_who_one" : "banner_who_many", { names: names(renewing), date: day(firstRenewal) })
                      : fr("banner_next", { date: day(firstRenewal) })}
                  </p>
                </div>
              </section>
            )}

            {/* TO DO */}
            <section>
              <h2 className="mb-2 text-2xl font-extrabold text-slate-900">{fr("todo")}</h2>
              <ol className="divide-y divide-slate-200 border-t border-slate-200">
                {todo.map((x, i) => (
                  <TodoRow key={i} n={i + 1} x={x} fr={fr} names={names} day={day} typeNames={typeNames} />
                ))}
              </ol>
              {otherShared.length > 0 && (
                <div className="mt-5 rounded-2xl bg-slate-50 p-5">
                  <p className="text-sm font-bold uppercase tracking-wide text-slate-600">{fr("more_problems")}</p>
                  <ul className="mt-2 space-y-2">
                    {otherShared.map((s) => <SharedLine key={s.key} s={s} fr={fr} names={names} />)}
                  </ul>
                </div>
              )}
            </section>

            {/* WHY */}
            {model.cards.length > 0 && (
              <section className="space-y-4">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h2 className="text-2xl font-extrabold text-slate-900">{fr("why")}</h2>
                  {locale === "hi" && healthCards.length > 0 && <p className="text-sm text-slate-600">{fr("in_english")}</p>}
                </div>
                <div className="grid gap-4 md:grid-cols-2">
                  {model.cards.map((c) => (
                    <WhyCard key={c.id} c={c} fr={fr} names={names} day={day} tl={tl} onOpen={() => setLocation(`/agent/policies/${c.id}`)} />
                  ))}
                </div>
              </section>
            )}

            {/* LIC */}
            {lic.length > 0 && (
              <section>
                <h2 className="mb-2 text-2xl font-extrabold text-slate-900">{fr("lic_title")}</h2>
                <ul className="divide-y divide-slate-200 border-t border-slate-200">
                  {lic.map((p) => {
                    const { view, yearly, cover: sum } = licRefFigures(p, licToday);
                    const state = view && !p.current ? licPaysWords(t, locale).stateNote(view) : null;
                    const overdue = !!p.current && p.current.status !== "paid" && p.current.dueDate < licToday;
                    return (
                      <li key={p.policyNo} className="flex flex-wrap items-center justify-between gap-2 py-4">
                        <div>
                          <p className="text-lg font-bold text-slate-900">{payerName(p.holderName)}</p>
                          <p className="text-base text-slate-600">{planLabel(p.planNo)} · {p.policyNo}</p>
                        </div>
                        <div className="text-right text-base text-slate-700">
                          {sum != null && <p>{fr("lic_sum", { amount: inr(sum, locale) })}</p>}
                          {yearly != null && <p>{fr("lic_yearly", { amount: inr(yearly, locale) })}</p>}
                          {view?.state === "paid_up" ? <p>{t("lic_pays.ask_lic_short")}</p> : state && <p>{state}</p>}
                          {p.current?.dueDate && (
                            overdue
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

            {/* PENSIONS AND INCOME FROM LIC */}
            <LicMoneyComingIn lic={lic} today={licToday} note="coming_note" titleClass="text-2xl font-extrabold text-slate-900" />

            {/* CALCULATOR */}
            <section className="rounded-2xl bg-slate-50 p-5 sm:p-6">
              {calc ? (
                <>
                  <p className="text-base sm:text-lg leading-relaxed text-slate-800">{fr("calc_sub", { date: day(calc.createdAt) })}</p>
                  <div className="mt-4 flex flex-wrap gap-x-8 gap-y-3">
                    {calc.floater != null && <Fig label={fr("calc_floater")} value={formatAmount(calc.floater)} teal />}
                    {calc.separate.map((s, i) => <Fig key={i} label={fr("calc_separate", { age: s.age })} value={formatAmount(s.total)} teal />)}
                    {healthCards.map((c) => (
                      <Fig key={c.id} label={fr("has", { name: c.members.length > 1 ? names(c.members.map((m) => m.name)) : c.holder })} value={formatAmount(c.cover)} />
                    ))}
                  </div>
                </>
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <p className="text-base sm:text-lg text-slate-700">{fr("calc_none")}</p>
                  <Button className="min-h-12 rounded-xl bg-[#0F766E] px-5 text-base hover:bg-[#0B5F59]" onClick={() => setLocation(`/agent/calculator?customer=${customer.id}`)}>
                    <Calculator className="mr-2 h-4 w-4" /> {t("customer_detail.calc_need")}
                  </Button>
                </div>
              )}
            </section>
          </>
        )}

        <p className="text-center text-sm text-slate-600">~researched by IndSure</p>
      </div>
    </div>
  );
}

function TodoRow({ n, x, fr, names, day, typeNames }: {
  n: number; x: TodoItem; fr: Fr; names: (x: string[]) => string; day: (iso: string) => string; typeNames: (ks: string[]) => string;
}) {
  let title = "";
  let why = "";
  if (x.kind === "switch") {
    title = x.renews ? fr("todo_switch", { date: day(x.renews), names: names(x.holders) }) : fr("todo_switch_nodate", { names: names(x.holders) });
    why = x.reason ? `${fr(`p_${x.reason}`)}. ${fr(`p_${x.reason}_d`)}` : fr("todo_switch_generic");
  } else if (x.kind === "ask") {
    title = fr("todo_ask", { types: typeNames(x.types) });
    why = fr("todo_ask_why");
  } else {
    title = fr("todo_none");
    why = fr("todo_none_why");
  }
  return (
    <li className="flex items-start gap-4 py-5">
      <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#0F766E] text-base font-extrabold text-white">{n}</span>
      <div className="min-w-0">
        <p className="text-lg sm:text-xl font-bold leading-snug text-slate-900">{title}</p>
        <p className="mt-1 text-base sm:text-lg leading-relaxed text-slate-600">{why}</p>
      </div>
    </li>
  );
}

function SharedLine({ s, fr, names }: { s: SharedProblem; fr: Fr; names: (x: string[]) => string }) {
  return (
    <li className="text-base leading-relaxed text-slate-800">
      <b>{fr(`p_${s.key}`)}</b>: {fr("shared_count", { count: s.count, of: s.of, names: names(s.holders) })}. {fr(`p_${s.key}_d`)}
    </li>
  );
}

function Fig({ label, value, teal = false }: { label: string; value: string; teal?: boolean }) {
  return (
    <div className="min-w-0">
      <p className="text-sm font-semibold text-slate-600 break-words">{label}</p>
      <p className={`text-2xl font-extrabold ${teal ? "text-teal-800" : "text-slate-900"}`}>{value}</p>
    </div>
  );
}

function scoreTone(score: number) {
  return score >= 70 ? "text-emerald-700" : score >= 50 ? "text-amber-800" : "text-red-700";
}

function WhyCard({ c, fr, names, day, tl, onOpen }: {
  c: PolicyCard; fr: Fr; names: (x: string[]) => string; day: (iso: string) => string; tl: (t: string) => string; onOpen: () => void;
}) {
  const portTone = c.port?.rec === "yes" ? "text-red-700" : c.port?.rec === "consider" ? "text-amber-800" : "text-emerald-700";
  return (
    <article className="flex flex-col rounded-2xl border border-slate-200 p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-lg font-extrabold text-slate-900 break-words">{c.holder}</p>
          {c.members.length > 1 && <p className="text-sm text-slate-700">{fr("covers", { names: names(c.members.map((m) => m.name)) })}</p>}
        </div>
      </div>
      <p className="mt-1 text-sm text-slate-600">
        {[tl(c.type), c.insurer].filter(Boolean).join(" · ")}
      </p>
      <p className="mt-2 text-base text-slate-800">
        {fr("cover")} <b>{formatAmount(c.cover)}</b>
        {c.score != null && c.type === "health" && <> · <b className={scoreTone(c.score)}>{fr("score_of", { score: c.score })}</b></>}
        {c.renews && <> · {fr("renews")} {day(c.renews)}</>}
      </p>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        {c.advice === "switch" && <span className="rounded-full bg-red-50 px-3 py-1 text-sm font-bold text-red-800">{fr("switch")}</span>}
        {c.advice === "keep" && <span className="rounded-full bg-emerald-50 px-3 py-1 text-sm font-bold text-emerald-800">{fr("keep")}</span>}
        {c.motorVerdict && <span className="rounded-full bg-slate-100 px-3 py-1 text-sm font-semibold text-slate-800">{c.motorVerdict}</span>}
        {c.port && <span className="text-sm text-slate-700">{fr("port")}: <b className={portTone}>{fr(`port_${c.port.rec}`)}</b></span>}
      </div>
      {c.noFindings ? (
        <p className="mt-3 text-base text-slate-600">{fr("no_findings")}</p>
      ) : (
        <>
          {c.summary && <p className="mt-3 text-base leading-relaxed text-slate-800">{c.summary}</p>}
          {c.pains.length > 0 && (
            <ul className="mt-2 list-disc space-y-1 pl-5 text-base leading-relaxed text-slate-700">
              {c.pains.map((p, i) => <li key={i}>{p}</li>)}
            </ul>
          )}
          {c.actions.length > 0 && (
            <div className="mt-3">
              <p className="text-sm font-bold uppercase tracking-wide text-orange-900">{fr("todo")}</p>
              <ul className="mt-1 list-disc space-y-1 pl-5 text-base leading-relaxed text-slate-800">
                {c.actions.map((a, i) => <li key={i}>{a}</li>)}
              </ul>
            </div>
          )}
        </>
      )}
      <button type="button" onClick={onOpen} className="mt-auto inline-flex min-h-11 items-center gap-1 pt-3 text-sm font-semibold text-[#0F766E] hover:underline">
        {fr("open_report")} <ExternalLink className="h-3.5 w-3.5" />
      </button>
    </article>
  );
}
