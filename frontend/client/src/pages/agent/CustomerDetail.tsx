import { useCallback, useEffect, useMemo, useState } from "react";
import { useLocation, useParams } from "wouter";
import { Calculator, ExternalLink, FileText, Loader2, Pencil, Plus, RefreshCw, Trash2, X } from "lucide-react";
import { format } from "date-fns";

import { supabase } from "@/lib/supabase";
import { fetchAllRows } from "@/lib/fetchAllRows";
import { useAgent } from "@/context/AgentContext";
import { CustomerActions, CustomerClaims, MergeCustomer } from "@/components/agent/CustomerExtras";
import FamilyCard from "@/components/agent/FamilyCard";
import { CustomerHospitals } from "@/components/hospitals/CustomerHospitals";
import { InlineErrorState } from "@/components/agent/InlineErrorState";
import { BackLink } from "@/components/agent/BackLink";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ConfirmationDialog } from "@/components/ui/confirmation-dialog";
import { Input } from "@/components/ui/input";
import { toast } from "@/hooks/use-toast";
import { useLanguage } from "@/i18n/LanguageContext";
import { dateLocale, tOr } from "@/i18n";
import { TYPE_META, getNextPremiumDate, typeLabel, type InsuranceType } from "@/lib/insuranceTypes";
import {
  buildPortfolioStats,
  deleteCustomer,
  fetchCustomer,
  formatAmount,
  parseAmount,
  policyCover,
  PORTFOLIO_POLICY_COLUMNS,
  suggestCustomers,
  tagPolicyToCustomer,
  updateCustomer,
  type Customer,
  type PortfolioPolicy,
} from "@/lib/customers";
import LicMoneyComingIn from "@/components/agent/LicMoneyComingIn";
import { licPaysWords } from "@/lib/licPays";
import { licIncoming, relevant } from "@shared/licBenefits";
import {
  dayText, fetchLicPolicyIndex, inr, licMoneyComingIn, licRefFigures, licWithoutCover, mergeLicStats, niceName, payerName, planLabel, setLicPolicyCustomer, todayLocalIso,
  type LicPolicyRef,
} from "@/lib/lic";

/** Value prefix in the add-policy picker for an LIC policy (they live in LIC's sheets, not `clients`). */
const LIC_PICK = "lic:";

export default function CustomerDetail() {
  const { id } = useParams<{ id: string }>();
  const [, setLocation] = useLocation();
  const { agent } = useAgent();
  const { t, locale } = useLanguage();
  const licWords = licPaysWords(t, locale);
  const dl = { locale: dateLocale(locale) };
  const tl = (ty: string | null | undefined) => tOr(t, `common.type_${ty || "health"}`, typeLabel(ty));

  const [customer, setCustomer] = useState<Customer | null>(null);
  const [policies, setPolicies] = useState<PortfolioPolicy[]>([]);
  const [untagged, setUntagged] = useState<PortfolioPolicy[]>([]);
  /** Every LIC policy in the advisor's sheets (migration 045 links them to customers). */
  const [licPolicies, setLicPolicies] = useState<LicPolicyRef[]>([]);
  const [licToday, setLicToday] = useState(todayLocalIso());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [editOpen, setEditOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [draft, setDraft] = useState({ name: "", phone: "", email: "", city: "", dob: "", notes: "" });
  const [addPolicyId, setAddPolicyId] = useState("");
  const [calcReports, setCalcReports] = useState<{ id: string; created_at: string; result_data: any }[]>([]);

  const load = useCallback(async () => {
    if (!id || !agent?.agentId) return;
    setLoading(true);
    setError(null);
    try {
      const [cust, polsRes, calcsRes, lic] = await Promise.all([
        fetchCustomer(agent.agentId, id),
        fetchAllRows((from, to) =>
          supabase
            .from("clients")
            .select(PORTFOLIO_POLICY_COLUMNS)
            .eq("agent_id", agent.agentId!)
            .eq("status", "done")
            .order("created_at", { ascending: false })
            .order("id")
            .range(from, to)),
        supabase
          .from("calculator_reports")
          .select("id, created_at, result_data")
          .eq("customer_id", id)
          .order("created_at", { ascending: false })
          .limit(10),
        // Best-effort: an LIC hiccup never blocks the customer's other policies.
        fetchLicPolicyIndex().catch(() => ({ policies: [] as LicPolicyRef[], today: todayLocalIso() })),
      ]);
      setLicPolicies(lic.policies);
      setLicToday(lic.today);
      if (!cust) throw new Error(t("customer_detail.not_found"));
      // Calculator history is best-effort — never blocks the portfolio.
      setCalcReports(calcsRes.error ? [] : (calcsRes.data ?? []));

      const all = polsRes as unknown as PortfolioPolicy[];
      setCustomer(cust);
      setPolicies(all.filter(p => p.customer_id === id));
      setUntagged(all.filter(p => !p.customer_id));
      setDraft({
        name: cust.name,
        phone: cust.phone ?? "",
        email: cust.email ?? "",
        city: cust.city ?? "",
        dob: cust.dob?.slice(0, 10) ?? "",
        notes: cust.notes ?? "",
      });
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : t("common.unknown_error"));
    } finally {
      setLoading(false);
    }
  }, [id, agent?.agentId]);

  useEffect(() => { void load(); }, [load]);

  const linkedLic = useMemo(() => licPolicies.filter((p) => p.customerId === id), [licPolicies, id]);

  /* The four cards count LIC policies too (founder, 2026-11-30). LIC's sheets carry premium,
     frequency and due date, but no sum assured, so LIC adds nothing to Total Cover and says so. */
  const stats = useMemo(() => mergeLicStats(buildPortfolioStats(policies), linkedLic, licToday), [policies, linkedLic, licToday]);

  /** Linked LIC premiums not paid and already past their due date. */
  const licUnpaid = useMemo(() => {
    const rows = linkedLic.map((p) => p.current).filter((r): r is NonNullable<typeof r> => !!r && r.status !== "paid" && r.dueDate < licToday);
    return rows.length ? { count: rows.length, amount: rows.reduce((n, r) => n + r.stillDue, 0) } : null;
  }, [linkedLic, licToday]);

  /** Nominees named on this customer's own policies: a family suggestion signal. */
  const nominees = useMemo(
    () => policies.map((p) => p.extracted_data?.nominee_name).filter((n): n is string => typeof n === "string" && n.trim() !== ""),
    [policies]
  );

  const latestCalc = calcReports[0] ?? null;
  const recommendedCover: number | null =
    typeof latestCalc?.result_data?.coverageBreakdown?.finalOptimal === "number"
      ? latestCalc.result_data.coverageBreakdown.finalOptimal
      : null;
  /* No "short by" number (founder decision D1, 2026-12-02): the calculator sizes one family
     floater, while the customer usually holds individual policies that each pay only for their own
     holder, so subtracting their sum from the floater overstates what the family can claim. Show
     the calculator's plan beside each policy's own cover instead, as the family report does. */
  const separatePlans: { age: number; total: number }[] = (Array.isArray(latestCalc?.result_data?.separatePolicies) ? latestCalc!.result_data.separatePolicies : [])
    .filter((x: any) => typeof x?.age === "number" && typeof x?.totalSI === "number")
    .map((x: any) => ({ age: x.age, total: x.totalSI }));
  const healthCovers = policies
    .filter(p => (p.insurance_type || "health") === "health")
    .map(p => ({ id: p.id, name: niceName(p.policyholder_name || p.name || "") || "—", cover: policyCover(p) }));

  /** Untagged policies whose holder details look like this customer — likely candidates. */
  const suggestedPolicyIds = useMemo(() => {
    if (!customer) return new Set<string>();
    const ids = new Set<string>();
    for (const p of untagged) {
      const match = suggestCustomers([customer], { name: p.policyholder_name || p.name }, 1);
      if (match.length > 0) ids.add(p.id);
    }
    return ids;
  }, [customer, untagged]);

  /** Unlinked LIC policies, likely ones (name looks like this customer) first. */
  const untaggedLic = useMemo(() => {
    const free = licPolicies.filter((p) => !p.customerId);
    if (!customer) return free.map((p) => ({ p, likely: false }));
    return free
      .map((p) => ({ p, likely: suggestCustomers([customer], { name: payerName(p.holderName) }, 1).length > 0 }))
      .sort((a, b) => Number(b.likely) - Number(a.likely));
  }, [licPolicies, customer]);

  const sortedUntagged = useMemo(
    () => [...untagged].sort((a, b) => Number(suggestedPolicyIds.has(b.id)) - Number(suggestedPolicyIds.has(a.id))),
    [untagged, suggestedPolicyIds]
  );

  async function saveDetails() {
    if (!customer) return;
    if (!draft.name.trim()) {
      toast({ variant: "destructive", title: t("customers.name_required") });
      return;
    }
    setBusy("edit");
    try {
      await updateCustomer(customer.id, draft);
      setEditOpen(false);
      await load();
      toast({ variant: "success", title: t("customer_detail.updated") });
    } catch (e: unknown) {
      toast({ variant: "destructive", title: t("customer_detail.update_failed"), description: e instanceof Error ? e.message : undefined });
    } finally {
      setBusy(null);
    }
  }

  async function removeCustomer() {
    if (!customer) return;
    setBusy("delete");
    try {
      await deleteCustomer(customer.id);
      toast({ variant: "success", title: t("customer_detail.deleted"), description: t("customer_detail.deleted_desc") });
      setLocation("/agent/customers");
    } catch (e: unknown) {
      toast({ variant: "destructive", title: t("customer_detail.delete_failed"), description: e instanceof Error ? e.message : undefined });
    } finally {
      setBusy(null);
    }
  }

  async function tagPolicy(policyId: string) {
    if (!customer || !policyId) return;
    setBusy(`tag-${policyId}`);
    try {
      if (policyId.startsWith(LIC_PICK)) await setLicPolicyCustomer(policyId.slice(LIC_PICK.length), customer.id);
      else await tagPolicyToCustomer(policyId, customer.id);
      setAddPolicyId("");
      await load();
      toast({ variant: "success", title: t("customer_detail.tagged") });
    } catch (e: unknown) {
      toast({ variant: "destructive", title: t("customer_detail.tag_failed"), description: e instanceof Error ? e.message : undefined });
    } finally {
      setBusy(null);
    }
  }

  async function untagPolicy(policyId: string) {
    setBusy(`untag-${policyId}`);
    try {
      if (policyId.startsWith(LIC_PICK)) await setLicPolicyCustomer(policyId.slice(LIC_PICK.length), null);
      else await tagPolicyToCustomer(policyId, null);
      await load();
      toast({ variant: "success", title: t("customer_detail.untagged") });
    } catch (e: unknown) {
      toast({ variant: "destructive", title: t("customer_detail.untag_failed"), description: e instanceof Error ? e.message : undefined });
    } finally {
      setBusy(null);
    }
  }

  // A stale or shared link to a deleted record lands here: name it, and always
  // leave a way out, since Try again can never fix "not found".
  if (error) {
    return (
      <div className="space-y-4">
        <BackLink to="/agent/customers" label={t("customer_detail.back")} />
        <InlineErrorState
          message={error === t("customer_detail.not_found") ? error : undefined}
          onRetry={load}
        />
      </div>
    );
  }

  return (
    <div className="space-y-6 pb-8 animate-in fade-in duration-500">
      <div className="flex items-center justify-between">
        <BackLink to="/agent/customers" label={t("customer_detail.back")} />
        <Button variant="outline" size="sm" className="border-slate-200 bg-white" onClick={load} disabled={loading}>
          <RefreshCw className={`mr-2 h-4 w-4 ${loading ? "animate-spin" : ""}`} />
          {t("common.refresh")}
        </Button>
      </div>

      {loading && <Card className="border-slate-100 shadow-sm"><CardContent className="p-10 text-center text-slate-400">{t("customer_detail.loading")}</CardContent></Card>}

      {!loading && customer && (
        <>
          {/* HEADER CARD */}
          <Card className="border-slate-100 shadow-sm">
            <CardContent className="p-6">
              <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                <div>
                  <h1 className="font-['Playfair_Display'] text-3xl sm:text-4xl font-bold text-slate-900">{customer.name}</h1>
                  <p className="mt-2 text-sm text-slate-500">
                    {[customer.phone, customer.email, customer.city, customer.dob && t("book.born", { date: format(new Date(`${customer.dob.slice(0, 10)}T00:00:00`), "d MMM yyyy", dl) })].filter(Boolean).join(" · ") || t("customer_detail.no_contact")}
                  </p>
                  {!customer.dob && (
                    // No re-reading of old policies (founder, 2026-11-30), so old customers get a birthday by hand.
                    <button type="button" className="mt-1 min-h-11 text-sm font-semibold text-[#0f766e] hover:underline" onClick={() => setEditOpen(true)}>
                      {t("customer_detail.add_birthday")}
                    </button>
                  )}
                  {customer.notes && <p className="mt-2 text-sm text-slate-400 italic">{customer.notes}</p>}
                </div>
                <div className="flex gap-2 shrink-0">
                  <Button
                    size="sm"
                    className="bg-[#0D9488] hover:bg-[#0f766e]"
                    onClick={() => setLocation(`/agent/calculator?customer=${customer.id}`)}
                  >
                    <Calculator className="mr-2 h-3.5 w-3.5" /> {t("customer_detail.calc_need")}
                  </Button>
                  {(policies.length > 0 || linkedLic.length > 0) && (
                    <Button variant="outline" size="sm" className="border-[#0D9488] bg-white text-[#0f766e] hover:bg-teal-50" onClick={() => setLocation(`/agent/customers/${customer.id}/report`)}>
                      <FileText className="mr-2 h-3.5 w-3.5" /> {t("family_report.button")}
                    </Button>
                  )}
                  <Button variant="outline" size="sm" className="border-slate-200 bg-white" onClick={() => setEditOpen(v => !v)}>
                    <Pencil className="mr-2 h-3.5 w-3.5" /> {t("customer_detail.edit")}
                  </Button>
                  <Button variant="destructive" size="sm" className="bg-red-500 text-white hover:bg-red-600" onClick={() => setDeleteOpen(true)} disabled={busy === "delete"}>
                    <Trash2 className="mr-2 h-3.5 w-3.5" /> {t("common.delete")}
                  </Button>
                </div>
              </div>

              <CustomerActions customer={customer} />

              {editOpen && (
                <div className="mt-6 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  <Input value={draft.name} onChange={e => setDraft(d => ({ ...d, name: e.target.value }))} placeholder={t("customers.ph_name")} />
                  <Input value={draft.phone} onChange={e => setDraft(d => ({ ...d, phone: e.target.value }))} placeholder={t("customers.ph_phone")} />
                  <Input value={draft.email} onChange={e => setDraft(d => ({ ...d, email: e.target.value }))} placeholder={t("customers.ph_email")} />
                  <Input value={draft.city} onChange={e => setDraft(d => ({ ...d, city: e.target.value }))} placeholder={t("customers.ph_city")} />
                  <label className="flex items-center gap-2 text-sm text-slate-600"><span className="shrink-0">{t("book.dob")}</span><Input type="date" max={new Date().toISOString().slice(0, 10)} value={draft.dob} onChange={e => setDraft(d => ({ ...d, dob: e.target.value }))} /></label>
                  <Input value={draft.notes} onChange={e => setDraft(d => ({ ...d, notes: e.target.value }))} placeholder={t("customer_detail.ph_notes")} />
                  <div className="flex gap-3 sm:col-span-2 lg:col-span-3">
                    <Button className="bg-[#0D9488] hover:bg-[#0f766e]" onClick={saveDetails} disabled={busy === "edit"}>
                      {busy === "edit" && <Loader2 className="mr-2 h-4 w-4 animate-spin" />} {t("customer_detail.save")}
                    </Button>
                    <Button variant="outline" className="border-slate-200 bg-white" onClick={() => setEditOpen(false)}>{t("common.cancel")}</Button>
                  </div>
                </div>
              )}
            </CardContent>
          </Card>

          <MergeCustomer customer={customer} onMerged={() => void load()} />

          <FamilyCard customer={customer} nominees={nominees} onChanged={() => void load()} />

          {/* AGGREGATE STATS */}
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            <div className="bg-white rounded-xl border border-slate-100 shadow-sm p-5">
              <p className="text-xs font-bold text-slate-400 uppercase tracking-widest mb-1">{t("customer_detail.stat_policies")}</p>
              <p className="text-3xl font-extrabold text-slate-800">{stats.policyCount}</p>
              <div className="mt-2 flex items-center gap-1.5 flex-wrap">
                {Object.entries(stats.byType).map(([ty, n]) => (
                  <span key={ty} className="inline-flex items-center gap-1 rounded-full bg-slate-100 text-slate-600 px-2 py-0.5 text-xs font-bold">
                    {TYPE_META[ty as InsuranceType]?.emoji ?? "📄"} {ty === "lic" ? t("layout.type_lic") : tl(ty)} × {n}
                  </span>
                ))}
              </div>
            </div>
            <div className="bg-white rounded-xl border border-slate-100 shadow-sm p-5">
              <p className="text-xs font-bold text-slate-400 uppercase tracking-widest mb-1">{t("customer_detail.stat_total_cover")}</p>
              <p className="text-3xl font-extrabold text-slate-800">{formatAmount(stats.totalSumInsured)}</p>
              {stats.totalSumInsured != null && stats.totalBaseCover != null && stats.totalSumInsured - stats.totalBaseCover >= 1 && (
                <p className="mt-2 text-[11px] text-slate-400 font-medium">
                  {t("customer_detail.cover_breakdown", {
                    base: formatAmount(stats.totalBaseCover),
                    extra: formatAmount(stats.totalSumInsured - stats.totalBaseCover),
                  })}
                </p>
              )}
              {stats.totalPremium != null && (
                <p className="mt-2 text-[11px] text-slate-400 font-medium">{t("customer_detail.premium_yearly", { amount: formatAmount(Math.round(stats.totalPremium)), priced: stats.pricedCount, total: stats.inForceCount })}</p>
              )}
              {licWithoutCover(linkedLic, licToday) > 0 && (
                <p className="mt-2 text-xs text-slate-500 font-medium">{t("customer_detail.lic_cover_note", { count: licWithoutCover(linkedLic, licToday) })}</p>
              )}
            </div>
            <div className="bg-white rounded-xl border border-amber-100 shadow-sm p-5 border-l-4 border-l-amber-400">
              <p className="text-xs font-bold text-amber-500 uppercase tracking-widest mb-1">{t("customer_detail.stat_next_premium")}</p>
              <p className="text-2xl font-extrabold text-amber-600">
                {stats.nextPremium ? format(new Date(stats.nextPremium.date), "d MMM yyyy", dl) : "—"}
              </p>
              {stats.nextPremium && (
                <button
                  className="mt-1 text-[11px] text-amber-500 font-semibold hover:underline"
                  onClick={() => setLocation(
                    "lic" in stats.nextPremium! && stats.nextPremium!.lic
                      ? `/agent/lic/policy/${stats.nextPremium!.policyId}`
                      : `/agent/policies/${stats.nextPremium!.policyId}`
                  )}
                >
                  {t("customer_detail.view_policy")}
                </button>
              )}
              {licUnpaid && (
                <p className="mt-2 text-xs font-semibold text-red-700">
                  {t("customer_detail.lic_unpaid", { count: licUnpaid.count, amount: inr(licUnpaid.amount, locale) })}
                </p>
              )}
            </div>
            <div className="bg-white rounded-xl border border-slate-100 shadow-sm p-5">
              <p className="text-xs font-bold text-slate-400 uppercase tracking-widest mb-1">{t("customer_detail.stat_health_score")}</p>
              <p className={`text-3xl font-extrabold ${stats.worstHealthScore == null ? "text-slate-300" : stats.worstHealthScore >= 70 ? "text-emerald-600" : "text-red-500"}`}>
                {stats.worstHealthScore ?? "—"}
              </p>
              {stats.worstHealthScore != null && stats.worstHealthScore < 70 && (
                <p className="mt-1 text-[11px] text-red-400 font-semibold">{t("customer_detail.should_switch")}</p>
              )}
            </div>
          </div>

          {/* PENSIONS AND INCOME FROM LIC (only when a linked policy has some) */}
          {licMoneyComingIn(linkedLic, licToday).length > 0 && (
            <Card className="border-slate-100 shadow-sm">
              <CardContent className="p-6">
                <LicMoneyComingIn lic={linkedLic} today={licToday} note="coming_note_mine" titleClass="text-lg font-bold text-slate-900" />
              </CardContent>
            </Card>
          )}

          {/* COVER NEED (CALCULATOR) */}
          <Card className="border-slate-100 shadow-sm">
            <CardContent className="p-6">
              {recommendedCover != null ? (
                <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
                  <div className="min-w-0 space-y-3">
                    <div className="flex flex-wrap items-start gap-x-8 gap-y-4">
                      <div>
                        <p className="text-xs font-bold text-slate-500 uppercase tracking-widest mb-1">{t("customer_detail.recommended_cover")}</p>
                        <p className="text-2xl font-extrabold text-teal-800">{formatAmount(recommendedCover)}</p>
                        <p className="text-xs text-slate-500 mt-0.5">
                          {t("customer_detail.calculated_on", { date: format(new Date(latestCalc!.created_at), "d MMM yyyy", dl) })}
                        </p>
                      </div>
                      {separatePlans.map((x, i) => (
                        <div key={`sep-${i}`}>
                          <p className="text-xs font-bold text-slate-500 uppercase tracking-widest mb-1">{t("family_report.calc_separate", { age: x.age })}</p>
                          <p className="text-2xl font-extrabold text-teal-800">{formatAmount(x.total)}</p>
                        </div>
                      ))}
                      {healthCovers.slice(0, 4).map((h) => (
                        <div key={h.id} className="min-w-0">
                          <p className="text-xs font-bold text-slate-500 uppercase tracking-widest mb-1 truncate max-w-[14rem]">{t("family_report.has", { name: h.name })}</p>
                          <p className="text-2xl font-extrabold text-slate-800">{formatAmount(h.cover)}</p>
                        </div>
                      ))}
                    </div>
                    <p className="text-sm text-slate-600">
                      {t("customer_detail.each_pays")}
                      {healthCovers.length > 4 && ` ${t("customer_detail.more_in_report", { count: healthCovers.length - 4 })}`}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {calcReports.map((c, i) => (
                      <a
                        key={c.id}
                        href={`/calculator/report/${c.id}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-white px-3 py-1 text-[11px] font-semibold text-slate-500 hover:border-[#0D9488] hover:text-[#0D9488]"
                        title={t("customer_detail.open_report")}
                      >
                        <ExternalLink className="h-3 w-3" />
                        {i === 0 ? t("customer_detail.latest_report") : format(new Date(c.created_at), "d MMM", dl)}
                      </a>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex items-center gap-3">
                    <Calculator className="h-5 w-5 text-slate-300" />
                    <p className="text-sm text-slate-500">
                      {t("customer_detail.no_calc", { name: customer.name.split(" ")[0] })}
                    </p>
                  </div>
                  <Button
                    size="sm"
                    variant="outline"
                    className="border-[#0D9488]/30 text-[#0D9488] bg-white hover:bg-teal-50"
                    onClick={() => setLocation(`/agent/calculator?customer=${customer.id}`)}
                  >
                    {t("customer_detail.calc_now")}
                  </Button>
                </div>
              )}
            </CardContent>
          </Card>

          {/* CASHLESS HOSPITALS near the customer, for the insurers of their live health policies. */}
          <CustomerHospitals
            city={customer.city}
            insurers={policies
              .filter(p => (p.insurance_type || "health") === "health" && (!p.expiry_date || p.expiry_date.slice(0, 10) >= new Date().toISOString().slice(0, 10)))
              .map(p => p.insurer)}
            onEditCity={() => { setEditOpen(true); window.scrollTo({ top: 0, behavior: "smooth" }); }}
          />

          {/* POLICIES TABLE */}
          <Card className="border-slate-100 shadow-sm overflow-hidden">
            <CardHeader><CardTitle>{t("customer_detail.portfolio")}</CardTitle></CardHeader>
            <CardContent className="p-0">
              <div className="overflow-x-auto">
                <table className="table-cards w-full text-sm">
                  <thead className="bg-slate-50/60 text-xs text-slate-400 uppercase tracking-wider font-semibold border-b border-slate-100">
                    <tr>
                      <th className="px-6 py-3.5 text-left">{t("customer_detail.col_policy")}</th>
                      <th className="px-6 py-3.5 text-left">{t("customer_detail.col_type")}</th>
                      <th className="px-6 py-3.5 text-left">{t("customer_detail.col_insurer")}</th>
                      <th className="px-6 py-3.5 text-left">{t("customer_detail.col_cover")}</th>
                      <th className="px-6 py-3.5 text-left">{t("customer_detail.col_next_premium")}</th>
                      <th className="px-6 py-3.5 text-left">{t("customer_detail.col_score")}</th>
                      <th className="px-6 py-3.5 text-right">{t("customer_detail.col_actions")}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-50">
                    {policies.length === 0 && linkedLic.length === 0 && (
                      <tr>
                        <td colSpan={7} className="px-6 py-12 text-center text-slate-400 italic">
                          {t("customer_detail.no_policies")}
                        </td>
                      </tr>
                    )}
                    {policies.map(p => {
                      const type = (p.insurance_type || "health") as InsuranceType;
                      const np = getNextPremiumDate(p.expiry_date, p.extracted_data, p.insurance_type);
                      return (
                        <tr
                          key={p.id}
                          className="hover:bg-slate-50/60 transition-colors cursor-pointer"
                          onClick={() => setLocation(`/agent/policies/${p.id}`)}
                        >
                          <td className="px-6 py-4" data-label={t("customer_detail.col_policy")} data-cell="title">
                            <div className="font-semibold text-slate-800">{p.policy_name || p.policy_identifier || p.policyholder_name || p.name || "—"}</div>
                            {p.policy_identifier && p.policy_name && (
                              <div className="text-[11px] text-slate-400 font-medium mt-0.5">{p.policy_identifier}</div>
                            )}
                          </td>
                          <td className="px-6 py-4" data-label={t("customer_detail.col_type")}>
                            <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 text-slate-600 px-2.5 py-0.5 text-xs font-bold uppercase tracking-wider">
                              {TYPE_META[type]?.emoji} {tl(type)}
                            </span>
                          </td>
                          <td className="px-6 py-4 text-slate-500" data-label={t("customer_detail.col_insurer")}>{p.insurer || "—"}</td>
                          <td className="px-6 py-4 font-semibold text-slate-700" data-label={t("customer_detail.col_cover")}>
                            {(() => {
                              const cover = policyCover(p);
                              const base = parseAmount(p.sum_insured);
                              return (
                                <>
                                  {formatAmount(cover)}
                                  {cover != null && base != null && cover - base >= 1 && (
                                    <div className="text-[11px] text-slate-400 font-medium mt-0.5">{t("customer_detail.cover_base", { amount: formatAmount(base) })}</div>
                                  )}
                                </>
                              );
                            })()}
                          </td>
                          <td className="px-6 py-4 text-slate-500" data-label={t("customer_detail.col_next_premium")}>{np ? format(new Date(np), "d MMM yyyy", dl) : "—"}</td>
                          <td className="px-6 py-4" data-label={t("customer_detail.col_score")}>
                            {type === "health" && p.score != null
                              ? <span className={`font-black ${p.score >= 70 ? "text-emerald-600" : "text-red-500"}`}>{p.score}</span>
                              : <span className="text-slate-300">—</span>}
                          </td>
                          <td className="px-6 py-4 text-right" data-label={t("customer_detail.col_actions")} data-cell="actions" onClick={e => e.stopPropagation()}>
                            <div className="flex items-center justify-end gap-1">
                              <button
                                onClick={() => window.open(`/agent/policies/${p.id}`, "_blank")}
                                className="p-1.5 rounded text-slate-400 hover:text-[#0D9488] hover:bg-teal-50 transition-colors"
                                title={t("customer_detail.open_policy")}
                              >
                                <ExternalLink className="w-3.5 h-3.5" />
                              </button>
                              <button
                                onClick={() => untagPolicy(p.id)}
                                disabled={busy === `untag-${p.id}`}
                                className="p-1.5 rounded text-slate-300 hover:text-red-400 hover:bg-red-50 transition-colors disabled:opacity-50"
                                title={t("customer_detail.untag")}
                              >
                                {busy === `untag-${p.id}` ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <X className="w-3.5 h-3.5" />}
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                    {linkedLic.map(p => {
                      const key = `${LIC_PICK}${p.policyNo}`;
                      const { view, cover } = licRefFigures(p, licToday);
                      const saved = p.saved ? relevant(p.saved) : null;
                      const pays = p.saved ? licIncoming(p.saved, licToday) : null;
                      const state = view && !p.current ? licWords.stateNote(view) : null;
                      return (
                        <tr
                          key={key}
                          className="hover:bg-slate-50/60 transition-colors cursor-pointer"
                          onClick={() => setLocation(`/agent/lic/policy/${p.policyNo}`)}
                        >
                          <td className="px-6 py-4" data-label={t("customer_detail.col_policy")} data-cell="title">
                            <div className="font-semibold text-slate-800">{planLabel(p.planNo)}</div>
                            <div className="text-[11px] text-slate-400 font-medium mt-0.5">{t("lic.policy_no", { no: p.policyNo })} · {payerName(p.holderName)}</div>
                            {pays && <div className="mt-0.5 text-sm font-semibold text-teal-800">{licWords.line(pays)}</div>}
                          </td>
                          <td className="px-6 py-4" data-label={t("customer_detail.col_type")}>
                            <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 text-slate-600 px-2.5 py-0.5 text-xs font-bold uppercase tracking-wider">
                              {t("layout.type_lic")}
                            </span>
                          </td>
                          <td className="px-6 py-4 text-slate-500" data-label={t("customer_detail.col_insurer")}>LIC</td>
                          {view?.state === "paid_up" ? (
                            <td className="px-6 py-4 text-slate-600 text-sm" data-label={t("customer_detail.col_cover")}>{t("lic_pays.ask_lic_short")}</td>
                          ) : cover != null && cover > 0 ? (
                            <td className="px-6 py-4 font-semibold text-slate-700" data-label={t("customer_detail.col_cover")}>{inr(cover, locale)}</td>
                          ) : view?.closed ? (
                            <td className="px-6 py-4 text-slate-500" data-label={t("customer_detail.col_cover")}>—</td>
                          ) : (
                            <td className="px-6 py-4 text-slate-600 text-sm" data-label={t("customer_detail.col_cover")}>{view?.noCoverToShow ? t("lic_pays.pension_no_cover") : t("customer_detail.lic_no_cover")}</td>
                          )}
                          <td className="px-6 py-4 text-slate-500" data-label={t("customer_detail.col_next_premium")}>
                            {!p.current ? (
                              state ? <div className="text-sm text-slate-600 font-medium">{state}</div>
                              : saved?.premium != null && saved.mode ? (
                                <div className="text-sm text-slate-600 font-medium">{inr(saved.premium, locale)} · {t(`lic.mode_${saved.mode}`)}</div>
                              ) : <span className="text-slate-300">—</span>
                            ) : (
                              <>
                                <div>{p.current.status === "paid" ? t("lic.status_paid") : dayText(p.current.dueDate, locale)}</div>
                                <div className="text-[11px] text-slate-400 font-medium mt-0.5">
                                  {inr(p.current.instPrem, locale)} · {t(`lic.mode_${p.current.mode}`)}
                                  {p.current.status !== "paid" && p.current.status !== "due" ? ` · ${t(`lic.status_${p.current.status}`)}` : ""}
                                </div>
                              </>
                            )}
                          </td>
                          <td className="px-6 py-4" data-label={t("customer_detail.col_score")}><span className="text-slate-300">—</span></td>
                          <td className="px-6 py-4 text-right" data-label={t("customer_detail.col_actions")} data-cell="actions" onClick={e => e.stopPropagation()}>
                            <div className="flex items-center justify-end gap-1">
                              <button
                                onClick={() => window.open(`/agent/lic/policy/${p.policyNo}`, "_blank")}
                                className="p-1.5 rounded text-slate-400 hover:text-[#0D9488] hover:bg-teal-50 transition-colors"
                                title={t("customer_detail.open_policy")}
                              >
                                <ExternalLink className="w-3.5 h-3.5" />
                              </button>
                              <button
                                onClick={() => untagPolicy(key)}
                                disabled={busy === `untag-${key}`}
                                className="p-1.5 rounded text-slate-300 hover:text-red-400 hover:bg-red-50 transition-colors disabled:opacity-50"
                                title={t("customer_detail.untag")}
                              >
                                {busy === `untag-${key}` ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <X className="w-3.5 h-3.5" />}
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* ADD POLICY */}
              <div className="flex flex-wrap items-center gap-3 px-6 py-4 border-t border-slate-50 bg-slate-50/40">
                <select
                  value={addPolicyId}
                  onChange={e => setAddPolicyId(e.target.value)}
                  className="flex-1 min-w-[240px] rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-600 focus:outline-none focus:ring-2 focus:ring-[#0D9488]/30"
                >
                  <option value="">
                    {untagged.length === 0 && untaggedLic.length === 0 ? t("customer_detail.no_untagged") : t("customer_detail.tag_existing")}
                  </option>
                  {sortedUntagged.map(p => (
                    <option key={p.id} value={p.id}>
                      {suggestedPolicyIds.has(p.id) ? "★ " : ""}
                      {(p.policyholder_name || p.name || t("customer_detail.unnamed"))}, {p.insurer || t("customer_detail.unknown_insurer")} ({tl(p.insurance_type)})
                    </option>
                  ))}
                  {untaggedLic.map(({ p, likely }) => (
                    <option key={`${LIC_PICK}${p.policyNo}`} value={`${LIC_PICK}${p.policyNo}`}>
                      {likely ? "★ " : ""}
                      {payerName(p.holderName)}, LIC ({t("lic.policy_no", { no: p.policyNo })})
                    </option>
                  ))}
                </select>
                <Button
                  className="bg-[#0D9488] hover:bg-[#0f766e]"
                  onClick={() => tagPolicy(addPolicyId)}
                  disabled={!addPolicyId || busy?.startsWith("tag-")}
                >
                  {busy?.startsWith("tag-") ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Plus className="mr-2 h-4 w-4" />}
                  {t("customer_detail.tag_policy")}
                </Button>
                {(suggestedPolicyIds.size > 0 || untaggedLic.some((x) => x.likely)) && (
                  <p className="w-full text-[11px] text-slate-400">{t("customer_detail.star_hint")}</p>
                )}
              </div>
            </CardContent>
          </Card>

          <CustomerClaims customerId={customer.id} />
        </>
      )}

      <ConfirmationDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        onConfirm={() => void removeCustomer()}
        title={t("customer_detail.confirm_title")}
        description={t("customer_detail.confirm_desc")}
        confirmText={busy === "delete" ? t("customer_detail.deleting") : t("customer_detail.delete_customer")}
        variant="destructive"
      />
    </div>
  );
}
