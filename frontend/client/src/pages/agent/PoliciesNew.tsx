import { Fragment, useEffect, useState, useMemo, useRef, useCallback } from "react"
import { useLocation, useSearch } from "wouter"
import { Info, RefreshCw, ExternalLink, Download, Loader2, Trash2, FileSpreadsheet, Sparkles } from "lucide-react"
import React from "react"
import { formatDistanceToNow, format } from "date-fns"
import { supabase } from "@/lib/supabase"
import { fetchAllRows } from "@/lib/fetchAllRows"
import { deletePolicyRecord } from "@/lib/policyDelete"
import { getApiBase } from "@/lib/queryClient"
import { useAgent } from "@/context/AgentContext"
import { InlineErrorState } from "@/components/agent/InlineErrorState"
import { LicTableRow, LicMobileCards, LicSavedTableRow, LicSavedMobileCards } from "@/components/agent/LicPolicyRows"
import { useLicDelete } from "@/components/agent/useLicDelete"
import { fetchLicOverview, fetchSavedDetails, fetchSavedPolicies, licDays, licIsDueSoon, licSavedItems, licYearlyPremium, planLabel, todayLocalIso, type LicRow, type LicSavedItem } from "@/lib/lic"
import { canOpenShare } from "@shared/dataEntryShare"
import { ShareLinkPopover } from "@/components/agent/ShareLinkPopover"
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip"
import { TYPE_META, typeLabel, isDataEntryType, getNextPremiumDate, type InsuranceType } from "@/lib/insuranceTypes"
import { exportPoliciesToExcel } from "@/lib/exportPolicies"
import { buildPortfolioStats, fetchCustomers, parseAmount, type Customer } from "@/lib/customers"
import { DraftMessageDialog } from "@/components/agent/DraftMessageDialog"
import type { DraftTarget } from "@/lib/draftMessage"
import { useIsMobile } from "@/hooks/use-mobile"
import { toast } from "@/hooks/use-toast"
import { useLanguage } from "@/i18n/LanguageContext"
import { dateLocale, tOr } from "@/i18n"
import { HasTypeFilter, HAS_TYPE_OFF, matchesHasType, type HasTypeValue } from "@/components/agent/HasTypeFilter"
import { CustomDateButton, CustomDateFilter } from "@/components/agent/CustomDateFilter"
import { useCustomDates } from "@/hooks/useCustomDates"
import { inDays } from "@/lib/dateRange"
import { PoliciesMobileList } from "@/components/agent/PoliciesMobileList"
import { brokerName, fetchBrokerTags, useBrokerFeature, useBrokerList, type BrokerTag } from "@/lib/brokers"
import { ADD_ON_FINDINGS_KEY } from "@shared/motorAddOns"
import { scoreMotorPolicy, motorScoreTone, motorScoreVerdict } from "@shared/motorScore"

type ClientRow = {
  id: string;
  name: string | null;
  policyholder_name: string | null;
  insurer: string | null;
  score: number | null;
  expiry_date: string | null;
  share_token: string | null;
  share_enabled: boolean | null;
  report_data: any | null;
  created_at: string;
  views: number | null;
  policy_identifier: string | null;
  policy_name: string | null;
  filename: string | null;
  pdf_url: string | null;
  insurance_type: string | null;
  extracted_data: any | null;
  customer_id: string | null;
  client_phone: string | null;
  sum_insured: string | number | null;
};

function getDays(expiry_date: string | null): number | null {
  if (!expiry_date) return null;
  return Math.ceil((new Date(expiry_date).getTime() - Date.now()) / (1000 * 60 * 60 * 24));
}

const lifeLike = (type: string | null | undefined) => type === "life" || type === "term";

function NextPremiumBadge({ dateStr, type }: { dateStr: string | null; type?: string | null }) {
  const { t, locale } = useLanguage();
  if (!dateStr) return <span className="text-slate-400 text-sm">—</span>;
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return <span className="text-slate-400 text-sm">—</span>;
  const days = Math.ceil((d.getTime() - Date.now()) / (1000 * 60 * 60 * 24));
  const dateLabel = format(d, "d MMM yyyy", { locale: dateLocale(locale) });
  const sub =
    days < 0 ? { text: lifeLike(type) ? t("common.premium_date_passed") : t("common.overdue"), cls: "text-red-400" }
    : days <= 60 ? { text: t("common.in_days", { days }), cls: days <= 15 ? "text-red-400" : days <= 30 ? "text-amber-500" : "text-slate-400" }
    : null;
  const dateCls = days < 0 || days <= 15 ? "text-red-600" : days <= 30 ? "text-amber-600" : "text-slate-700";
  return (
    <div className="flex flex-col leading-tight">
      <span className={`text-sm font-semibold ${dateCls}`}>{dateLabel}</span>
      {sub && <span className={`text-[11px] ${sub.cls}`}>{sub.text}</span>}
    </div>
  );
}

function ScoreBadge({ score }: { score: number | null }) {
  if (score === null) return <span className="text-slate-400 text-sm">—</span>;
  const cls = score >= 80
    ? "bg-green-100 text-green-700 border-green-200"
    : score >= 60
    ? "bg-amber-100 text-amber-700 border-amber-200"
    : "bg-red-100 text-red-700 border-red-200";
  return (
    <span className={`inline-flex items-center justify-center w-11 h-8 rounded-lg text-sm font-black border ${cls}`}>
      {score}
    </span>
  );
}

/**
 * The motor score, read from the add-on scan on the row rather than the `score`
 * column, so an older row whose column was never written still shows the number
 * its own scan supports. Same helper as the detail page and the customer's copy.
 *
 * Banded by motorScoreTone, NOT by the health thresholds above: a comprehensive
 * policy with no add-ons scores 18 and is an ordinary purchase, so it is grey
 * and not red. Red is reserved for a vehicle that is not covered at all.
 */
const MOTOR_BADGE_CLASS = {
  strong: "bg-green-100 text-green-700 border-green-200",
  core: "bg-amber-100 text-amber-700 border-amber-200",
  basic: "bg-slate-100 text-slate-700 border-slate-200",
  third_party: "bg-red-100 text-red-700 border-red-200",
  unscored: "",
} as const;

function motorScoreOf(extracted: any) {
  if (!extracted || typeof extracted !== "object") return null;
  return scoreMotorPolicy(
    extracted[ADD_ON_FINDINGS_KEY] ?? null,
    typeof extracted.coverage_type === "string" ? extracted.coverage_type : null,
  );
}

function MotorScoreBadge({ extracted }: { extracted: any }) {
  const s = motorScoreOf(extracted);
  // No scan, or too little of it read to publish a number: a dash, the same as
  // any unscored policy. A dash is not a low score and must not look like one.
  if (!s || s.score === null) return <span className="text-slate-500 text-sm">—</span>;
  return (
    <span
      title={motorScoreVerdict(s)}
      className={`inline-flex items-center justify-center w-11 h-8 rounded-lg text-sm font-black border ${MOTOR_BADGE_CLASS[motorScoreTone(s)]}`}
    >
      {s.score}
    </span>
  );
}

function SwitchCell({ shouldSwitch, reportData: rawData }: { shouldSwitch: boolean; reportData: any }) {
  const { t, locale } = useLanguage();
  const reportData = typeof rawData === 'string' ? (() => { try { return JSON.parse(rawData); } catch { return null; } })() : rawData;
  const failures: string[] = reportData?.final_verdict?.key_failure_points ?? [];
  const criticals: { action: string; reason: string }[] = reportData?.recommendations?.critical_actions ?? [];
  const portRec: string = reportData?.recommendations?.should_port_to_better_policy?.recommendation ?? '';
  const portReason: string = reportData?.recommendations?.should_port_to_better_policy?.reason ?? '';
  const hasPainpoints = failures.length > 0 || criticals.length > 0;
  const [pos, setPos] = React.useState<{ top: number; left: number } | null>(null);
  const btnRef = React.useRef<HTMLButtonElement>(null);

  function handleEnter() {
    if (!btnRef.current) return;
    const r = btnRef.current.getBoundingClientRect();
    setPos({ top: r.bottom + 6, left: r.left });
  }

  return (
    <div className="inline-flex items-center gap-1.5">
      {shouldSwitch
        ? <span className="inline-flex items-center gap-1 text-xs font-bold text-red-600 bg-red-50 border border-red-200 px-2.5 py-1 rounded-full">{t("policies.switch")}</span>
        : <span className="inline-flex items-center text-xs font-bold text-emerald-600 bg-emerald-50 border border-emerald-200 px-2.5 py-1 rounded-full">{t("policies.keep")}</span>
      }
      {hasPainpoints && (
        <>
          <button
            ref={btnRef}
            onMouseEnter={handleEnter}
            onMouseLeave={() => setPos(null)}
            className="-m-2 inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-md text-slate-300 hover:text-slate-500 transition-colors"
          >
            <Info size={13} />
          </button>
          {pos && (
            <div
              onMouseLeave={() => setPos(null)}
              style={{ position: 'fixed', top: pos.top, left: pos.left, zIndex: 9999 }}
              className="w-80 rounded-xl border border-slate-100 bg-white shadow-2xl p-4 text-left"
            >
              {locale === 'hi' && (
                <p className="text-xs text-slate-500 mb-2">{t("policies.report_in_english")}</p>
              )}
              {failures.length > 0 && (
                <div className="mb-3">
                  <p className="text-xs font-black uppercase tracking-widest text-slate-400 mb-2">{t("policies.painpoints")}</p>
                  <ul className="space-y-1.5">
                    {failures.slice(0, 3).map((f, i) => (
                      <li key={i} className="text-xs text-slate-700 flex gap-2"><span className="text-red-400 shrink-0 mt-0.5">•</span>{f}</li>
                    ))}
                  </ul>
                </div>
              )}
              {criticals.length > 0 && (
                <div className="mb-3">
                  <p className="text-xs font-black uppercase tracking-widest text-orange-400 mb-2">{t("policies.critical_actions")}</p>
                  <ul className="space-y-1.5">
                    {criticals.slice(0, 2).map((c, i) => (
                      <li key={i} className="text-xs text-slate-700 flex gap-2"><span className="text-orange-400 shrink-0 mt-0.5">⚡</span>{c.action}</li>
                    ))}
                  </ul>
                </div>
              )}
              {portRec && (
                <div className="pt-2.5 border-t border-slate-100">
                  <p className="text-xs font-black uppercase tracking-widest text-slate-400 mb-1">
                    {t("policies.port")} <span className={portRec === 'yes' ? 'text-red-500' : portRec === 'consider' ? 'text-amber-500' : 'text-green-500'}>{portRec.toUpperCase()}</span>
                  </p>
                  {portReason && <p className="text-xs text-slate-500 leading-relaxed line-clamp-2">{portReason}</p>}
                </div>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}

/** "expiring" reads the date in the Next Premium column. */
type FilterTab = "all" | "expiring" | "switch" | "healthy";
/** "expiry" sorts by the Next Premium column's date. */
type SortKey = "expiry" | "score" | "name" | "value" | "cover" | "count";

/** Expiring soon = the Next Premium date within this many days. */
const PREMIUM_DUE_DAYS = 30;

/** Life and term have their own section, /agent/life (life rebuild D1, 2026-11-24). */
const LIFE_LANE = ["life", "term"];

/** "others" is the sidebar's catch-all: everything outside the four types it
 *  names. It is not an `insurance_type` value, only a filter. */
type TypeFilter = "all" | "others" | "lic" | InsuranceType;

const NAMED_TYPES = ["health", "life", "term", "motor"];

/** The URL is the single source of truth for the type filter, so a refresh, a
 *  Back press, or a deep link from the sidebar all land on the same list. */
function normaliseType(raw: string | null): TypeFilter {
  if (!raw || raw === "all") return "all";
  if (raw === "others") return "others";
  if (raw === "lic") return "lic";
  return raw in TYPE_META ? (raw as InsuranceType) : "all";
}

/** Desktop table columns. Score is shown where a score exists (health, and the
 *  motor cover score); Recommendation is a health verdict only. On Others both
 *  columns were a row of dashes, so they are left out. */
function showScoreFor(typeFilter: TypeFilter): boolean {
  return typeFilter === "all" || typeFilter === "health" || typeFilter === "motor";
}

export default function PoliciesNew() {
  const [, setLocation] = useLocation();
  const { t } = useLanguage();
  const [rows, setRows] = useState<ClientRow[]>([]);
  const [loading, setLoading] = useState(true);
  // The spreadsheet writer is fetched on click now, so the button has to be
  // able to say it is working instead of looking dead for a beat.
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [tab, setTab] = useState<FilterTab>("all");
  const search_ = useSearch();
  const urlType = new URLSearchParams(search_).get("type");
  const typeFilter = normaliseType(urlType);
  /** Old links to Policies > Life or Term (sidebar, bookmarks, help pages) land on the Life section. */
  const toLife = urlType === "life" || urlType === "term" ? urlType : null;
  useEffect(() => {
    if (toLife) setLocation(`/agent/life?type=${toLife}`, { replace: true });
  }, [toLife, setLocation]);
  /** Score, Recommendation and the Switch/Healthy tabs are a health verdict. */
  const healthVerdicts = typeFilter === "all" || typeFilter === "health";
  /** Custom date: any From and To, on the Next Premium date. In the URL, see the hook. */
  const dates = useCustomDates();
  /** Writing the filter to the URL rather than to state keeps the sidebar, the
   *  chips and the address bar from disagreeing with each other. */
  const setTypeFilter = useCallback(
    (tk: TypeFilter) => {
      const q = new URLSearchParams();
      if (tk !== "all") q.set("type", tk);
      dates.copyTo(q);
      const qs = q.toString();
      setLocation(LIFE_LANE.includes(tk) ? "/agent/life" : `/agent/policies${qs ? `?${qs}` : ""}`);
    },
    [setLocation, search_] // eslint-disable-line react-hooks/exhaustive-deps
  );
  const [sort, setSort] = useState<SortKey>("expiry");
  /** About the policy's CUSTOMER: "Health policies whose customer has no Term". */
  const [hasType, setHasType] = useState<HasTypeValue>(HAS_TYPE_OFF);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [draftTarget, setDraftTarget] = useState<DraftTarget | null>(null);
  const [customersById, setCustomersById] = useState<Map<string, Customer>>(new Map());
  const shareBaseUrl = typeof window !== "undefined" ? window.location.origin : "";
  const { agent } = useAgent();

  /* "Sold through" (migration 050): only when the server says it is on. Read in its own query,
     so the list above never depends on the broker columns existing. The filter lives in the URL
     with the type, so Back returns to the list as it was. */
  const brokersOn = useBrokerFeature();
  const { list: brokerList } = useBrokerList(brokersOn);
  const [brokerTags, setBrokerTags] = useState<Map<string, BrokerTag> | null>(null);
  const brokerFilter = brokersOn ? new URLSearchParams(search_).get("broker") ?? "" : "";
  const setBrokerFilter = useCallback((v: string) => {
    const q = new URLSearchParams(search_);
    if (v) q.set("broker", v); else q.delete("broker");
    const qs = q.toString();
    setLocation(`/agent/policies${qs ? `?${qs}` : ""}`, { replace: true });
  }, [search_, setLocation]);
  useEffect(() => {
    if (!brokersOn || !agent?.agentId) return;
    let live = true;
    fetchBrokerTags(agent.agentId).then((r) => { if (live) setBrokerTags(r.ok ? r.tags : null); });
    return () => { live = false; };
  }, [brokersOn, agent?.agentId, rows]);
  const brokerMatches = useCallback((id: string) => {
    if (!brokerFilter || !brokerTags) return true;
    const tag = brokerTags.get(id);
    if (brokerFilter === "not_set") return !tag?.sold_via;
    if (brokerFilter === "direct" || brokerFilter === "other") return tag?.sold_via === brokerFilter;
    return tag?.sold_via === "broker" && tag.broker_id === brokerFilter;
  }, [brokerFilter, brokerTags]);
  const brokerOptions = useMemo(() => {
    if (!brokerList || !brokerTags) return [];
    const ids = new Set<string>();
    for (const tag of brokerTags.values()) if (tag.broker_id) ids.add(tag.broker_id);
    return brokerList.brokers.filter((b) => ids.has(b.id)).sort((a, b) => a.name.localeCompare(b.name));
  }, [brokerList, brokerTags]);

  const fetchPolicies = useCallback(async () => {
    if (!agent?.agentId) return;
    setLoading(true);
    setError(null);
    try {
      const data = await fetchAllRows((from, to) =>
        supabase
          .from("clients")
          .select("id, name, policyholder_name, insurer, score, expiry_date, share_token, share_enabled, report_data, created_at, views, policy_identifier, policy_name, filename, pdf_url, insurance_type, extracted_data, customer_id, client_phone, sum_insured")
          .eq("agent_id", agent.agentId!)
          .eq("status", "done")
          .order("created_at", { ascending: false })
          .order("id")
          .range(from, to)
      );
      setRows(data);
      // Customer names for the tag chips — non-fatal if it fails.
      try {
        const customers = await fetchCustomers(agent.agentId);
        setCustomersById(new Map(customers.map(c => [c.id, c])));
      } catch { /* chips just won't render */ }
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : t("common.unknown_error"));
    } finally {
      setLoading(false);
    }
  }, [agent?.agentId]);

  useEffect(() => { fetchPolicies(); }, [fetchPolicies]);

  /* LIC policies (founder, 2026-11-28): read from the agent's LIC sheets, shown in this list
     beside the checked policies. A failed read leaves the list as it was (the LIC page shows
     the error with a retry). */
  const [licRows, setLicRows] = useState<LicRow[]>([]);
  const [licToday, setLicToday] = useState<string>(todayLocalIso());
  // LIC policies not on this month's due list (typed, imported, or on an older sheet): a third kind of
  // row, with no due date and no status (decision D2, critic finding 9).
  const [licSaved, setLicSaved] = useState<LicSavedItem[]>([]);
  /** `again`: a second read never empties the list because one of the two calls failed. */
  const loadLic = useCallback(async (isLive: () => boolean, again = false) => {
    // Read together: a policy that is saved and on an older sheet is one row (founder, 2026-12-22).
    const [ov, sv] = await Promise.allSettled([fetchLicOverview(), fetchSavedPolicies()]);
    if (!isLive()) return;
    const o = ov.status === "fulfilled" ? ov.value : null;
    const s = sv.status === "fulfilled" ? sv.value : null;
    if (again && !(o && s)) return;
    const today = o?.today ?? s?.today ?? todayLocalIso();
    if (o) setLicRows(o.rows ?? []);
    setLicToday(today);
    setLicSaved(licSavedItems(s?.policies ?? [], today, o?.older));
  }, []);
  useEffect(() => {
    let live = true;
    void loadLic(() => live);
    return () => { live = false; };
  }, [loadLic]);

  const licDelete = useLicDelete({
    onGone: (no) => {
      setLicRows(prev => prev.filter(r => r.policyNo !== no));
      setLicSaved(prev => prev.filter(r => r.policyNo !== no));
    },
    onFailed: () => void loadLic(() => true, true),
  });

  async function handleDelete(id: string) {
    if (!agent?.agentId) return;
    setDeletingId(id);
    try {
      // Throws on any failure, so the row only leaves the table once the
      // backend has deleted it (and its stored files).
      await deletePolicyRecord(id, agent.agentId);
      setRows(prev => prev.filter(r => r.id !== id));
      toast({ variant: "success", title: t("policies.deleted_title"), description: t("policies.deleted_desc") });
    } catch (e: unknown) {
      // Re-fetch so the table shows what the database actually holds.
      void fetchPolicies();
      toast({
        variant: "destructive",
        title: t("policies.delete_failed"),
        description: e instanceof Error ? e.message : t("common.try_again_later"),
      });
    } finally {
      setDeletingId(null);
      setConfirmId(null);
    }
  }

  async function handleDownload(row: ClientRow) {
    setDownloadingId(row.id);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) throw new Error(t("common.not_signed_in"));
      const res = await fetch(`${getApiBase()}/api/agent/clients/${row.id}/download-pdf`, {
        headers: { Authorization: `Bearer ${session.access_token}` },
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || t("policies.download_failed"));
      }
      // The endpoint streams the file itself — no storage URL ever reaches the
      // browser — so save the blob client-side.
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = row.filename || "policy.pdf";
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (e: unknown) {
      toast({
        variant: "destructive",
        title: t("policies.download_failed"),
        description: e instanceof Error ? e.message : t("policies.download_failed_desc"),
      });
    } finally {
      setDownloadingId(null);
    }
  }

  // Stats
  // Phones get a purpose-built list rather than the eight-column table.
  // Both views read the same rows, filters and sort.
  const isMobile = useIsMobile()

  /* One date per row, the one the Next Premium column shows. "Expiring soon",
     "Premium due soon" and the default sort all read it, so a tab can never
     disagree with the column beside it. */
  const nextDays = useCallback(
    (r: ClientRow) => getDays(getNextPremiumDate(r.expiry_date, r.extracted_data, r.insurance_type)),
    []
  );
  const inCustom = useCallback(
    (r: ClientRow) => inDays(getNextPremiumDate(r.expiry_date, r.extracted_data, r.insurance_type), dates.range),
    [dates.range]
  );
  /** A paid LIC premium has nothing due, as in Expiring Soon. */
  const licInCustom = useCallback((r: LicRow) => r.status !== "paid" && inDays(r.dueDate, dates.range), [dates.range]);
  const within = (d: number | null, max: number) => d !== null && d >= 0 && d <= max;

  /** The rows of the selected type, before search and tabs. Stats and tab
   *  counts read these. Life and term rows live in the Life section, not here. */
  const typed = useMemo(() => {
    if (typeFilter === "lic") return [];
    if (typeFilter === "others") return rows.filter(r => !NAMED_TYPES.includes(r.insurance_type || "health"));
    if (typeFilter === "all") return rows.filter(r => !LIFE_LANE.includes(r.insurance_type || "health"));
    return rows.filter(r => (r.insurance_type || "health") === typeFilter);
  }, [rows, typeFilter]);

  /** LIC rows of the selected type: shown under All types and under the LIC chip only. */
  const licTyped = useMemo(
    () => (typeFilter === "all" || typeFilter === "lic" ? licRows : []),
    [licRows, typeFilter]
  );
  const licSavedTyped = useMemo(
    () => (typeFilter === "all" || typeFilter === "lic" ? licSaved : []),
    [licSaved, typeFilter]
  );

  const stats = useMemo(() => {
    const expiringSoon = typed.filter(r => within(nextDays(r), PREMIUM_DUE_DAYS)).length;
    /* Scored on WORDING, so health only. A motor score measures how completely
       a vehicle is covered: sweeping a motor 55 into "should switch" would put
       a health judgement on a number that cannot carry one. */
    const isHealthRow = (r: ClientRow) => (r.insurance_type || "health") === "health";
    const shouldSwitch = typed.filter(r => isHealthRow(r) && r.score !== null && r.score < 70).length;
    const healthy = typed.filter(r => isHealthRow(r) && r.score !== null && r.score >= 70).length;
    // LIC rows count in All and in Expiring Soon (premium not paid and due within the window,
    // overdue included); they carry no health verdict, so never in Switch or Healthy.
    const licExpiring = licTyped.filter(r => licIsDueSoon(r, licToday)).length;
    return { total: typed.length + licTyped.length + licSavedTyped.length, expiringSoon: expiringSoon + licExpiring, shouldSwitch, healthy };
  }, [typed, nextDays, licTyped, licSavedTyped, licToday]);

  /* A tab or sort picked in one view may not exist in the next (Should Switch
     has no meaning on Motor). Fall back instead of showing an empty list. */
  const tabKeys: FilterTab[] = healthVerdicts ? ["all", "expiring", "switch", "healthy"] : ["all", "expiring"];
  const activeTab: FilterTab = tabKeys.includes(tab) ? tab : "all";
  const activeSort: SortKey = !showScoreFor(typeFilter) && sort === "score" ? "expiry" : sort;

  /* Per policy: yearly premium and cover, by the same rules as the Customers
     page. Per customer: what they hold across the WHOLE book (life and term
     included), so "does not have Term" is true of the person, not this list.
     A policy tagged to no customer stands alone. */
  const money = useMemo(() => {
    const perPolicy = new Map<string, { premium: number | null; cover: number | null }>();
    const holdings = new Map<string, Record<string, number>>();
    for (const r of rows) {
      const s = buildPortfolioStats([{
        ...r,
        coverage: r.report_data?.coverage_structure ?? null,
        h_premium: r.report_data?.premium ?? null,
      }]);
      perPolicy.set(r.id, { premium: s.totalPremium, cover: s.totalSumInsured });
      if (r.customer_id) {
        const h = holdings.get(r.customer_id) ?? {};
        const ty = r.insurance_type || "health";
        h[ty] = (h[ty] ?? 0) + 1;
        holdings.set(r.customer_id, h);
      }
    }
    const holdingOf = (r: ClientRow): Record<string, number> =>
      (r.customer_id && holdings.get(r.customer_id)) || { [r.insurance_type || "health"]: 1 };
    return { perPolicy, holdingOf };
  }, [rows]);

  // Filtered + sorted
  const filtered = useMemo(() => {
    const q = search.toLowerCase().trim();
    // Numbers are printed with spaces, dashes and slashes ("MH 02 AB 1234"), so
    // they also match with every separator taken out on both sides.
    const squash = (v: unknown) => String(v ?? "").toLowerCase().replace(/[^\p{L}\p{M}\p{N}]/gu, "");
    const qs = squash(q);
    let list = !q ? typed : typed.filter(r => {
      const customer = r.customer_id ? customersById.get(r.customer_id) : undefined;
      const words = [r.policyholder_name, r.name, r.insurer, r.policy_name, customer?.name];
      const numbers = [
        r.policy_identifier, r.extracted_data?.policy_number,
        r.extracted_data?.vehicle_registration_no, r.client_phone, customer?.phone,
      ];
      return words.some(v => (v ?? "").toLowerCase().includes(q)) ||
        numbers.some(v => String(v ?? "").toLowerCase().includes(q) || (qs.length >= 3 && squash(v).includes(qs)));
    });
    if (activeTab === "expiring") list = list.filter(r => within(nextDays(r), PREMIUM_DUE_DAYS));
    if (dates.active) list = list.filter(inCustom);
    // Same rule as the stats above: these two tabs are a health verdict.
    const isHealthRow = (r: ClientRow) => (r.insurance_type || "health") === "health";
    if (activeTab === "switch") list = list.filter(r => isHealthRow(r) && r.score !== null && r.score < 70);
    if (activeTab === "healthy") list = list.filter(r => isHealthRow(r) && r.score !== null && r.score >= 70);

    if (hasType.type) list = list.filter(r => matchesHasType(money.holdingOf(r), hasType));
    if (brokerFilter) list = list.filter(r => brokerMatches(r.id));

    // High to low; a policy with no figure goes to the bottom.
    const desc = (x: number | null | undefined, y: number | null | undefined) =>
      x == null && y == null ? 0 : x == null ? 1 : y == null ? -1 : y - x;
    const count = (r: ClientRow) => Object.values(money.holdingOf(r)).reduce((s, n) => s + n, 0);
    return [...list].sort((a, b) => {
      if (activeSort === "expiry") return (nextDays(a) ?? 99999) - (nextDays(b) ?? 99999);
      if (activeSort === "score") return (a.score ?? 999) - (b.score ?? 999);
      if (activeSort === "value") return desc(money.perPolicy.get(a.id)?.premium, money.perPolicy.get(b.id)?.premium);
      if (activeSort === "cover") return desc(money.perPolicy.get(a.id)?.cover, money.perPolicy.get(b.id)?.cover);
      if (activeSort === "count") return count(b) - count(a);
      return (a.policyholder_name || a.name || "").localeCompare(b.policyholder_name || b.name || "");
    });
  }, [typed, search, activeTab, activeSort, nextDays, customersById, hasType, money, brokerFilter, brokerMatches, dates.active, inCustom]);

  /* The same search, tab, customer filter and sort, applied to the LIC rows. */
  const licFiltered = useMemo(() => {
    const q = search.toLowerCase().trim();
    const qs = q.replace(/[^\p{L}\p{M}\p{N}]/gu, "");
    let list = !q ? licTyped : licTyped.filter(r =>
      [r.holderName, planLabel(r.planNo), "lic"].some(v => v.toLowerCase().includes(q)) ||
      r.policyNo.includes(qs.length >= 3 ? qs : q)
    );
    if (activeTab === "expiring") list = list.filter(r => licIsDueSoon(r, licToday));
    if (dates.active) list = list.filter(licInCustom);
    if (activeTab === "switch" || activeTab === "healthy") list = [];
    // An LIC policy is a life policy, held by a person not yet linked to a customer.
    if (hasType.type) list = list.filter(() => matchesHasType({ life: 1 }, hasType));
    // LIC sheet policies carry no broker: a "sold through" filter leaves them out.
    if (brokerFilter) list = [];
    return list;
  }, [licTyped, search, activeTab, hasType, licToday, brokerFilter, dates.active, licInCustom]);

  /* Saved LIC policies: the same search and filters; never "expiring" (no due date, D2). */
  const licSavedFiltered = useMemo(() => {
    const q = search.toLowerCase().trim();
    const qs = q.replace(/[^\p{L}\p{M}\p{N}]/gu, "");
    let list = !q ? licSavedTyped : licSavedTyped.filter(r =>
      [r.holderName, planLabel(r.planNo), "lic"].some(v => v.toLowerCase().includes(q)) ||
      r.policyNo.includes(qs.length >= 3 ? qs : q)
    );
    if (dates.active || activeTab === "expiring" || activeTab === "switch" || activeTab === "healthy") list = [];
    if (hasType.type) list = list.filter(() => matchesHasType({ life: 1 }, hasType));
    if (brokerFilter) list = [];
    return list;
  }, [licSavedTyped, search, activeTab, hasType, brokerFilter, dates.active]);

  /* One list, one sort: checked policies and LIC policies interleave by the chosen key. */
  type Item = { k: "c"; c: ClientRow } | { k: "l"; l: LicRow } | { k: "s"; s: LicSavedItem };
  const items = useMemo<Item[]>(() => {
    const all: Item[] = [
      ...filtered.map(c => ({ k: "c" as const, c })),
      ...licFiltered.map(l => ({ k: "l" as const, l })),
      ...licSavedFiltered.map(s => ({ k: "s" as const, s })),
    ];
    const key = (it: Item): number | string | null => {
      if (it.k === "c") {
        const r = it.c;
        if (activeSort === "expiry") return nextDays(r) ?? 99999;
        if (activeSort === "score") return r.score ?? 999;
        if (activeSort === "value") return money.perPolicy.get(r.id)?.premium ?? null;
        if (activeSort === "cover") return money.perPolicy.get(r.id)?.cover ?? null;
        if (activeSort === "count") return Object.values(money.holdingOf(r)).reduce((s, n) => s + n, 0);
        return (r.policyholder_name || r.name || "").toLowerCase();
      }
      if (it.k === "s") {
        const r = it.s;
        if (activeSort === "expiry") return 99999;
        if (activeSort === "score") return 999;
        if (activeSort === "value") return r.view.yearly;
        if (activeSort === "cover") return r.view.cover;
        if (activeSort === "count") return 1;
        return r.holderName.toLowerCase();
      }
      const r = it.l;
      if (activeSort === "expiry") return licDays(r, licToday);
      if (activeSort === "score") return 999;
      if (activeSort === "value") return licYearlyPremium(r);
      if (activeSort === "cover") return null;
      if (activeSort === "count") return 1;
      return r.holderName.toLowerCase();
    };
    const highFirst = activeSort === "value" || activeSort === "cover" || activeSort === "count";
    return all
      .map((it, i) => ({ it, i, v: key(it) }))
      .sort((a, b) => {
        if (a.v == null && b.v == null) return a.i - b.i;
        if (a.v == null) return 1;
        if (b.v == null) return -1;
        if (typeof a.v === "string" || typeof b.v === "string") return String(a.v).localeCompare(String(b.v)) || a.i - b.i;
        return (highFirst ? (b.v as number) - (a.v as number) : (a.v as number) - (b.v as number)) || a.i - b.i;
      })
      .map(x => x.it);
  }, [filtered, licFiltered, licSavedFiltered, activeSort, nextDays, money, licToday]);

  const emptyText = search ? t("common.no_results_for", { query: search })
    : (hasType.type || brokerFilter) ? t("policies.no_match_filter")
    : dates.active ? t("dates.none") : t("policies.empty_category");
  const tabs: { key: FilterTab; label: string; count: number }[] = [
    { key: "all", label: t("policies.tab_all"), count: stats.total },
    { key: "expiring", label: t("policies.tab_expiring"), count: stats.expiringSoon },
    ...(healthVerdicts
      ? [
          { key: "switch" as FilterTab, label: t("policies.tab_switch"), count: stats.shouldSwitch },
          { key: "healthy" as FilterTab, label: t("policies.tab_healthy"), count: stats.healthy },
        ]
      : []),
  ];
  const showScore = showScoreFor(typeFilter);
  const showRecommendation = healthVerdicts;
  const colCount = 6 + (showScore ? 1 : 0) + (showRecommendation ? 1 : 0);

  if (toLife) return null;

  return (
    <div className="space-y-6 animate-in fade-in duration-500">

      {/* HEADER */}
      <div className="flex items-center justify-between">
        <h1 className="text-3xl font-bold text-slate-900 font-['Playfair_Display']">{t("policies.title")}</h1>
        <div className="flex items-center gap-4">
          <button
            onClick={async () => {
              setExporting(true)
              try {
                // LIC rows go in too, filtered and sorted exactly as the list shows them.
                const licInOrder = items.filter(i => i.k === "l").map(i => (i as { k: "l"; l: LicRow }).l)
                const savedInOrder = items.filter(i => i.k === "s").map(i => (i as { k: "s"; s: LicSavedItem }).s)
                // Full saved details (sum assured, nominee...) only when there are LIC rows to fill.
                const details = licInOrder.length || savedInOrder.length ? await fetchSavedDetails().catch(() => []) : []
                await exportPoliciesToExcel(filtered.map(r => ({
                  ...r, sum_insured: parseAmount(r.sum_insured),
                  ...(brokersOn && brokerTags ? {
                    sold_through: brokerName(brokerTags.get(r.id), brokerList, t) ?? t("broker.not_set"),
                    broker_ref: brokerTags.get(r.id)?.broker_ref ?? "",
                  } : {}),
                })), typeFilter, licInOrder, savedInOrder, details)
              } catch {
                toast({ title: t("policies.export_failed"), description: t("policies.export_failed_desc"), variant: "destructive" })
              } finally {
                setExporting(false)
              }
            }}
            disabled={loading || exporting || items.length === 0}
            className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm font-semibold text-slate-600 hover:border-[#0D9488] hover:text-[#0D9488] disabled:opacity-50"
          >
            {exporting ? <Loader2 size={14} className="animate-spin" /> : <FileSpreadsheet size={14} />}
            {exporting ? t("policies.preparing") : t("policies.export_excel")}
          </button>
          <button onClick={fetchPolicies} disabled={loading} className="inline-flex min-h-11 shrink-0 items-center gap-1.5 text-sm text-[#0D9488] font-semibold hover:underline disabled:opacity-50">
            <RefreshCw size={14} className={loading ? "animate-spin" : ""} /> {t("common.refresh")}
          </button>
        </div>
      </div>

      {/* POLICIES WITH NO BROKER YET (migration 050) */}
      {brokersOn && (brokerList?.used.not_set ?? 0) > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3">
          <span className="text-base font-semibold text-amber-900">{t("broker.banner", { n: brokerList!.used.not_set })}</span>
          <button type="button" onClick={() => setLocation("/agent/policies/brokers")}
            className="min-h-11 rounded-lg bg-[#0F766E] px-4 text-base font-semibold text-white hover:bg-[#115E59]">
            {t("broker.banner_cta")}
          </button>
        </div>
      )}

      {/* STAT STRIP */}
      {!loading && (
        <div className={`grid ${healthVerdicts ? "grid-cols-3" : "grid-cols-2"} gap-2 sm:gap-4`}>
          <div className="bg-white rounded-xl border border-slate-100 shadow-sm p-3 sm:p-5 min-w-0">
            <p className="text-[11px] sm:text-xs font-bold text-slate-400 uppercase tracking-wide sm:tracking-widest mb-1">{t("policies.stat_total")}</p>
            <p className="text-2xl sm:text-3xl font-extrabold text-slate-800 tabular-nums">{stats.total}</p>
          </div>
          <div className="bg-white rounded-xl border border-amber-100 shadow-sm p-3 sm:p-5 border-l-4 border-l-amber-400 min-w-0">
            <p className="text-[11px] sm:text-xs font-bold text-amber-500 uppercase tracking-wide sm:tracking-widest mb-1">{t("policies.stat_expiring")}</p>
            <p className="text-2xl sm:text-3xl font-extrabold text-amber-600 tabular-nums">{stats.expiringSoon}</p>
          </div>
          {/* Third card: Should Switch, only where a health verdict applies. */}
          {healthVerdicts && (
            <div className="bg-white rounded-xl border border-red-100 shadow-sm p-3 sm:p-5 border-l-4 border-l-red-400 min-w-0">
              <p className="text-[11px] sm:text-xs font-bold uppercase tracking-wide sm:tracking-widest mb-1 text-red-400">
                {t("policies.stat_switch")}
              </p>
              <p className="text-2xl sm:text-3xl font-extrabold tabular-nums text-red-500">{stats.shouldSwitch}</p>
            </div>
          )}
        </div>
      )}

      {error && <InlineErrorState onRetry={fetchPolicies} />}

      {!error && (
        <div className="bg-white rounded-2xl border border-slate-100 shadow-sm overflow-hidden">

          {/* TYPE FILTER */}
          <div className="flex flex-wrap items-center gap-2 px-6 pt-5">
            {(["all", ...(Object.keys(TYPE_META) as InsuranceType[]).filter(k => k !== "term"), "others"] as TypeFilter[]).map(tk => {
              const active = typeFilter === tk;
              const label =
                tk === "all" ? t("common.all_types")
                : tk === "others" ? t("common.others")
                : tk === "life" ? `${TYPE_META.life.emoji} ${t("policies.chip_life_section")}`
                : `${TYPE_META[tk as InsuranceType].emoji} ${tOr(t, `common.type_${tk}`, TYPE_META[tk as InsuranceType].label)}`;
              return (
                <Fragment key={tk}>
                {/* LIC sits just before Others, as in the rail (founder, 2026-11-28): it
                    filters this list to the policies read from LIC's sheets. */}
                {tk === "others" && (
                  <button
                    type="button"
                    onClick={() => setTypeFilter("lic")}
                    className={`inline-flex min-h-10 sm:min-h-0 items-center rounded-full border px-3.5 py-1.5 text-xs font-bold transition-all ${
                      typeFilter === "lic"
                        ? "border-[#0D9488] bg-[#0D9488]/10 text-[#0D9488]"
                        : "border-slate-200 bg-white text-slate-500 hover:border-slate-300 hover:text-slate-700"
                    }`}
                  >
                    {t("layout.type_lic")}
                  </button>
                )}
                <button
                  onClick={() => setTypeFilter(tk)}
                  className={`inline-flex min-h-10 sm:min-h-0 items-center rounded-full border px-3.5 py-1.5 text-xs font-bold transition-all ${
                    active
                      ? "border-[#0D9488] bg-[#0D9488]/10 text-[#0D9488]"
                      : "border-slate-200 bg-white text-slate-500 hover:border-slate-300 hover:text-slate-700"
                  }`}
                >
                  {label}
                </button>
                </Fragment>
              );
            })}
          </div>

          {/* TOOLBAR */}
          <div className="flex flex-col sm:flex-row sm:flex-wrap items-start sm:items-center justify-between gap-3 px-6 pt-4 pb-4 border-b border-slate-50">
            <div className="flex w-full sm:w-auto max-w-full items-center gap-1 overflow-x-auto bg-slate-100 rounded-lg p-1">
              {tabs.map(tb => (
                <button
                  key={tb.key}
                  onClick={() => {
                    // Expiring Soon is a period of its own, so it replaces the picked dates.
                    if (tb.key === "expiring" && dates.on) dates.close();
                    setTab(tb.key);
                  }}
                  className={`flex flex-none min-h-10 sm:min-h-0 items-center gap-1.5 whitespace-nowrap px-3 py-1.5 rounded-md text-xs font-bold transition-all ${
                    activeTab === tb.key ? "bg-white text-slate-900 shadow-sm" : "text-slate-500 hover:text-slate-700"
                  }`}
                >
                  {tb.label}
                  <span className={`rounded-full px-1.5 py-0.5 text-xs font-black ${activeTab === tb.key ? "bg-slate-100 text-slate-600" : "text-slate-400"}`}>
                    {tb.count}
                  </span>
                </button>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
              <CustomDateButton on={dates.on} onClick={() => {
                if (dates.on) { dates.close(); return; }
                if (activeTab === "expiring") setTab("all");
                dates.open();
              }} />
              <input
                type="search"
                placeholder={t("policies.search_placeholder")}
                value={search}
                onChange={e => setSearch(e.target.value)}
                className="order-first min-w-0 basis-full sm:order-none sm:basis-auto sm:w-56 rounded-lg border border-slate-200 px-3 py-2 sm:py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#0D9488]/30"
              />
              <select
                value={activeSort}
                onChange={e => setSort(e.target.value as SortKey)}
                className="min-w-0 shrink-0 rounded-lg border border-slate-200 px-2 sm:px-3 py-2 sm:py-1.5 text-sm text-slate-600 focus:outline-none focus:ring-2 focus:ring-[#0D9488]/30"
              >
                <option value="expiry">{t("policies.sort_expiry")}</option>
                {showScore && <option value="score">{t("policies.sort_score")}</option>}
                <option value="name">{t("policies.sort_name")}</option>
                <option value="value">{t("policies.sort_value")}</option>
                <option value="cover">{t("policies.sort_cover")}</option>
                <option value="count">{t("policies.sort_count")}</option>
              </select>
            </div>
          </div>

          {dates.on && (
            <div className="px-6 py-4 border-b border-slate-50">
              <CustomDateFilter range={dates.range} onChange={dates.set} label={t("dates.next_premium")} note={t("dates.no_date_note")} />
            </div>
          )}

          {/* CUSTOMER HAS / DOES NOT HAVE */}
          <div className="px-6 py-3 border-b border-slate-50">
            <HasTypeFilter value={hasType} onChange={setHasType} label={t("policies.filter_customer")} />
            {brokersOn && brokerTags && (
              <label className="mt-3 flex flex-wrap items-center gap-2 text-sm font-semibold text-slate-700">
                {t("broker.filter_label")}
                <select value={brokerFilter} onChange={(e) => setBrokerFilter(e.target.value)}
                  className="min-h-11 min-w-0 max-w-full rounded-lg border border-slate-200 px-3 text-sm text-slate-700 focus:outline-none focus:ring-2 focus:ring-[#0D9488]/30">
                  <option value="">{t("broker.filter_all")}</option>
                  <option value="not_set">{t("broker.not_set")}</option>
                  <option value="direct">{t("broker.direct")}</option>
                  <option value="other">{t("broker.other")}</option>
                  {brokerOptions.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                </select>
              </label>
            )}
          </div>

          {/* TABLE (md and up) / LIST (phones) */}
          {isMobile ? (
            <div className="p-3">
              {(loading || filtered.length > 0 || (licFiltered.length === 0 && licSavedFiltered.length === 0)) && <PoliciesMobileList
                rows={filtered}
                loading={loading}
                emptyText={emptyText}
                onOpen={(id) => setLocation(`/agent/policies/${id}`)}
                soldThrough={brokersOn && brokerTags ? (id) => brokerName(brokerTags.get(id), brokerList, t) : undefined}
              />}
              <LicMobileCards
                rows={items.filter(i => i.k === "l").map(i => (i as { k: "l"; l: LicRow }).l)}
                advisor={agent?.name ?? null}
                onOpen={(no) => setLocation(`/agent/lic/policy/${no}`)}
              />
              <LicSavedMobileCards
                rows={items.filter(i => i.k === "s").map(i => (i as { k: "s"; s: LicSavedItem }).s)}
                onOpen={(no) => setLocation(`/agent/lic/policy/${no}`)}
              />
            </div>
          ) : (
          <div className="overflow-x-auto">
            <table className="table-cards w-full text-sm">
              <thead className="bg-slate-50/60 text-xs text-slate-400 uppercase tracking-wider font-semibold border-b border-slate-100">
                <tr>
                  <th className="px-6 py-3.5 text-left">{t("policies.col_customer")}</th>
                  <th className="px-6 py-3.5 text-left">{t("policies.col_type")}</th>
                  <th className="px-6 py-3.5 text-left">{t("policies.col_insurer")}</th>
                  <th className="px-6 py-3.5 text-left">{t("policies.col_next_premium")}</th>
                  {showScore && <th className="px-6 py-3.5 text-left">{t("policies.col_score")}</th>}
                  {showRecommendation && <th className="px-6 py-3.5 text-left">{t("policies.col_recommendation")}</th>}
                  <th className="px-6 py-3.5 text-left">{t("policies.col_views")}</th>
                  <th className="px-6 py-3.5 text-right">{t("policies.col_actions")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-50">
                {loading && (
                  <>
                    {[1,2,3,4,5].map(i => (
                      <tr key={i}>
                        {Array.from({ length: colCount }, (_, j) => j).map(j => (
                          <td key={j} className="px-6 py-4"><div className="h-5 bg-slate-100 animate-pulse rounded-md w-3/4" /></td>
                        ))}
                      </tr>
                    ))}
                  </>
                )}
                {!loading && items.length === 0 && (
                  <tr>
                    <td colSpan={colCount} className="px-6 py-16 text-center text-slate-400 italic">
                      {emptyText}
                    </td>
                  </tr>
                )}
                {!loading && items.map(it => {
                  if (it.k === "s") {
                    return (
                      <LicSavedTableRow
                        key={`lic-saved-${it.s.policyNo}`}
                        r={it.s}
                        del={licDelete}
                        showScore={showScore}
                        showRecommendation={showRecommendation}
                        onOpen={() => setLocation(`/agent/lic/policy/${it.s.policyNo}`)}
                      />
                    );
                  }
                  if (it.k === "l") {
                    return (
                      <LicTableRow
                        key={`lic-${it.l.policyNo}-${it.l.fup}`}
                        r={it.l}
                        del={licDelete}
                        showScore={showScore}
                        showRecommendation={showRecommendation}
                        advisor={agent?.name ?? null}
                        onOpen={() => setLocation(`/agent/lic/policy/${it.l.policyNo}`)}
                      />
                    );
                  }
                  const p = it.c;
                  const npDate = getNextPremiumDate(p.expiry_date, p.extracted_data, p.insurance_type);
                  const shouldSwitch = p.score !== null && p.score < 70;
                  const shareUrl = p.share_token && canOpenShare(p) ? `${shareBaseUrl}/shared/report/${p.share_token}` : null;
                  const views = p.views ?? 0;
                  const isHealth = (p.insurance_type || "health") === "health";
                  const isMotor = p.insurance_type === "motor";

                  return (
                    <tr
                      key={p.id}
                      className="hover:bg-slate-50/60 transition-colors cursor-pointer group"
                      onClick={() => setLocation(`/agent/policies/${p.id}`)}
                    >
                      <td className="px-6 py-4" data-label={t("policies.col_customer")} data-cell="title">
                        <div className="font-semibold text-slate-800">{p.policyholder_name || p.name || "—"}</div>
                        {(p.policy_identifier || p.policy_name) && (
                          <div className="text-[11px] text-slate-400 font-medium mt-0.5">
                            {p.policy_identifier || p.policy_name}
                          </div>
                        )}
                        {p.customer_id && customersById.has(p.customer_id) && (
                          <button
                            onClick={e => { e.stopPropagation(); setLocation(`/agent/customers/${p.customer_id}`); }}
                            className="mt-1 inline-flex items-center gap-1 rounded-full bg-teal-50 border border-teal-100 px-2 py-0.5 text-xs font-bold text-teal-700 hover:bg-teal-100 transition-colors"
                          >
                            👤 {customersById.get(p.customer_id)!.name}
                          </button>
                        )}
                      </td>
                      <td className="px-6 py-4" data-label={t("policies.col_type")}>
                        <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 text-slate-600 px-2.5 py-0.5 text-xs font-bold uppercase tracking-wider">
                          {TYPE_META[(p.insurance_type || "health") as InsuranceType]?.emoji} {tOr(t, `common.type_${p.insurance_type || "health"}`, typeLabel(p.insurance_type))}
                        </span>
                      </td>
                      <td className="px-6 py-4 text-slate-500" data-label={t("policies.col_insurer")}>
                        {p.insurer || "—"}
                        {brokersOn && brokerTags?.get(p.id)?.sold_via && (
                          <div className="mt-0.5 text-xs font-medium text-slate-500">{t("broker.sold_through")}: {brokerName(brokerTags.get(p.id), brokerList, t)}</div>
                        )}
                      </td>
                      <td className="px-6 py-4" data-label={t("policies.col_next_premium")}><NextPremiumBadge dateStr={npDate} type={p.insurance_type} /></td>
                      {showScore && <td className="px-6 py-4" data-label={t("policies.col_score")}>{isHealth ? <ScoreBadge score={p.score} /> : isMotor ? <MotorScoreBadge extracted={p.extracted_data} /> : <span className="text-slate-300 text-sm">—</span>}</td>}
                      {showRecommendation && (
                        <td className="px-6 py-4" data-label={t("policies.col_recommendation")} onClick={e => e.stopPropagation()}>
                          {isHealth ? <SwitchCell shouldSwitch={shouldSwitch} reportData={p.report_data} /> : <span className="text-slate-300 text-sm">—</span>}
                        </td>
                      )}
                      <td className="px-6 py-4" data-label={t("policies.col_views")}>
                        {views === 0 ? (
                          <span className="text-xs text-slate-400">{t("policies.not_viewed")}</span>
                        ) : (
                          <TooltipProvider>
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <span className="inline-flex items-center rounded-full bg-teal-50 text-teal-700 border border-teal-100 px-2.5 py-0.5 text-xs font-black uppercase tracking-widest cursor-default">
                                  {t("policies.views_count", { count: views })}
                                </span>
                              </TooltipTrigger>
                              <TooltipContent>
                                {t(views === 1 ? "policies.viewed_times_one" : "policies.viewed_times_many", { count: views })}
                              </TooltipContent>
                            </Tooltip>
                          </TooltipProvider>
                        )}
                      </td>
                      <td className="px-6 py-4" data-label={t("policies.col_actions")} data-cell="actions" onClick={e => e.stopPropagation()}>
                        <div className="flex items-center justify-end gap-1 max-md:w-full max-md:justify-start">

                          {/* Draft AI WhatsApp message */}
                          <TooltipProvider>
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <button
                                  onClick={() => {
                                    const rd = typeof p.report_data === "string"
                                      ? (() => { try { return JSON.parse(p.report_data); } catch { return null; } })()
                                      : p.report_data;
                                    const weak = rd?.final_verdict?.key_failure_points?.[0] ?? null;
                                    setDraftTarget({
                                      type: "client",
                                      id: p.id,
                                      name: p.policyholder_name || p.name,
                                      phone: p.client_phone,
                                      insurer: p.insurer,
                                      renewalDate: npDate,
                                      weakPoint: weak,
                                    });
                                  }}
                                  className="inline-flex h-10 w-10 md:h-9 md:w-9 items-center justify-center p-1.5 rounded text-slate-500 hover:text-[#0D9488] hover:bg-teal-50 transition-colors"
                                >
                                  <Sparkles className="w-4 h-4" />
                                </button>
                              </TooltipTrigger>
                              <TooltipContent>{t("policies.draft_whatsapp")}</TooltipContent>
                            </Tooltip>
                          </TooltipProvider>

                          {/* Open detail */}
                          <TooltipProvider>
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <button
                                  onClick={() => window.open(`/agent/policies/${p.id}`, "_blank")}
                                  className="inline-flex h-10 w-10 md:h-9 md:w-9 items-center justify-center p-1.5 rounded text-slate-500 hover:text-[#0D9488] hover:bg-teal-50 transition-colors"
                                >
                                  <ExternalLink className="w-4 h-4" />
                                </button>
                              </TooltipTrigger>
                              <TooltipContent>{t("policies.open_report")}</TooltipContent>
                            </Tooltip>
                          </TooltipProvider>

                          {/* Download PDF */}
                          <TooltipProvider>
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <button
                                  onClick={() => handleDownload(p)}
                                  disabled={!p.pdf_url || downloadingId === p.id}
                                  className="inline-flex h-10 w-10 md:h-9 md:w-9 items-center justify-center p-1.5 rounded text-slate-500 hover:text-[#0D9488] hover:bg-teal-50 transition-colors disabled:opacity-30 disabled:cursor-not-allowed"
                                >
                                  {downloadingId === p.id
                                    ? <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                    : <Download className="w-4 h-4" />
                                  }
                                </button>
                              </TooltipTrigger>
                              <TooltipContent>{p.pdf_url ? t("policies.download_pdf") : t("policies.no_pdf")}</TooltipContent>
                            </Tooltip>
                          </TooltipProvider>

                          {/* Share */}
                          <ShareLinkPopover
                            shareUrl={shareUrl}
                            shareEnabled={p.share_enabled === true}
                            disabled={!shareUrl}
                            onToggle={async (enabled) => {
                              const { data: { session } } = await supabase.auth.getSession();
                              if (!session) throw new Error(t("common.not_signed_in"));
                              const res = await fetch(`${getApiBase()}/api/agent/clients/${p.id}/share/toggle`, {
                                method: "POST",
                                headers: {
                                  Authorization: `Bearer ${session.access_token}`,
                                  "Content-Type": "application/json",
                                },
                                body: JSON.stringify({ enabled }),
                              });
                              if (!res.ok) throw new Error(t("common.request_failed"));
                              setRows(prev => prev.map(x => x.id === p.id ? { ...x, share_enabled: enabled } : x));
                            }}
                          />

                          {/* Delete */}
                          {confirmId === p.id ? (
                            <div className="flex items-center gap-1">
                              <button
                                onClick={() => handleDelete(p.id)}
                                disabled={deletingId === p.id}
                                className="text-xs font-black uppercase tracking-wider text-white bg-red-500 hover:bg-red-600 px-2 py-1 rounded transition-colors disabled:opacity-50"
                              >
                                {deletingId === p.id ? "…" : t("common.delete")}
                              </button>
                              <button
                                onClick={() => setConfirmId(null)}
                                className="text-xs font-black uppercase tracking-wider text-slate-400 hover:text-slate-600 px-1.5 py-1 rounded"
                              >
                                {t("common.cancel")}
                              </button>
                            </div>
                          ) : (
                            <button
                              onClick={() => setConfirmId(p.id)}
                              aria-label={t("policies.delete_policy")}
                              className="inline-flex h-10 w-10 md:h-9 md:w-9 items-center justify-center p-1.5 rounded text-slate-500 hover:text-red-600 hover:bg-red-50 transition-colors"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          )}

          {!loading && filtered.length > 0 && (
            <div className="px-6 py-3 border-t border-slate-50 text-xs text-slate-400">
              {t("policies.showing", { shown: filtered.length, total: rows.length })}
            </div>
          )}
        </div>
      )}

      <DraftMessageDialog
        target={draftTarget}
        open={!!draftTarget}
        onClose={() => setDraftTarget(null)}
      />
      {licDelete.dialog}
    </div>
  );
}
