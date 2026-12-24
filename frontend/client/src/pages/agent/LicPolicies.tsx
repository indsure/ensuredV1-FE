import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useSearch } from "wouter";
import { FileUp, MessageCircle, Plus, Search, Trash2 } from "lucide-react";

import { useAgent } from "@/context/AgentContext";
import { useLanguage } from "@/i18n/LanguageContext";
import { toast } from "@/hooks/use-toast";
import { InlineErrorState } from "@/components/agent/InlineErrorState";
import { OlderFacts } from "@/components/agent/LicOlderFacts";
import { LicUploadPanel } from "@/components/agent/LicUploadPanel";
import { LicAddPanel } from "@/components/agent/LicAddPanel";
import { LicDeleteButton, useLicDelete } from "@/components/agent/useLicDelete";
import { fetchBondDrafts, fetchImports, licErrorText, removeImport, type BondDraftRef, type LicImport } from "@/lib/licBonds";
import { licPaysWords } from "@/lib/licPays";
import { licIncoming, licView, relevant } from "@shared/licBenefits";
import {
  dayText, fetchLicOverview, fetchSavedPolicies, inr, monthText, niceName, planLabel, reminderHref, removeLicUpload, todayLocalIso,
  type LicMode, type LicOlderPolicy, type LicOverview, type LicRow, type LicSavedPolicy, type LicStatus,
} from "@/lib/lic";

// Policies > LIC (founder, 2026-11-28): the agent uploads LIC's Premium Due list and Commission
// sheet, and this shows who has not paid yet, longest unpaid first. Policies typed by hand or
// imported from Excel (2026-12-17) that are not on this month's due list are listed below it.

type StatusFilter = "unpaid" | "past_grace" | "in_grace" | "part_paid" | "paid" | "all";
type ModeFilter = "all" | LicMode;
type LicDelete = ReturnType<typeof useLicDelete>;

const BIN = "h-11 w-11 rounded-xl";

const STATUS_CHIP: Record<LicStatus, string> = {
  past_grace: "bg-red-50 text-red-800 border-red-200",
  part_paid: "bg-violet-50 text-violet-800 border-violet-200",
  in_grace: "bg-amber-50 text-amber-900 border-amber-200",
  due: "bg-sky-50 text-sky-900 border-sky-200",
  paid: "bg-teal-50 text-teal-800 border-teal-200",
};

export default function LicPolicies() {
  const { t, locale } = useLanguage();
  const { agent } = useAgent();
  const [data, setData] = useState<LicOverview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [showUpload, setShowUpload] = useState(false);
  const search = useSearch();
  const [showAdd, setShowAdd] = useState(() => new URLSearchParams(search).get("add") === "1");
  const [drafts, setDrafts] = useState<BondDraftRef[]>([]);
  const [saved, setSaved] = useState<LicSavedPolicy[]>([]);
  const [savedToday, setSavedToday] = useState(todayLocalIso());
  const [imports, setImports] = useState<LicImport[]>([]);
  const [status, setStatus] = useState<StatusFilter>("unpaid");
  const [mode, setMode] = useState<ModeFilter>("all");
  const [q, setQ] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      // Saved policies, drafts and imports never block the due list: each one failing stays empty.
      const [d, dr, sv, im] = await Promise.all([
        fetchLicOverview(),
        fetchBondDrafts().catch(() => [] as BondDraftRef[]),
        fetchSavedPolicies().catch(() => ({ policies: [] as LicSavedPolicy[], today: todayLocalIso() })),
        fetchImports().catch(() => [] as LicImport[]),
      ]);
      setData(d);
      setDrafts(dr);
      setSaved(sv.policies);
      setSavedToday(sv.today);
      setImports(im);
      if (!d.dueList && !sv.policies.length) setShowUpload(true);
    } catch (e: any) {
      setError(e?.message || t("lic.load_failed"));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => { void load(); }, [load]);

  // Off the screen at once, then read again so the totals and the sheet history are right.
  const del = useLicDelete({
    onGone: (no) => {
      const others = <T extends { policyNo: string }>(list: T[]) => list.filter((x) => x.policyNo !== no);
      setData((d) => d && { ...d, rows: others(d.rows), older: d.older && others(d.older) });
      setSaved(others);
      void load();
    },
    onFailed: () => void load(),
  });

  const rows = data?.rows ?? [];
  const counts = useMemo(() => {
    const c = { unpaid: 0, past_grace: 0, in_grace: 0, part_paid: 0, paid: 0, all: rows.length };
    for (const r of rows) {
      if (r.status === "paid") c.paid++;
      else c.unpaid++;
      if (r.status === "past_grace") c.past_grace++;
      if (r.status === "in_grace" || r.status === "due") c.in_grace++;
      if (r.status === "part_paid") c.part_paid++;
    }
    return c;
  }, [rows]);

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return rows.filter((r) => {
      if (status === "unpaid" && r.status === "paid") return false;
      if (status === "in_grace" && r.status !== "in_grace" && r.status !== "due") return false;
      if (status !== "unpaid" && status !== "all" && status !== "in_grace" && r.status !== status) return false;
      if (mode !== "all" && r.mode !== mode) return false;
      if (needle && !`${r.holderName} ${r.policyNo}`.toLowerCase().includes(needle)) return false;
      return true;
    });
  }, [rows, status, mode, q]);

  // Policies on older sheets only, and saved ones that are on no sheet: no policy shows twice.
  const older = data?.older ?? [];
  const savedOnly = useMemo(() => {
    const onOlder = new Set((data?.older ?? []).map((o) => o.policyNo));
    return saved.filter((b) => !onOlder.has(b.policyNo));
  }, [data, saved]);
  const allCount = new Set(rows.map((r) => r.policyNo)).size + older.length + savedOnly.length;

  const cm = data?.latestCommission;
  const processedOn = (cm?.totals?.processedOn as string | null) ?? null;

  return (
    <div className="space-y-6 animate-in fade-in duration-500 pb-10">
      <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          {data?.dueList && (
            <p className="text-xs font-black uppercase tracking-widest text-amber-700">
              {t("lic.eyebrow", { month: monthText(data.dueList.period, locale, true) })}
            </p>
          )}
          <h1 className="mt-1 text-3xl font-bold text-slate-900 font-['Playfair_Display']">{t("lic.title")}</h1>
          {data?.totals && (
            <p className="mt-1 text-base text-slate-600">
              {t("lic.sub", { count: data.totals.notPaid.count, amount: inr(data.totals.notPaid.amount, locale) })}
            </p>
          )}
          {older.length > 0 && data && (
            <p className="mt-1 text-sm text-slate-600">
              {data.dueList
                ? t("lic.all_count", { count: allCount, on: new Set(rows.map((r) => r.policyNo)).size, month: monthText(data.dueList.period, locale) })
                : t("lic.all_count_plain", { count: allCount })}
            </p>
          )}
        </div>
        <div className="flex flex-wrap gap-3">
          <button
            type="button"
            onClick={() => setShowAdd((v) => !v)}
            aria-expanded={showAdd}
            className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-[#0F766E] bg-white px-5 text-sm font-bold text-[#0F766E] hover:bg-teal-50"
          >
            <Plus className="h-4 w-4" />
            {t("lic_add.button")}
          </button>
          <button
            type="button"
            onClick={() => setShowUpload((v) => !v)}
            className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-[#0F766E] px-5 text-sm font-bold text-white hover:bg-[#0B5F59]"
          >
            <FileUp className="h-4 w-4" />
            {t("lic.upload_button")}
          </button>
        </div>
      </header>

      {drafts.length > 0 && (
        <section aria-labelledby="lic-drafts" className="rounded-2xl border border-amber-200 bg-amber-50 p-4">
          <h2 id="lic-drafts" className="text-base font-bold text-amber-950">
            {t(drafts.length === 1 ? "lic_add.drafts_one" : "lic_add.drafts", { count: drafts.length })}
          </h2>
          <ul className="mt-2 flex flex-wrap gap-2">
            {drafts.map((d) => (
              <li key={d.id}>
                <Link href={`/agent/lic/check/${d.id}`} className="inline-flex min-h-[44px] items-center rounded-xl bg-white px-4 text-sm font-bold text-amber-950 ring-1 ring-amber-300 hover:bg-amber-100">
                  {d.holderName ? niceName(d.holderName) : d.policyNo ? t("lic.policy_no", { no: d.policyNo }) : t("lic_add.draft_no_number")}
                  {" · "}{dayText(d.createdAt, locale)}
                </Link>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-sm text-amber-950">{t("lic_add.drafts_note", { days: 7 })}</p>
        </section>
      )}

      {showAdd && <LicAddPanel onClose={() => setShowAdd(false)} onImported={() => { setShowAdd(false); void load(); }} />}
      {showUpload && <LicUploadPanel onDone={load} onClose={data?.dueList || saved.length ? () => setShowUpload(false) : undefined} />}

      {loading && !data ? (
        <div className="h-40 animate-pulse rounded-2xl bg-slate-100" />
      ) : error ? (
        <InlineErrorState message={error} onRetry={load} />
      ) : !data?.dueList ? (
        saved.length && !older.length ? null : <EmptyState hasCommission={!!cm} onAdd={() => setShowAdd(true)} />
      ) : (
        <>
          <p className="rounded-xl border border-teal-200 bg-teal-50 px-4 py-3 text-sm text-teal-900">
            {cm
              ? t("lic.checked_against", {
                  batch: cm.batch ?? 1,
                  month: monthText(cm.period, locale),
                  date: processedOn ? dayText(processedOn, locale) : dayText(cm.createdAt, locale),
                })
              : t("lic.no_commission_yet")}
          </p>

          {data.totals && (
            <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <Tile label={t("lic.tile_not_paid")} value={String(data.totals.notPaid.count)} hint={inr(data.totals.notPaid.amount, locale)} tone="red" />
              <Tile label={t("lic.tile_past_grace")} value={String(data.totals.pastGrace.count)} hint={inr(data.totals.pastGrace.amount, locale)} tone="red" />
              <Tile label={t("lic.tile_in_grace")} value={String(data.totals.inGrace.count + data.totals.notYetDue.count)} hint={inr(data.totals.inGrace.amount + data.totals.notYetDue.amount, locale)} tone="amber" />
              <Tile label={t("lic.tile_paid")} value={String(data.totals.paid.count)} hint={inr(data.totals.paid.amount, locale)} tone="teal" />
            </section>
          )}

          <section className="space-y-3">
            <div role="group" aria-label={t("lic.filter_status")} className="flex flex-wrap gap-2">
              {(["unpaid", "past_grace", "in_grace", "part_paid", "paid", "all"] as StatusFilter[])
                .filter((s) => s !== "part_paid" || counts.part_paid > 0)
                .map((s) => (
                  <Chip key={s} on={status === s} onClick={() => setStatus(s)}>
                    {t(`lic.f_${s}`)} · {counts[s]}
                  </Chip>
                ))}
            </div>
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
              <div role="group" aria-label={t("lic.filter_mode")} className="flex flex-wrap items-center gap-2">
                <span className="text-sm text-slate-600">{t("lic.pays")}</span>
                {(["all", "M", "Q", "H", "Y"] as ModeFilter[]).map((m) => (
                  <Chip key={m} on={mode === m} onClick={() => setMode(m)}>
                    {t(`lic.mode_${m}`)}
                  </Chip>
                ))}
              </div>
              <div className="relative sm:ml-auto sm:w-72">
                <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  type="search"
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  placeholder={t("lic.search")}
                  aria-label={t("lic.search")}
                  className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-white pl-9 pr-3 text-sm focus:outline-none focus:ring-2 focus:ring-[#0D9488]/30"
                />
              </div>
            </div>
          </section>

          {shown.length === 0 ? (
            <div className="rounded-2xl border border-slate-100 bg-white p-10 text-center text-sm text-slate-500">
              {rows.length === 0 ? t("lic.list_empty") : counts.unpaid === 0 && status === "unpaid" ? t("lic.all_paid") : t("lic.none_match")}
            </div>
          ) : (
            <ul className="grid grid-cols-1 gap-3 xl:grid-cols-2">
              {shown.map((r) => (
                <RowCard key={`${r.policyNo}-${r.fup}`} r={r} del={del} advisor={agent?.name ?? null} listMonth={data?.dueList?.period ?? null} />
              ))}
            </ul>
          )}
        </>
      )}

      {older.length > 0 && <OlderList policies={older} del={del} month={data?.dueList?.period ?? null} />}

      {savedOnly.length > 0 && <SavedList policies={savedOnly} del={del} today={savedToday} />}

      {data && (data.uploads.length > 0 || imports.length > 0) && <History uploads={data.uploads} imports={imports} onRemoved={load} />}

      {del.dialog}
    </div>
  );
}

/* ── one policy ──────────────────────────────────────────────────────── */

function RowCard({ r, del, advisor, listMonth }: { r: LicRow; del: LicDelete; advisor: string | null; listMonth: string | null }) {
  const { t, locale } = useLanguage();
  // Only the term the client chose (from a commission sheet). LIC's own Tm on the due list
  // is 100 minus entry age for whole-life plans, so showing it would mislead.
  const term = r.chosenTerm;
  const note = (() => {
    switch (r.status) {
      case "paid": return t("lic.note_paid");
      case "part_paid": return t("lic.note_part_paid", { paid: inr(r.paidAmount, locale), left: inr(r.stillDue, locale) });
      case "due": return t("lic.note_due", { date: dayText(r.dueDate, locale) });
      case "in_grace": return t("lic.note_in_grace", { date: dayText(r.graceEnds, locale) });
      default:
        // Maturing or last-premium policies are not told to revive (critic item 6).
        return r.flag === "MT" || r.flag === "LP"
          ? t("lic.note_grace_ended", { date: dayText(r.graceEnds, locale) })
          : t("lic.note_past_grace", { date: dayText(r.graceEnds, locale) });
    }
  })();
  const behind = r.dueCount > 1
    ? t("lic.premiums_owed", { count: r.dueCount })
    : r.monthsBehind > 0
      ? t(r.monthsBehind === 1 ? "lic.months_behind_one" : "lic.months_behind", { count: r.monthsBehind })
      : null;

  return (
    <li className="rounded-2xl border border-slate-100 bg-white p-4 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <Link href={`/agent/lic/policy/${r.policyNo}`} className="text-base font-bold text-slate-900 underline-offset-2 hover:text-[#0F766E] hover:underline">
            {niceName(r.holderName)}
          </Link>
          <div className="mt-0.5 text-sm text-slate-600">{t("lic.policy_no", { no: r.policyNo })}</div>
        </div>
        <div className="text-right">
          <div className="text-lg font-bold tabular-nums text-slate-900">{inr(r.status === "paid" ? r.totalPrem : r.stillDue, locale)}</div>
          {behind && <div className="text-sm text-slate-600">{behind}</div>}
        </div>
      </div>

      <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1 text-sm sm:grid-cols-4">
        <div className="col-span-2"><dt className="sr-only">{t("lic.plan")}</dt><dd className="text-slate-800">{planLabel(r.planNo)}</dd></div>
        {term != null && <div><dt className="sr-only">{t("lic.term")}</dt><dd className="text-slate-700">{t("lic.term_years", { count: term })}</dd></div>}
        <div><dt className="sr-only">{t("lic.pays")}</dt><dd className="text-slate-700">{t(`lic.mode_${r.mode}`)}</dd></div>
        <div className="col-span-2 sm:col-span-4"><dt className="sr-only">{t("lic.unpaid_since")}</dt>
          <dd className="text-slate-700">{t("lic.unpaid_since_month", { month: monthText(r.fup, locale) })}</dd></div>
      </dl>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className={`inline-flex items-center rounded-full border px-2.5 py-1 text-sm font-bold ${STATUS_CHIP[r.status]}`}>
            {t(`lic.status_${r.status}`)}
          </span>
          <span className="text-sm text-slate-600">{note}</span>
          {r.previousPeriod && listMonth && (
            <span className="text-sm text-slate-600">
              {t("lic.updated_from", { from: monthText(r.previousPeriod, locale), to: monthText(listMonth, locale) })}
            </span>
          )}
          {r.flag === "LP" && <span className="text-sm font-semibold text-violet-800">{t("lic.flag_lp")}</span>}
          {r.flag === "MT" && <span className="text-sm font-semibold text-violet-800">{t("lic.flag_mt")}</span>}
        </div>
        <div className="ml-auto flex items-center gap-2">
          {r.status !== "paid" && (
            <a
              href={reminderHref(r, locale, advisor)}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[#0F766E] px-4 text-sm font-bold text-[#0F766E] hover:bg-teal-50"
            >
              <MessageCircle className="h-4 w-4" />
              {t("lic.remind")}
            </a>
          )}
          <LicDeleteButton del={del} className={BIN} target={{ policyNo: r.policyNo, holderName: r.holderName, onSheet: true }} />
        </div>
      </div>
    </li>
  );
}

/* ── policies on an older sheet, not on the newest due list ──────────── */

/** Each once, from its newest sheet. No status and no reminder: an old sheet cannot say who has paid. */
function OlderList({ policies, del, month }: { policies: LicOlderPolicy[]; del: LicDelete; month: string | null }) {
  const { t, locale } = useLanguage();
  const [q, setQ] = useState("");
  const [shownCount, setShownCount] = useState(PAGE);
  const found = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return needle ? policies.filter((b) => `${b.holderName} ${b.policyNo}`.toLowerCase().includes(needle)) : policies;
  }, [policies, q]);
  return (
    <section aria-labelledby="lic-older" className="space-y-3">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="max-w-2xl">
          <h2 id="lic-older" className="text-lg font-bold text-slate-900">
            {month ? t("lic.older_title", { count: policies.length, month: monthText(month, locale, true) }) : t("lic.older_title_plain", { count: policies.length })}
          </h2>
          <p className="text-sm text-slate-600">{t("lic.older_sub")}</p>
        </div>
        {policies.length > 5 && (
          <div className="relative sm:w-72">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input type="search" value={q} onChange={(e) => { setQ(e.target.value); setShownCount(PAGE); }}
              placeholder={t("lic.search")} aria-label={t("lic.older_search")}
              className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-white pl-9 pr-3 text-sm focus:outline-none focus:ring-2 focus:ring-[#0D9488]/30" />
          </div>
        )}
      </div>
      {found.length === 0 ? (
        <div className="rounded-2xl border border-slate-100 bg-white p-8 text-center text-sm text-slate-500">{t("lic_add.saved_none")}</div>
      ) : (
        <ul className="grid grid-cols-1 gap-3 xl:grid-cols-2">
          {found.slice(0, shownCount).map((b) => (
            <li key={b.policyNo} className="rounded-2xl border border-slate-100 bg-white p-4 shadow-sm">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <Link href={`/agent/lic/policy/${b.policyNo}`} className="text-base font-bold text-slate-900 underline-offset-2 hover:text-[#0F766E] hover:underline">
                    {niceName(b.holderName)}
                  </Link>
                  <div className="mt-0.5 text-sm text-slate-600">{t("lic.policy_no", { no: b.policyNo })}</div>
                </div>
                <div className="text-right">
                  <div className="text-lg font-bold tabular-nums text-slate-900">{inr(b.instPrem, locale)}</div>
                  {b.mode && <div className="text-sm text-slate-600">{t(`lic.mode_${b.mode}`)}</div>}
                </div>
              </div>
              <div className="mt-2 text-sm text-slate-800">{planLabel(b.planNo)}</div>
              <span className="mt-2 inline-flex items-center rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-sm font-semibold text-slate-700">
                {t(`lic.last_on_${b.lastSheet.kind}`, { month: monthText(b.lastSheet.period, locale), batch: b.lastSheet.batch ?? 1 })}
              </span>
              <div className="flex items-end justify-between gap-3">
                <OlderFacts b={b} />
                <LicDeleteButton del={del} className={BIN} target={{ policyNo: b.policyNo, holderName: b.holderName, onSheet: true }} />
              </div>
            </li>
          ))}
        </ul>
      )}
      {found.length > shownCount && (
        <button type="button" onClick={() => setShownCount((n) => n + PAGE)}
          className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-white text-sm font-bold text-slate-700 hover:bg-slate-50">
          {t("lic_add.show_more", { count: Math.min(PAGE, found.length - shownCount), left: found.length - shownCount })}
        </button>
      )}
    </section>
  );
}

/* ── saved policies not on this month's due list ─────────────────────── */

const PAGE = 50;

/** Emptied first, so a detail that does not belong to the kind stays empty after `relevant`. */
const LIST_BLANK = { sumAssured: null, maturity: null, premium: null, mode: null } as Pick<LicSavedPolicy, "sumAssured" | "maturity" | "premium" | "mode">;

function SavedList({ policies, del, today }: { policies: LicSavedPolicy[]; del: LicDelete; today: string }) {
  const { t, locale } = useLanguage();
  const w = licPaysWords(t, locale);
  const [q, setQ] = useState("");
  const [shownCount, setShownCount] = useState(PAGE);
  const found = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return needle ? policies.filter((b) => `${b.holderName} ${b.policyNo}`.toLowerCase().includes(needle)) : policies;
  }, [policies, q]);
  const chip = (b: LicSavedPolicy) =>
    b.source === "excel" ? t("lic_add.chip_excel") : b.source === "photo" ? t("lic_add.chip_photo") : t("lic_add.chip_typed");
  return (
    <section aria-labelledby="lic-saved" className="space-y-3">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 id="lic-saved" className="text-lg font-bold text-slate-900">{t("lic_add.saved_title", { count: policies.length })}</h2>
          <p className="text-sm text-slate-600">{t("lic_add.saved_sub")}</p>
        </div>
        {policies.length > 5 && (
          <div className="relative sm:w-72">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input type="search" value={q} onChange={(e) => { setQ(e.target.value); setShownCount(PAGE); }}
              placeholder={t("lic.search")} aria-label={t("lic_add.saved_search")}
              className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-white pl-9 pr-3 text-sm focus:outline-none focus:ring-2 focus:ring-[#0D9488]/30" />
          </div>
        )}
      </div>
      {found.length === 0 ? (
        <div className="rounded-2xl border border-slate-100 bg-white p-8 text-center text-sm text-slate-500">{t("lic_add.saved_none")}</div>
      ) : (
        <ul className="grid grid-cols-1 gap-3 xl:grid-cols-2">
          {found.slice(0, shownCount).map((raw) => {
            // Only what belongs to this kind of policy: a pension has no sum assured or maturity.
            const b = { ...raw, ...LIST_BLANK, ...relevant(raw) };
            const view = licView(raw, today);
            const pays = licIncoming(raw, today);
            const state = view.state === "running" ? null : w.stateNote(view);
            const tag = w.tag(view.kind);
            return (
            <li key={b.policyNo} className="rounded-2xl border border-slate-100 bg-white p-4 shadow-sm">
              <Link href={`/agent/lic/policy/${b.policyNo}`} className="text-base font-bold text-slate-900 underline-offset-2 hover:text-[#0F766E] hover:underline">
                {niceName(b.holderName) || t("lic.policy_no", { no: b.policyNo })}
              </Link>
              <div className="mt-0.5 text-sm text-slate-600">{t("lic.policy_no", { no: b.policyNo })}</div>
              <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 text-sm">
                {b.planNo != null && <div className="col-span-2"><dt className="sr-only">{t("lic.plan")}</dt><dd className="text-slate-800">{planLabel(b.planNo)}</dd></div>}
                {b.sumAssured != null && view.state !== "paid_up" && <div><dt className="sr-only">{t("lic_photo.f_sumAssured")}</dt><dd className="text-slate-700">{t("lic_photo.sum_short", { amount: inr(b.sumAssured, locale) })}</dd></div>}
                {b.maturity && <div><dt className="sr-only">{t(view.kind === "cover_only" ? "lic_pays.f_coverEnds" : "lic_photo.f_maturity")}</dt><dd className="text-slate-700">{t(view.kind === "cover_only" ? "lic_pays.cover_ends_on" : "lic_photo.matures_on", { date: dayText(b.maturity, locale) })}</dd></div>}
                {b.premium != null && b.mode && <div className="col-span-2"><dt className="sr-only">{t("lic_photo.f_premium")}</dt><dd className="text-slate-700">{inr(b.premium, locale)} · {t(`lic.mode_${b.mode}`)}</dd></div>}
                {pays && <div className="col-span-2"><dt className="sr-only">{t("lic_pays.card_title")}</dt><dd className="font-semibold text-slate-800">{w.line(pays)}</dd></div>}
              </dl>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                {tag && <span className="inline-flex items-center rounded-full border border-teal-200 bg-teal-50 px-2.5 py-1 text-sm font-semibold text-teal-800">{tag}</span>}
                <span className="inline-flex items-center rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-sm font-semibold text-slate-700">{chip(raw)}</span>
                {state && <span className="text-sm font-semibold text-slate-700">{state}</span>}
                <LicDeleteButton del={del} className={`ml-auto ${BIN}`} target={{ policyNo: b.policyNo, holderName: b.holderName, onSheet: b.onAnySheet }} />
              </div>
            </li>
            );
          })}
        </ul>
      )}
      {found.length > shownCount && (
        <button type="button" onClick={() => setShownCount((n) => n + PAGE)}
          className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-white text-sm font-bold text-slate-700 hover:bg-slate-50">
          {t("lic_add.show_more", { count: Math.min(PAGE, found.length - shownCount), left: found.length - shownCount })}
        </button>
      )}
    </section>
  );
}

/* ── history ─────────────────────────────────────────────────────────── */

function History({ uploads, imports, onRemoved }: { uploads: LicOverview["uploads"]; imports: LicImport[]; onRemoved: () => void }) {
  const { t, locale } = useLanguage();
  const [confirmId, setConfirmId] = useState<number | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [confirmImport, setConfirmImport] = useState<string | null>(null);
  const [busyImport, setBusyImport] = useState<string | null>(null);
  // Newest first from the server. The same month's due list uploaded again: only the newest is used.
  const replaced = (u: LicOverview["uploads"][number], i: number) =>
    u.kind === "due" && uploads.slice(0, i).some((x) => x.kind === "due" && x.period === u.period && x.agentCode === u.agentCode);

  async function dropImport(id: string) {
    setBusyImport(id);
    try {
      const r = await removeImport(id);
      toast({ title: t(r.removed === 1 ? "lic_add.import_removed_one" : "lic_add.import_removed", { count: r.removed }) });
      setConfirmImport(null);
      onRemoved();
    } catch (e) {
      toast({ title: licErrorText(t, e, "lic_add.import_remove_failed"), variant: "destructive" });
    } finally {
      setBusyImport(null);
    }
  }

  async function remove(id: number) {
    setBusyId(id);
    try {
      await removeLicUpload(id);
      toast({ title: t("lic.removed") });
      setConfirmId(null);
      onRemoved();
    } catch (e: any) {
      toast({ title: e?.message || t("lic.remove_failed"), variant: "destructive" });
    } finally {
      setBusyId(null);
    }
  }

  return (
    <section aria-labelledby="lic-history" className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm">
      <h2 id="lic-history" className="text-lg font-bold text-slate-900">{t("lic.history")}</h2>
      <ul className="mt-3 divide-y divide-slate-100">
        {uploads.map((u, i) => {
          const name = u.kind === "due"
            ? t("lic.h_due", { month: monthText(u.period, locale, true) })
            : t("lic.h_cm", { batch: u.batch ?? 1, month: monthText(u.period, locale, true) });
          return (
            <li key={u.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <div className="min-w-0">
                <div className="text-sm font-bold text-slate-900">{name}</div>
                <div className="text-sm text-slate-600">
                  {t(u.rowCount === 1 ? "lic.h_meta_one" : "lic.h_meta", { count: u.rowCount, date: dayText(u.createdAt, locale), code: u.agentCode || "?" })}
                </div>
                {!!u.deletedRows && (
                  <div className="text-sm text-slate-600">{t(u.deletedRows === 1 ? "lic.h_deleted_one" : "lic.h_deleted", { count: u.deletedRows })}</div>
                )}
                {replaced(u, i) && <div className="text-sm font-semibold text-amber-800">{t("lic.h_replaced")}</div>}
              </div>
              {confirmId === u.id ? (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm text-slate-700">{t("lic.remove_confirm", { name })}</span>
                  <button type="button" onClick={() => remove(u.id)} disabled={busyId === u.id}
                    className="min-h-[44px] rounded-xl bg-red-600 px-4 text-sm font-bold text-white hover:bg-red-700 disabled:opacity-50">
                    {busyId === u.id ? "…" : t("lic.remove_yes")}
                  </button>
                  <button type="button" onClick={() => setConfirmId(null)}
                    className="min-h-[44px] rounded-xl border border-slate-200 px-4 text-sm font-bold text-slate-700">
                    {t("common.cancel")}
                  </button>
                </div>
              ) : (
                <button type="button" onClick={() => setConfirmId(u.id)} aria-label={t("lic.remove_label", { name })}
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-xl px-3 text-sm font-semibold text-slate-600 hover:bg-red-50 hover:text-red-700">
                  <Trash2 className="h-4 w-4" />
                  {t("lic.remove")}
                </button>
              )}
            </li>
          );
        })}
        {imports.map((im) => {
          const name = t("lic_add.h_import", { file: im.filename });
          return (
            <li key={im.id} className="py-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="break-all text-sm font-bold text-slate-900">{name}</div>
                  <div className="text-sm text-slate-600">
                    {t(im.rowCount === 1 ? "lic_add.h_import_meta_one" : "lic_add.h_import_meta", { count: im.rowCount, date: dayText(im.createdAt, locale) })}
                  </div>
                </div>
                {confirmImport !== im.id && (
                  <button type="button" onClick={() => setConfirmImport(im.id)} aria-label={t("lic.remove_label", { name })}
                    className="inline-flex min-h-[44px] items-center gap-2 rounded-xl px-3 text-sm font-semibold text-slate-600 hover:bg-red-50 hover:text-red-700">
                    <Trash2 className="h-4 w-4" />
                    {t("lic.remove")}
                  </button>
                )}
              </div>
              {confirmImport === im.id && (
                <div role="alertdialog" aria-label={name} className="mt-2 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-950">
                  <p className="font-bold">{t(im.removable === 1 ? "lic_add.remove_import_q_one" : "lic_add.remove_import_q", { count: im.removable })}</p>
                  {im.edited > 0 && <p className="mt-1">{t(im.edited === 1 ? "lic_add.remove_import_kept_one" : "lic_add.remove_import_kept", { count: im.edited })}</p>}
                  {im.linked > 0 && <p className="mt-1">{t(im.linked === 1 ? "lic_add.remove_import_links_one" : "lic_add.remove_import_links", { count: im.linked })}</p>}
                  <p className="mt-1">{t("lic_add.remove_import_safe")}</p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button type="button" onClick={() => dropImport(im.id)} disabled={busyImport === im.id}
                      className="min-h-[44px] rounded-xl bg-red-600 px-4 text-sm font-bold text-white hover:bg-red-700 disabled:opacity-50">
                      {busyImport === im.id ? "…" : t("lic.remove_yes")}
                    </button>
                    <button type="button" onClick={() => setConfirmImport(null)}
                      className="min-h-[44px] rounded-xl border border-slate-200 bg-white px-4 text-sm font-bold text-slate-700">
                      {t("common.cancel")}
                    </button>
                  </div>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      <p className="mt-3 text-sm text-slate-600">{t("lic.history_note")}</p>
    </section>
  );
}

/* ── small parts ─────────────────────────────────────────────────────── */

function EmptyState({ hasCommission, onAdd }: { hasCommission: boolean; onAdd: () => void }) {
  const { t } = useLanguage();
  return (
    <div className="rounded-2xl border border-slate-100 bg-white p-6 text-sm text-slate-700 shadow-sm">
      <p className="text-base font-bold text-slate-900">{t(hasCommission ? "lic.empty_need_due" : "lic.empty_title")}</p>
      <p className="mt-2">{t("lic.empty_body")}</p>
      <p className="mt-2">
        {t("lic_add.empty_or")}{" "}
        <button type="button" onClick={onAdd} className="min-h-[44px] font-bold text-[#0F766E] underline">{t("lic_add.empty_or_button")}</button>
      </p>
      <p className="mt-2">
        <Link href="/agent/lic-plans" className="font-bold text-[#0F766E] underline">{t("lic.empty_directory")}</Link>
      </p>
    </div>
  );
}

function Chip({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={`min-h-[44px] rounded-full border px-4 text-sm ${on ? "border-[#0B1120] bg-[#0B1120] font-bold text-white" : "border-slate-200 bg-white text-slate-800 hover:border-slate-300"}`}
    >
      {children}
    </button>
  );
}

function Tile({ label, value, hint, tone }: { label: string; value: string; hint: string; tone: "red" | "amber" | "teal" }) {
  const c = tone === "red" ? "border-red-100 bg-red-50 text-red-900" : tone === "amber" ? "border-amber-100 bg-amber-50 text-amber-950" : "border-teal-100 bg-teal-50 text-teal-900";
  return (
    <div className={`rounded-2xl border p-4 ${c}`}>
      <div className="text-sm font-bold">{label}</div>
      <div className="mt-1 text-2xl font-bold tabular-nums">{value}</div>
      <div className="text-sm tabular-nums">{hint}</div>
    </div>
  );
}
