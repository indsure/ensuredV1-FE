import { useEffect, useMemo, useState } from "react";
import { useLocation } from "wouter";
import {
  Calculator, Check, Copy, Download, ExternalLink, RefreshCw, SlidersHorizontal,
  User as UserIcon,
} from "lucide-react";

import CoverCalculator, { type CoverCalculatorCompletion } from "@/components/calculator/CoverCalculator";
import { SeparatePolicyCard } from "@/components/calculator/SeparatePolicyCard";
import { BAND, CoverLedgerList, CoverTower, PRIORITY_TAG, PriceCards, canDrawTower } from "@/components/calculator/CoverLook";
import { PlanMatch } from "@/components/agent/PlanMatch";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { useAgent } from "@/context/AgentContext";
import { toast } from "@/hooks/use-toast";
import { fetchCustomer, fetchCustomers, type Customer } from "@/lib/customers";
import { resolvePartnerCompanies } from "@/lib/data/insurer-aliases";
import { getAllStates, getCitiesForState } from "@/lib/data/indian-cities-data";
import type { UserInputs } from "@/lib/health-engine-logic";
import { pdf } from "@react-pdf/renderer";
import { CalculatorPDFDocument } from "@/components/CalculatorPDFDocument";
import { registerPdfFonts } from "@/components/PolicyPDFDocument";
import { buildPdfBrand, fileStem, myAdvisorIdentity } from "@/lib/pdfBrand";
import { supabase } from "@/lib/supabase";
import { clearAgentCalcDraft, readAgentCalcDraft, saveAgentCalcDraft, type AgentCalcDraft } from "@/lib/agentCalcDraft";
import { useLanguage } from "@/i18n/LanguageContext";
import { tOr } from "@/i18n";

/** Find the state for a known city name (case-insensitive), if any. */
function findStateForCity(city: string): { state: string; city: string } | null {
  const needle = city.trim().toLowerCase();
  if (!needle) return null;
  for (const state of getAllStates()) {
    const match = getCitiesForState(state).find((c) => c.toLowerCase() === needle);
    if (match) return { state, city: match };
  }
  return null;
}

function ageFromDob(dob: string | null): number | undefined {
  if (!dob) return undefined;
  const d = new Date(dob);
  if (isNaN(d.getTime())) return undefined;
  const age = Math.floor((Date.now() - d.getTime()) / (365.25 * 24 * 3600 * 1000));
  return age >= 18 && age <= 100 ? age : undefined;
}


import { formatINRFull as formatINR, formatLakhs } from "@/lib/format";

export default function AgentCalculator() {
  const { agent } = useAgent();
  const { t, locale } = useLanguage();
  const [, setLocation] = useLocation();

  const customerIdParam = useMemo(
    () => new URLSearchParams(window.location.search).get("customer"),
    []
  );

  const [authToken, setAuthToken] = useState<string | null>(null);
  const [partnerCompanies, setPartnerCompanies] = useState<string[]>([]);
  const [customer, setCustomer] = useState<Customer | null>(null);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [loadingCustomer, setLoadingCustomer] = useState(!!customerIdParam);
  const [done, setDone] = useState<CoverCalculatorCompletion | null>(null);
  const [attachedTo, setAttachedTo] = useState<Customer | null>(null);
  const [assigning, setAssigning] = useState(false);
  const [copied, setCopied] = useState(false);
  const [runKey, setRunKey] = useState(0);
  // When re-opening a completed run to tweak answers, the wizard restarts at
  // its review step seeded with the prior inputs (lossless via city/state).
  const [seed, setSeed] = useState<{ inputs: Partial<UserInputs>; state?: string; city?: string } | null>(null);
  // A run the advisor left mid-way (by opening another portal page) comes back
  // here. Checked once, when the advisor is known, so the wizard mounts with it.
  const [restored, setRestored] = useState<AgentCalcDraft | null>(null);
  const [restoreChecked, setRestoreChecked] = useState(false);

  useEffect(() => {
    if (!agent?.agentId || restoreChecked) return;
    setRestored(readAgentCalcDraft(agent.agentId, customerIdParam ?? null));
    setRestoreChecked(true);
  }, [agent?.agentId, customerIdParam, restoreChecked]);

  function rememberProgress(p: { stepId: string; inputs: Partial<UserInputs>; state: string; city: string }) {
    if (!agent?.agentId) return;
    saveAgentCalcDraft({
      agentId: agent.agentId,
      customerId: customerIdParam ?? null,
      stepId: p.stepId,
      inputs: p.inputs,
      state: p.state || undefined,
      city: p.city || undefined,
    });
  }

  function finishRun(result: CoverCalculatorCompletion) {
    clearAgentCalcDraft();
    setRestored(null);
    setDone(result);
  }

  function startOver() {
    clearAgentCalcDraft();
    setRestored(null);
    setSeed(null);
    setRunKey((k) => k + 1);
  }

  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => {
      setAuthToken(session?.access_token ?? null);
    });
  }, []);

  useEffect(() => {
    if (!agent?.agentId) return;
    // The agent's partnered insurers drive the rider bias (canonical names only).
    supabase
      .from("agents")
      .select("partnered_companies")
      .eq("id", agent.agentId)
      .maybeSingle()
      .then(({ data }) => setPartnerCompanies(resolvePartnerCompanies(data?.partnered_companies)));
    fetchCustomers(agent.agentId).then(setCustomers).catch(() => setCustomers([]));
    if (customerIdParam) {
      fetchCustomer(agent.agentId, customerIdParam)
        .then((c) => {
          setCustomer(c);
          setAttachedTo(c);
        })
        .catch(() => setCustomer(null))
        .finally(() => setLoadingCustomer(false));
    }
  }, [agent?.agentId, customerIdParam]);

  const prefill = useMemo(() => {
    if (!customer) return {};
    const initialInputs: Partial<UserInputs> = {};
    const age = ageFromDob(customer.dob);
    if (age) initialInputs.exactAge = age;
    const loc = customer.city ? findStateForCity(customer.city) : null;
    return {
      initialInputs,
      initialState: loc?.state,
      initialCity: loc?.city,
    };
  }, [customer]);

  const shareUrl = done?.uuid ? `${window.location.origin}/calculator/report/${done.uuid}` : null;

  async function copyShareLink() {
    if (!shareUrl) return;
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
      toast({ variant: "success", title: t("agent_calc.link_copied"), description: t("agent_calc.link_copied_desc") });
    } catch {
      toast({ variant: "destructive", title: t("agent_calc.copy_failed"), description: t("agent_calc.clipboard_blocked") });
    }
  }

  function whatsAppShare() {
    if (!done) return;
    const name = attachedTo?.name?.split(" ")[0];
    const plans = done.result.plans;
    const saving = plans?.efficientSavingPct ?? 0;
    const structure = plans?.hasSplit
      ? `You can take it as one ${done.result.totalProtection} policy, or as ` +
        `${done.result.baseCover} base plus ${done.result.superTopUp} super top-up` +
        (saving > 0 ? `, which is about ${saving}% less premium for the same cover.` : ".")
      : `A single ${done.result.totalProtection} policy covers it.`;
    const msg =
      `Hi${name ? " " + name : ""}, I ran a health-cover needs analysis for you on IndSure. ` +
      `Recommended protection: ${done.result.totalProtection}. ${structure}` +
      (shareUrl ? ` Full report: ${shareUrl}` : "");
    window.open(`https://wa.me/?text=${encodeURIComponent(msg)}`, "_blank", "noopener,noreferrer");
  }

  async function attachToCustomer(customerId: string) {
    if (!done?.uuid) return;
    setAssigning(true);
    try {
      const { error } = await supabase
        .from("calculator_reports")
        .update({ customer_id: customerId })
        .eq("id", done.uuid);
      if (error) throw new Error(error.message);
      const c = customers.find((x) => x.id === customerId) ?? null;
      setAttachedTo(c);
      toast({ variant: "success", title: t("agent_calc.saved_to_customer"), description: c ? t("agent_calc.linked_to", { name: c.name }) : undefined });
    } catch (e: unknown) {
      toast({ variant: "destructive", title: t("agent_calc.save_failed"), description: e instanceof Error ? e.message : undefined });
    } finally {
      setAssigning(false);
    }
  }

  function resetRun() {
    clearAgentCalcDraft();
    setRestored(null);
    setDone(null);
    setCopied(false);
    setSeed(null);
    if (!customerIdParam) setAttachedTo(null);
    setRunKey((k) => k + 1);
  }

  function adjustInputs() {
    if (!done) return;
    clearAgentCalcDraft();
    setRestored(null);
    setSeed({ inputs: done.inputs, state: done.inputs.state, city: done.inputs.city });
    setDone(null);
    setCopied(false);
    setRunKey((k) => k + 1);
  }

  const r = done?.result;
  const [downloading, setDownloading] = useState(false);

  async function downloadPdf() {
    if (downloading || !done?.result || !done?.inputs) return;
    setDownloading(true);
    try {
      // ~1.9MB of self-hosted faces, fetched only when an agent actually asks.
      registerPdfFonts();
      // The advisor's own letterhead; any failure prints the IndSure document instead.
      const brand = await buildPdfBrand(await myAdvisorIdentity(agent)).catch(() => null);
      const blob = await pdf(
        <CalculatorPDFDocument result={done.result} inputs={done.inputs} brand={brand} />,
      ).toBlob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      const whoName = attachedTo?.name ?? customer?.name ?? done.inputs.city ?? "client";
      a.href = url;
      a.download = brand
        ? `${fileStem(whoName, "client")}_cover_calculation.pdf`
        : `indsure_cover_calculation_${whoName.replace(/\s+/g, "_").toLowerCase()}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      console.error("Cover calculation download failed:", err);
      toast({
        variant: "destructive",
        title: t("agent_calc.pdf_failed"),
        description: t("agent_calc.pdf_failed_desc"),
      });
    } finally {
      setDownloading(false);
    }
  }

  // The band's heading and line, from the answers: whose family (when the run is attached to a
  // customer), the city, the family type and the adults' ages. Nothing the advisor did not enter.
  const who = attachedTo?.name ?? customer?.name ?? null;
  const city = done?.inputs?.city ?? null;
  const bandTitle = [
    t("agent_calc.band_title"),
    who ? t("agent_calc.band_for", { name: who }) : null,
    city ? t("agent_calc.band_in", { city }) : null,
  ].filter(Boolean).join(", ");
  const inp = done?.inputs;
  const familyLabel = inp?.familyStructure
    ? tOr(t, `calc.opt_${inp.familyStructure.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "")}`, inp.familyStructure)
    : "";
  const ages = [
    inp?.exactAge,
    inp?.familyStructure?.startsWith("Couple") ? inp?.spouseAge : undefined,
    inp?.familyStructure === "Parents included" ? inp?.fatherAge : undefined,
    inp?.familyStructure === "Parents included" ? inp?.motherAge : undefined,
  ].filter((a): a is number => typeof a === "number" && a > 0);
  const agesText = ages.length > 1 ? `${ages.slice(0, -1).join(", ")} ${t("agent_calc.and")} ${ages[ages.length - 1]}` : ages.join("");
  const familyLine = familyLabel
    ? agesText ? t("agent_calc.band_family_ages", { family: familyLabel, ages: agesText }) : t("agent_calc.band_family", { family: familyLabel })
    : "";
  const ledger = r?.coverageBreakdown?.ledger;
  const total = r?.coverageBreakdown?.finalOptimal ?? 0;
  const tower = canDrawTower(ledger, total);
  const bandBtn = "min-h-[48px] inline-flex items-center gap-2 rounded-xl border-[1.5px] border-white/70 px-4 text-[15px] font-semibold text-white hover:bg-white/10 disabled:opacity-60";

  return (
    <div className="space-y-6 animate-in fade-in duration-500 pb-8">
      {!done && (
        <div>
          <h1 className="text-3xl font-bold text-slate-900 font-['Playfair_Display']">{t("agent_calc.title")}</h1>
          <p className="text-[15px] text-slate-600 mt-1">
            {t("agent_calc.subtitle")}
          </p>
        </div>
      )}

      {customer && !done && (
        <div className="inline-flex items-center gap-2 rounded-full bg-[#0D9488]/10 border border-[#0D9488]/20 px-4 py-1.5 text-sm font-semibold text-[#0D9488]">
          <UserIcon className="h-3.5 w-3.5" />
          {t("agent_calc.calculating_for", { name: customer.name })}
          {customer.city ? <span className="text-[#0D9488]/60 font-medium">· {customer.city}</span> : null}
        </div>
      )}

      {!done && !loadingCustomer && restoreChecked && (
        <Card className="border-slate-100 shadow-sm">
          <CardContent className="p-6 md:p-10">
            {restored && !seed && (
              <div className="mb-6 flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-[#0D9488]/20 bg-[#0D9488]/5 px-4 py-3">
                <p className="text-base text-slate-800">{t("agent_calc.kept_answers")}</p>
                <Button variant="outline" className="min-h-[44px] text-base" onClick={startOver}>
                  {t("agent_calc.start_over")}
                </Button>
              </div>
            )}
            <CoverCalculator
              key={runKey}
              embedded
              authToken={authToken}
              customerId={customer?.id ?? null}
              partnerCompanies={partnerCompanies}
              initialInputs={seed?.inputs ?? restored?.inputs ?? prefill.initialInputs}
              initialState={seed?.state ?? restored?.state ?? prefill.initialState}
              initialCity={seed?.city ?? restored?.city ?? prefill.initialCity}
              initialStepId={seed ? "review" : restored?.stepId}
              onComplete={finishRun}
              onProgress={rememberProgress}
            />
          </CardContent>
        </Card>
      )}

      {loadingCustomer && (
        <Card className="border-slate-100 shadow-sm">
          <CardContent className="p-10 text-center text-slate-400">{t("agent_calc.loading_customer")}</CardContent>
        </Card>
      )}

      {done && r && (
        <div className="space-y-8">
          {/* ── The band: the total, how it was built, and what to do next ── */}
          <section className="rounded-[28px] px-5 sm:px-8 pt-7 sm:pt-9 pb-28 sm:pb-32 text-white" style={{ backgroundColor: BAND }}>
            <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)] items-start">
              <div className="min-w-0 space-y-4">
                <h1 className="text-[17px] font-semibold leading-snug text-[#99F6E4]">{bandTitle}</h1>
                <p className="font-serif text-[60px] sm:text-[84px] font-bold leading-none text-white break-words">{r.totalProtection}</p>
                <p className="max-w-xl text-[18px] sm:text-[20px] leading-relaxed text-[#E6FFFA]">
                  {t("cover_look.line")}{familyLine ? ` ${familyLine}` : ""}{tower ? ` ${t("cover_look.blocks")}` : ""}
                </p>
                {r.coverCap?.applied && (
                  <p className="max-w-xl text-[15px] leading-relaxed text-[#CCFBF1]">
                    {t(r.coverCap.global ? "agent_calc.capped_abroad" : "agent_calc.capped_india", { limit: formatLakhs(r.coverCap.limit), uncapped: formatINR(r.coverCap.uncapped) })}
                  </p>
                )}
                {locale === "hi" && <p className="text-[15px] text-[#CCFBF1]">{t("agent_calc.engine_english")}</p>}
                <div className="flex flex-wrap gap-3 pt-1">
                  <button type="button" className={bandBtn} onClick={adjustInputs}>
                    <SlidersHorizontal className="h-4 w-4" aria-hidden="true" /> {t("agent_calc.adjust")}
                  </button>
                  <button type="button" className={bandBtn} onClick={resetRun}>
                    <RefreshCw className="h-4 w-4" aria-hidden="true" /> {t("agent_calc.new_calc")}
                  </button>
                </div>
              </div>
              <div className="min-w-0">
                {tower ? <CoverTower ledger={ledger!} total={total} /> : ledger?.length ? <CoverLedgerList ledger={ledger} total={total} /> : null}
              </div>
            </div>
          </section>

          {/* ── Two ways to buy it (or one), on the band's edge ── */}
          <div className="relative -mt-24 sm:-mt-28 px-3 sm:px-6">
            <PriceCards result={r} />
          </div>

          <SeparatePolicyCard plans={r.separatePolicies} />

          {/* Best plan from the advisor's insurers for this client. Advisor
              portal only: never on the shared report or its PDF. */}
          {done?.inputs && (r.coverageBreakdown?.finalOptimal ?? 0) > 0 && (
            <PlanMatch inputs={done.inputs} minSiLakhs={Math.round(r.coverageBreakdown!.finalOptimal / 1e5)} />
          )}

          {r.riders.length > 0 && (
            <section className="rounded-[20px] border border-[#E2E8F0] bg-white p-5 sm:p-6 space-y-4">
              <div className="flex flex-wrap items-end justify-between gap-2">
                <div>
                  <h2 className="font-serif text-[24px] font-bold text-[#0F172A]">{t("agent_calc.riders")}</h2>
                  <p className="text-[15px] text-[#475569]">{t("agent_calc.riders_sub")}</p>
                </div>
                {partnerCompanies.length > 0 && (
                  <span className="text-[14px] font-semibold text-[#0F766E]">{t("agent_calc.tuned")}</span>
                )}
              </div>
              <ul className="grid grid-cols-1 gap-3 md:grid-cols-2">
                {r.riders.map((rider, i) => (
                  <li key={i} className="flex items-start gap-3 rounded-xl border border-[#E2E8F0] p-4 min-w-0">
                    <span className={`mt-0.5 shrink-0 rounded-full px-2.5 py-0.5 text-[14px] font-bold ${PRIORITY_TAG[rider.priority] ?? PRIORITY_TAG.Optional}`}>
                      {tOr(t, `agent_calc.priority_${String(rider.priority).toLowerCase()}`, rider.priority)}
                    </span>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[16px] font-semibold text-[#0F172A]">{rider.name}</span>
                        {rider.isPartner && (
                          <span className="inline-flex items-center rounded-full border border-[#99F6E4] bg-[#F0FDFA] px-2.5 py-0.5 text-[14px] font-bold text-[#134E4A]">
                            {rider.provider}{rider.planHint ? ` · ${rider.planHint}` : ""}
                          </span>
                        )}
                        {rider.isGap && (
                          <span className="inline-flex items-center rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-[14px] font-bold text-amber-900">
                            {t("agent_calc.gap")}
                          </span>
                        )}
                      </div>
                      <p className="mt-1 text-[15px] leading-snug text-[#475569]">{rider.reason}</p>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {r.reasoning.length > 0 && (
            <section className="rounded-[20px] border border-[#E2E8F0] bg-white p-5 sm:p-6 space-y-3">
              <h2 className="font-serif text-[24px] font-bold text-[#0F172A]">{t("agent_calc.why")}</h2>
              <ul className="space-y-2">
                {r.reasoning.slice(0, 4).map((line, i) => (
                  <li key={i} className="flex gap-2.5 text-[16px] leading-relaxed text-[#334155]">
                    <span className="mt-0.5 shrink-0 text-[#0F766E]" aria-hidden="true">•</span>
                    {line}
                  </li>
                ))}
              </ul>
            </section>
          )}

          {/* ── Save and send ── */}
          <section className="rounded-[20px] px-5 py-4 text-white flex flex-wrap items-center gap-3" style={{ backgroundColor: BAND }}>
            <div className="min-w-[240px] flex-1">
              {!done.uuid ? (
                <p className="text-[15px] text-[#CCFBF1]">{t("agent_calc.not_saved")}</p>
              ) : attachedTo ? (
                <button
                  type="button"
                  className="min-h-[44px] inline-flex items-center gap-2 text-left text-[16px] font-bold text-white hover:underline"
                  onClick={() => setLocation(`/agent/customers/${attachedTo.id}`)}
                >
                  <Check className="h-5 w-5 flex-shrink-0 rounded-full bg-white p-0.5 text-[#134E4A]" aria-hidden="true" />
                  {t("agent_calc.saved_to", { name: attachedTo.name })}
                </button>
              ) : customers.length > 0 ? (
                <label className="flex flex-wrap items-center gap-2 text-[15px] font-semibold">
                  <Calculator className="h-4 w-4" aria-hidden="true" />
                  {t("agent_calc.save_to_customer")}
                  <select
                    className="min-h-[44px] rounded-xl border-0 bg-white px-3 text-[15px] text-[#0F172A]"
                    defaultValue=""
                    disabled={assigning}
                    onChange={(e) => e.target.value && attachToCustomer(e.target.value)}
                  >
                    <option value="" disabled>
                      {assigning ? t("agent_calc.saving") : t("agent_calc.choose_customer")}
                    </option>
                    {customers.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </label>
              ) : (
                <p className="text-[15px] text-[#CCFBF1]">{t("agent_calc.create_customer_hint")}</p>
              )}
            </div>
            {shareUrl && (
              <button
                type="button"
                className="min-h-[44px] px-2 text-[15px] font-semibold text-white underline underline-offset-4 hover:text-[#CCFBF1]"
                onClick={() => window.open(shareUrl, "_blank", "noopener,noreferrer")}
              >
                <ExternalLink className="mr-1.5 inline h-4 w-4 align-[-2px]" aria-hidden="true" />
                {t("agent_calc.open_report")}
              </button>
            )}
            <button type="button" className={bandBtn} onClick={downloadPdf} disabled={downloading}>
              <Download className="h-4 w-4" aria-hidden="true" />
              {downloading ? t("agent_calc.preparing") : t("agent_calc.download_pdf")}
            </button>
            <button type="button" className={bandBtn} onClick={copyShareLink} disabled={!shareUrl}>
              {copied ? <Check className="h-4 w-4" aria-hidden="true" /> : <Copy className="h-4 w-4" aria-hidden="true" />}
              {copied ? t("agent_calc.copied") : t("agent_calc.copy_share")}
            </button>
            <button
              type="button"
              className="min-h-[48px] inline-flex items-center gap-2 rounded-xl bg-white px-5 text-[15px] font-bold text-[#134E4A] hover:bg-[#F0FDFA]"
              onClick={whatsAppShare}
            >
              {t("agent_calc.whatsapp_it")}
            </button>
          </section>
        </div>
      )}
    </div>
  );
}
