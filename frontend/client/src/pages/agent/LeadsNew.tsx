import { useCallback, useEffect, useMemo, useState } from "react";
import { useLocation } from "wouter";
import { Bell, FileText, Loader2, MessageCircle, Phone, Plus, RefreshCw, Target, X } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";

import { useAgent } from "@/context/AgentContext";
import { InlineErrorState } from "@/components/agent/InlineErrorState";
import { DraftMessageDialog } from "@/components/agent/DraftMessageDialog";
import type { DraftTarget } from "@/lib/draftMessage";
import { LeadRenewals } from "@/pages/agent/LeadRenewals";
import { fetchDueLeadPolicies, daysUntilDue } from "@/lib/leadPolicies";
import { toast } from "@/hooks/use-toast";
import { formatAmount } from "@/lib/customers";
import {
  createLead,
  fetchLeads,
  isFollowUpDue,
  isOpen,
  LEAD_SOURCES,
  LEAD_STATUS_META,
  LEAD_STATUSES,
  setLeadStatus,
  sourceContext,
  telHref,
  waHref,
  type Lead,
  type LeadStatus,
} from "@/lib/leads";
import { format } from "date-fns";
import { useLanguage } from "@/i18n/LanguageContext";
import { dateLocale } from "@/i18n";
import { fetchLeadRequests, type LeadRequest } from "@/lib/leadRequests";
import { statusLabel, sourceLabel, interestLabel } from "@/lib/leadLabels";
import { InterestPicker } from "@/components/agent/InterestPicker";
import { EASE } from "@/components/motion";

type DraftState = {
  name: string;
  phone: string;
  city: string;
  source: string;
  insurance_interest: string;
  expected_value: string;
  next_follow_up: string;
  notes: string;
};
const EMPTY_DRAFT: DraftState = {
  name: "", phone: "", city: "", source: "", insurance_interest: "",
  expected_value: "", next_follow_up: "", notes: "",
};

type Filter = "all" | "open" | LeadStatus;

/** Above this many cards the list swaps at once: measuring every card is slow on a phone. */
const MAX_ANIMATED_CARDS = 60;

export default function LeadsNew() {
  const [, setLocation] = useLocation();
  const { agent } = useAgent();
  const { t } = useLanguage();
  const [leads, setLeads] = useState<Lead[]>([]);
  /** What people who asked through IndSure said, by lead id. */
  const [requests, setRequests] = useState<Map<string, LeadRequest>>(new Map());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<Filter>("open");
  const [createOpen, setCreateOpen] = useState(false);
  const [draft, setDraft] = useState<DraftState>(EMPTY_DRAFT);
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [draftTarget, setDraftTarget] = useState<DraftTarget | null>(null);
  const [view, setView] = useState<"pipeline" | "renewals">("pipeline");
  const [dueCount, setDueCount] = useState(0);
  const reduced = useReducedMotion();
  // Goes up only when a stage change takes a lead out of the list: the one time cards may slide.
  const [moves, setMoves] = useState(0);
  // True until the first fade from the loading blocks has played.
  const [firstPaint, setFirstPaint] = useState(true);

  const load = useCallback(async () => {
    if (!agent?.agentId) return;
    setLoading(true);
    setError(null);
    // Only adds to the cards, so it can never stop the list opening.
    fetchLeadRequests().then(setRequests).catch(() => {});
    try {
      setLeads(await fetchLeads(agent.agentId));
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : t("common.unknown_error"));
    } finally {
      setLoading(false);
    }
  }, [agent?.agentId]);

  useEffect(() => { void load(); }, [load]);

  // Count of lead policies due within 30 days — for the Renewals tab badge.
  useEffect(() => {
    if (!agent?.agentId) return;
    fetchDueLeadPolicies(agent.agentId)
      .then((rows) => setDueCount(rows.filter((r) => { const d = daysUntilDue(r.due_date); return d !== null && d <= 30; }).length))
      .catch(() => {});
  }, [agent?.agentId]);

  const dueToday = useMemo(() => leads.filter(isFollowUpDue), [leads]);
  const openCount = useMemo(() => leads.filter(isOpen).length, [leads]);

  const counts = useMemo(() => {
    const c: Record<string, number> = { all: leads.length, open: openCount };
    for (const s of LEAD_STATUSES) c[s] = 0;
    for (const l of leads) c[l.status] = (c[l.status] ?? 0) + 1;
    return c;
  }, [leads, openCount]);

  const filtered = useMemo(() => {
    const q = search.toLowerCase().trim();
    return leads.filter((l) => {
      if (filter === "open" && !isOpen(l)) return false;
      if (filter !== "all" && filter !== "open" && l.status !== filter) return false;
      if (!q) return true;
      return (
        l.name.toLowerCase().includes(q) ||
        (l.phone ?? "").toLowerCase().includes(q) ||
        (l.city ?? "").toLowerCase().includes(q) ||
        (l.insurance_interest ?? "").toLowerCase().includes(q) ||
        (l.source ?? "").toLowerCase().includes(q)
      );
    });
  }, [leads, search, filter]);

  async function handleCreate() {
    if (!agent?.agentId) {
      toast({ variant: "destructive", title: t("customers.still_loading"), description: t("customers.still_loading_desc") });
      return;
    }
    if (!draft.name.trim()) {
      toast({ variant: "destructive", title: t("leads.please_name") });
      return;
    }
    setSaving(true);
    try {
      const created = await createLead(agent.agentId, draft);
      toast({ variant: "success", title: t("leads.added") });
      setDraft(EMPTY_DRAFT);
      setCreateOpen(false);
      setLeads((prev) => [created, ...prev]);
    } catch (e: unknown) {
      toast({ variant: "destructive", title: t("leads.add_failed"), description: e instanceof Error ? e.message : undefined });
    } finally {
      setSaving(false);
    }
  }

  async function quickStatus(lead: Lead, status: LeadStatus) {
    setBusyId(lead.id);
    try {
      await setLeadStatus(lead.id, status);
      setLeads((prev) => prev.map((l) => (l.id === lead.id ? { ...l, status } : l)));
      const leaves = filter === "open" ? !isOpen({ ...lead, status }) : filter !== "all" && filter !== status;
      if (leaves) setMoves((n) => n + 1);
    } catch (e: unknown) {
      toast({ variant: "destructive", title: t("leads.update_failed"), description: e instanceof Error ? e.message : undefined });
    } finally {
      setBusyId(null);
    }
  }

  const leadCard = (l: Lead) => (
    <LeadCard
      key={l.id}
      lead={l}
      request={requests.get(l.id)}
      busy={busyId === l.id}
      onOpen={() => setLocation(`/agent/leads/${l.id}`)}
      onStatus={(s) => quickStatus(l, s)}
      onDraft={() => setDraftTarget({ type: "lead", id: l.id, name: l.name, phone: l.phone, interest: l.insurance_interest })}
    />
  );

  return (
    <div className="space-y-6 animate-in fade-in duration-500">

      {/* HEADER */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-3xl font-bold text-slate-900 font-['Playfair_Display']">{t("leads.title")}</h1>
          <p className="text-sm text-slate-500 mt-1">{t("leads.subtitle")}</p>
        </div>
        <div className="flex items-center gap-4">
          {/* Adding is paid on the limited Free plan (2026-11-02); the list stays readable. */}
          {!agent?.limitedFree && <button
            onClick={() => { setView("pipeline"); setCreateOpen((v) => !v); }}
            className="flex items-center gap-2 rounded-xl bg-[#0D9488] px-5 py-3 text-base font-bold text-white hover:bg-[#0f766e] shadow-sm"
          >
            {createOpen ? <X size={18} /> : <Plus size={18} />} {createOpen ? t("common.cancel") : t("leads.add")}
          </button>}
          <button onClick={load} disabled={loading} className="inline-flex min-h-11 shrink-0 items-center gap-1.5 text-sm text-[#0D9488] font-semibold hover:underline disabled:opacity-50">
            <RefreshCw size={16} className={loading ? "animate-spin" : ""} /> {t("common.refresh")}
          </button>
        </div>
      </div>

      {/* TABS: Pipeline vs Renewals */}
      <div className="flex max-w-full items-center gap-1 overflow-x-auto rounded-xl bg-slate-100 p-1 w-fit">
        {([["pipeline", t("leads.tab_pipeline")], ["renewals", t("leads.tab_renewals")]] as const).map(([key, label]) => {
          const active = view === key;
          return (
            <button
              key={key}
              onClick={() => setView(key)}
              className={[
                "inline-flex min-h-11 shrink-0 items-center gap-2 rounded-lg px-4 py-2 text-sm font-bold transition-colors",
                active ? "bg-white text-[#0D9488] shadow-sm" : "text-slate-500 hover:text-slate-700",
              ].join(" ")}
            >
              {label}
              {key === "renewals" && dueCount > 0 && (
                <span className="inline-flex items-center justify-center rounded-full bg-amber-500 text-white text-[11px] font-black px-1.5 min-w-[20px] h-5">{dueCount}</span>
              )}
            </button>
          );
        })}
      </div>

      {view === "renewals" ? (
        <LeadRenewals embedded />
      ) : (
      <>
      {/* CREATE FORM */}
      {createOpen && (
        <div className="bg-white rounded-2xl border border-slate-100 shadow-sm p-6">
          <p className="text-xs font-black uppercase tracking-widest text-slate-400 mb-4">{t("leads.new_lead")}</p>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <Labeled label={t("leads.f_name")}>
              <input value={draft.name} onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))} placeholder={t("leads.ph_full_name")} className={inputCls} />
            </Labeled>
            <Labeled label={t("leads.f_phone")}>
              <input value={draft.phone} onChange={(e) => setDraft((d) => ({ ...d, phone: e.target.value }))} placeholder={t("leads.ph_phone")} inputMode="tel" className={inputCls} />
            </Labeled>
            <Labeled label={t("leads.f_city")}>
              <input value={draft.city} onChange={(e) => setDraft((d) => ({ ...d, city: e.target.value }))} placeholder={t("leads.f_city")} className={inputCls} />
            </Labeled>
            <InterestPicker value={draft.insurance_interest} onChange={(v) => setDraft((d) => ({ ...d, insurance_interest: v }))} />
            <Labeled label={t("leads.f_source")}>
              <select value={draft.source} onChange={(e) => setDraft((d) => ({ ...d, source: e.target.value }))} className={inputCls}>
                <option value="">{t("leads.select")}</option>
                {LEAD_SOURCES.map((o) => <option key={o} value={o}>{sourceLabel(t, o)}</option>)}
              </select>
            </Labeled>
            <Labeled label={t("leads.f_premium")}>
              <input value={draft.expected_value} onChange={(e) => setDraft((d) => ({ ...d, expected_value: e.target.value }))} placeholder={t("leads.ph_premium")} inputMode="numeric" className={inputCls} />
            </Labeled>
            <Labeled label={t("leads.f_follow_up")}>
              <input type="date" value={draft.next_follow_up} onChange={(e) => setDraft((d) => ({ ...d, next_follow_up: e.target.value }))} className={inputCls} />
            </Labeled>
            <Labeled label={t("leads.f_notes")} className="sm:col-span-2">
              <input value={draft.notes} onChange={(e) => setDraft((d) => ({ ...d, notes: e.target.value }))} placeholder={t("leads.ph_notes")} className={inputCls} />
            </Labeled>
          </div>
          <button
            onClick={handleCreate}
            disabled={saving || !draft.name.trim()}
            className="mt-5 flex items-center gap-2 rounded-xl bg-[#0D9488] px-6 py-3 text-base font-bold text-white hover:bg-[#0f766e] disabled:opacity-50"
          >
            {saving && <Loader2 size={16} className="animate-spin" />} {t("leads.save")}
          </button>
        </div>
      )}

      {error && <InlineErrorState onRetry={load} />}

      {!error && (
        <>
          {/* FOLLOW UP TODAY */}
          {dueToday.length > 0 && (
            <div className="bg-amber-50 border border-amber-200 rounded-2xl p-5">
              <div className="flex items-center gap-2 mb-3">
                <Bell className="h-5 w-5 text-amber-600" />
                <h2 className="text-lg font-bold text-amber-800">{t("leads.call_today", { count: dueToday.length })}</h2>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {dueToday.map((l) => (
                  <div key={l.id} className="bg-white rounded-xl border border-amber-200 p-4 flex items-center justify-between gap-3">
                    <button onClick={() => setLocation(`/agent/leads/${l.id}`)} className="text-left min-w-0">
                      <div className="font-bold text-slate-800 truncate">{l.name}</div>
                      <div className="text-xs text-slate-500 truncate">{l.insurance_interest ? interestLabel(t, l.insurance_interest) : t("leads.policy")} · {l.city || "—"}</div>
                    </button>
                    <ContactButtons phone={l.phone} name={l.name} compact />
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* FILTER CHIPS */}
          <div className="flex flex-wrap items-center gap-2">
            <FilterChip active={filter === "open"} onClick={() => setFilter("open")} label={t("leads.filter_open")} count={counts.open} />
            {LEAD_STATUSES.map((s) => (
              <FilterChip key={s} active={filter === s} onClick={() => setFilter(s)} label={statusLabel(t, s)} count={counts[s]} dot={LEAD_STATUS_META[s].dot} />
            ))}
            <FilterChip active={filter === "all"} onClick={() => setFilter("all")} label={t("leads.filter_all")} count={counts.all} />
            <input
              type="search"
              placeholder={t("leads.search")}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="ml-auto w-64 rounded-lg border border-slate-200 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#0D9488]/30"
            />
          </div>

          {/* LEAD CARDS */}
          {loading ? (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {[1, 2, 3].map((i) => <div key={i} className="h-44 rounded-2xl bg-slate-100 animate-pulse" />)}
            </div>
          ) : (
            <div className={firstPaint ? "content-in" : undefined} onAnimationEnd={() => setFirstPaint(false)}>
              {filtered.length === 0 ? (
                <div className="bg-white rounded-2xl border border-slate-100 shadow-sm py-16 text-center text-slate-400">
                  <Target className="mx-auto mb-3 h-9 w-9 text-slate-200" />
                  {search
                    ? <span className="italic">{t("leads.no_match", { query: search })}</span>
                    : <span className="italic">{t("leads.empty")}</span>}
                </div>
              ) : (
                <div className="relative grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  {reduced || search || filtered.length > MAX_ANIMATED_CARDS ? filtered.map(leadCard) : (
                    // Keyed by filter, so changing it swaps the list at once. No animation while searching: every letter typed would rebuild the cards.
                    <AnimatePresence key={filter} mode="popLayout" initial={false}>
                      {filtered.map((l) => (
                        <motion.div
                          key={l.id}
                          layout="position"
                          layoutDependency={moves}
                          exit={{ opacity: 0, scale: 0.96, pointerEvents: "none" }}
                          transition={{ duration: 0.22, ease: EASE }}
                          className="grid grid-cols-1"
                        >
                          {leadCard(l)}
                        </motion.div>
                      ))}
                    </AnimatePresence>
                  )}
                </div>
              )}
            </div>
          )}
        </>
      )}

      <DraftMessageDialog
        target={draftTarget}
        open={!!draftTarget}
        onClose={() => setDraftTarget(null)}
      />
      </>
      )}
    </div>
  );
}

/* ── Sub-components ─────────────────────────────────────────────────────── */

const inputCls = "w-full rounded-lg border border-slate-200 px-3 py-2.5 text-base focus:outline-none focus:ring-2 focus:ring-[#0D9488]/30";

function Labeled({ label, children, className = "" }: { label: string; children: React.ReactNode; className?: string }) {
  return (
    <label className={`flex flex-col gap-1.5 ${className}`}>
      <span className="text-xs font-bold text-slate-500">{label}</span>
      {children}
    </label>
  );
}

function FilterChip({ active, onClick, label, count, dot }: { active: boolean; onClick: () => void; label: string; count: number; dot?: string }) {
  return (
    <button
      onClick={onClick}
      className={[
        "inline-flex min-h-10 items-center gap-1.5 rounded-full px-3.5 py-1.5 text-sm font-semibold border transition-colors",
        active ? "bg-[#0D9488] text-white border-[#0D9488]" : "bg-white text-slate-600 border-slate-200 hover:border-[#0D9488]/40",
      ].join(" ")}
    >
      {dot && <span className={`h-2 w-2 rounded-full ${active ? "bg-white" : dot}`} />}
      {label}
      <span className={`text-xs font-bold ${active ? "text-white/80" : "text-slate-400"}`}>{count}</span>
    </button>
  );
}

function ContactButtons({ phone, name, compact = false }: { phone: string | null; name: string; compact?: boolean }) {
  const { t } = useLanguage();
  const tel = telHref(phone);
  const wa = waHref(phone, `Hello ${name.split(" ")[0]}, `);
  const size = compact ? "h-10 w-10" : "h-11 flex-1";
  return (
    <div className={`flex items-center gap-2 ${compact ? "" : "w-full"}`} onClick={(e) => e.stopPropagation()}>
      <a
        href={wa ?? undefined}
        target="_blank"
        rel="noopener noreferrer"
        aria-disabled={!wa}
        className={`${size} inline-flex items-center justify-center gap-2 rounded-xl bg-[#25D366] text-white font-bold text-sm hover:brightness-95 ${!wa ? "opacity-40 pointer-events-none" : ""}`}
        title={t("leads.whatsapp")}
      >
        <MessageCircle className="h-5 w-5" /> {!compact && t("leads.whatsapp")}
      </a>
      <a
        href={tel ?? undefined}
        aria-disabled={!tel}
        className={`${size} inline-flex items-center justify-center gap-2 rounded-xl bg-slate-800 text-white font-bold text-sm hover:bg-slate-900 ${!tel ? "opacity-40 pointer-events-none" : ""}`}
        title={t("leads.call")}
      >
        <Phone className="h-5 w-5" /> {!compact && t("leads.call")}
      </a>
    </div>
  );
}

function LeadCard({ lead, request, busy, onOpen, onStatus, onDraft }: { lead: Lead; request?: LeadRequest; busy: boolean; onOpen: () => void; onStatus: (s: LeadStatus) => void; onDraft: () => void }) {
  const meta = LEAD_STATUS_META[lead.status];
  const due = isFollowUpDue(lead);
  const { t, locale } = useLanguage();
  return (
    <div className="bg-white rounded-2xl border border-slate-100 shadow-sm p-5 flex flex-col gap-4 hover:shadow-md transition-shadow">
      <button onClick={onOpen} className="text-left">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="text-lg font-bold text-slate-800 truncate">{lead.name}</div>
            <div className="text-sm text-slate-500 truncate">
              {[lead.insurance_interest ? interestLabel(t, lead.insurance_interest) : null, lead.city].filter(Boolean).join(" · ") || t("leads.no_details")}
            </div>
          </div>
          <span className={`shrink-0 inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-bold ${meta.badge}`}>
            <span className={`h-2 w-2 rounded-full ${meta.dot}`} /> {statusLabel(t, lead.status)}
          </span>
        </div>
        {request && (
          <div className="mt-3 space-y-2">
            <div className="flex flex-wrap gap-2">
              <span className="inline-flex items-center rounded-full bg-[#0D9488] px-2.5 py-1 text-sm font-bold text-white">{t("lead_req.from")}</span>
              {request.report === "shared" && (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-[#0D9488]/30 bg-[#0D9488]/5 px-2.5 py-1 text-sm font-bold text-[#0f766e]">
                  <FileText className="h-4 w-4" aria-hidden="true" /> {t("lead_req.badge")}
                </span>
              )}
            </div>
            {request.message && <p className="line-clamp-2 break-words text-sm text-slate-700">“{request.message}”</p>}
            <p className="text-sm text-slate-500">{t("lead_req.asked", { when: format(new Date(request.asked_at), "d MMM, h:mm a", { locale: dateLocale(locale) }) })}</p>
          </div>
        )}
        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-400">
          {lead.expected_value != null && <span className="font-semibold text-slate-500">≈ {formatAmount(lead.expected_value)}</span>}
          {lead.source && !request && <span>{t("leads.via", { source: sourceLabel(t, lead.source) })}</span>}
          {sourceContext(lead) && <span className="text-slate-500">{sourceContext(lead)}</span>}
          {lead.utm_campaign && <span className="text-slate-500">“{lead.utm_campaign}”</span>}
          {lead.next_follow_up && (
            <span className={due ? "font-bold text-amber-600" : ""}>
              {t(due ? "leads.call_on" : "leads.next_on", { date: format(new Date(lead.next_follow_up), "d MMM", { locale: dateLocale(locale) }) })}
            </span>
          )}
        </div>
      </button>

      <ContactButtons phone={lead.phone} name={lead.name} />

      <button
        onClick={onDraft}
        className="w-full inline-flex items-center justify-center gap-2 rounded-xl border border-[#0D9488]/30 bg-[#0D9488]/5 py-2.5 text-sm font-bold text-[#0D9488] hover:bg-[#0D9488]/10"
      >
        <MessageCircle className="h-4 w-4" /> {t("leads.draft_message")}
      </button>

      {/* QUICK STAGE MOVE */}
      <div className="flex items-center gap-1.5 flex-wrap pt-1 border-t border-slate-50">
        {busy && <Loader2 className="h-4 w-4 animate-spin text-slate-300" />}
        {LEAD_STATUSES.filter((s) => s !== lead.status).map((s) => (
          <button
            key={s}
            onClick={() => onStatus(s)}
            disabled={busy}
            className="rounded-lg px-2.5 py-1 text-xs font-semibold text-slate-500 hover:bg-slate-100 disabled:opacity-50"
            title={t("leads.move_to", { status: statusLabel(t, s) })}
          >
            → {statusLabel(t, s)}
          </button>
        ))}
      </div>
    </div>
  );
}
