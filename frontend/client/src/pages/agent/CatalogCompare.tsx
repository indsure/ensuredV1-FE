import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "wouter";
import { Loader2, Scale, Zap, Upload, Search, Plus, X, ArrowRight, ChevronRight, ChevronLeft, Star } from "lucide-react";
import { apiFetch } from "@/lib/api";
import SavedComparisons from "@/components/agent/SavedComparisons";
import ComparisonShareBar from "@/components/agent/ComparisonShareBar";
import { useCompareHospitalBlock } from "@/components/hospitals/CompareHospitals";
import { useLanguage } from "@/i18n/LanguageContext";
import ComparisonView, { SIDE_PALETTE } from "@/components/ComparisonView";
import { type ComparisonResult } from "@/lib/wordingProfile";
import { TopPlans } from "@/components/TopPlans";

const MAX_PLANS = 4;

/**
 * A plan's identity. plan_key is uin for a product with no variants and uin:variant for one
 * that has them, so Classic and Elite are separate selectable rows.
 *
 * Falls back to uin because the frontend deploys independently of the API: a build that has
 * this change can be served against a backend that does not return plan_key yet, and must keep
 * working rather than keying everything on undefined.
 */
const keyOf = (i: { plan_key?: string; uin: string }) => i.plan_key || i.uin;

interface CatalogItem {
  // plan_key is the identity, not uin. Variants of one product share a UIN, so keying on uin
  // would make Classic and Elite the same row. plan_key is uin, or uin:variant where there
  // are variants, and it is what /api/compare/from-catalog expects back.
  plan_key?: string;
  uin: string;
  variant?: string;
  insurer: string;
  plan_name: string;
  product_type: string;
  sum_insured_options: string | null;
  confidence: string | null;
  status: string | null;
}

// ─── Add-a-plan searchable picker ─────────────────────────────────────────────────
function AddPlanPicker({
  grouped, exclude, onAdd, disabled,
}: {
  grouped: Record<string, CatalogItem[]>;
  exclude: Set<string>;
  onAdd: (uin: string) => void;
  disabled?: boolean;
}) {
  const { t } = useLanguage();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  // Two-level browse: the catalogue is ~100 plans, so the closed state lists insurers and you
  // drill into one. Typing bypasses both levels and searches every plan at once.
  const [openInsurer, setOpenInsurer] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const reset = () => { setOpen(false); setQuery(""); setOpenInsurer(null); };

  useEffect(() => {
    const h = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) reset();
    };
    document.addEventListener("mousedown", h);
    return () => document.removeEventListener("mousedown", h);
  }, []);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const out: [string, CatalogItem[]][] = [];
    for (const [insurer, items] of Object.entries(grouped)) {
      const fi = items.filter(
        (i) => !exclude.has(keyOf(i)) && (!q || i.plan_name.toLowerCase().includes(q) || insurer.toLowerCase().includes(q))
      );
      if (fi.length) out.push([insurer, fi]);
    }
    return out;
  }, [grouped, exclude, query]);

  const insurers = useMemo(
    () =>
      Object.entries(grouped)
        .map(([insurer, items]) => [insurer, items.filter((i) => !exclude.has(keyOf(i)))] as [string, CatalogItem[]])
        .filter(([, items]) => items.length > 0)
        .sort((a, b) => a[0].localeCompare(b[0])),
    [grouped, exclude],
  );

  const searching = query.trim().length > 0;
  const drilledPlans = openInsurer ? insurers.find(([n]) => n === openInsurer)?.[1] ?? [] : [];

  const add = (uin: string) => { onAdd(uin); reset(); };

  const planRow = (it: CatalogItem) => (
    <button
      key={keyOf(it)}
      type="button"
      onClick={() => add(keyOf(it))}
      className="w-full text-left px-3 py-2.5 flex items-center justify-between gap-2 hover:bg-slate-50 cursor-pointer transition-colors"
    >
      <span className="min-w-0">
        <span className="block text-sm font-semibold text-slate-800 truncate">{it.plan_name}{it.variant ? ` (${it.variant})` : ""}</span>
        {it.sum_insured_options && it.sum_insured_options !== "Not specified" && (
          <span className="block text-[11px] text-slate-400 truncate">{it.sum_insured_options}</span>
        )}
      </span>
      <Plus className="h-4 w-4 text-slate-300 flex-shrink-0" />
    </button>
  );

  return (
    <div className="relative w-full sm:w-auto" ref={ref}>
      <button
        type="button"
        disabled={disabled}
        onClick={() => { setOpen((o) => !o); setTimeout(() => inputRef.current?.focus(), 0); }}
        className="h-12 w-full sm:w-auto px-5 rounded-xl border-2 border-dashed border-slate-300 text-slate-600 font-semibold flex items-center justify-center gap-2 hover:border-[#0D9488] hover:text-[#0D9488] hover:bg-[#0D9488]/5 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
      >
        <Plus className="h-5 w-5" /> {t("compare.add_plan")}
      </button>

      {open && (
        <div className="absolute left-0 z-50 mt-2 w-[min(92vw,360px)] bg-white border border-slate-200 rounded-xl shadow-xl overflow-hidden">
          <div className="p-2 border-b border-slate-100">
            <div className="relative">
              <Search className="h-4 w-4 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                ref={inputRef}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t("compare.search_plan")}
                className="w-full h-10 pl-8 pr-3 text-sm rounded-lg border border-slate-200 bg-slate-50 outline-none focus:bg-white focus:border-slate-300 placeholder:text-slate-400"
              />
            </div>
          </div>
          <div className="max-h-80 overflow-y-auto py-1">
            {searching ? (
              filtered.length === 0 ? (
                <div className="px-4 py-6 text-center text-sm text-slate-400">{t("compare.no_plans_match")}</div>
              ) : (
                filtered.map(([insurer, items]) => (
                  <div key={insurer}>
                    <div className="sticky top-0 z-10 bg-white px-3 pt-2 pb-1 text-xs font-black uppercase tracking-wider text-slate-400">{insurer}</div>
                    {items.map(planRow)}
                  </div>
                ))
              )
            ) : openInsurer ? (
              <>
                <button
                  type="button"
                  onClick={() => setOpenInsurer(null)}
                  className="w-full text-left px-3 py-2 flex items-center gap-1.5 text-sm font-bold text-slate-600 hover:text-[#0D9488] border-b border-slate-100 cursor-pointer transition-colors"
                >
                  <ChevronLeft className="h-3.5 w-3.5" /> {t("compare.all_insurers")}
                </button>
                <div className="sticky top-0 z-10 bg-white px-3 pt-2 pb-1 text-sm font-bold text-slate-600">{openInsurer}</div>
                {drilledPlans.map(planRow)}
              </>
            ) : insurers.length === 0 ? (
              <div className="px-4 py-6 text-center text-sm text-slate-600">{t("compare.no_more_plans")}</div>
            ) : (
              insurers.map(([insurer, items]) => (
                <button
                  key={insurer}
                  type="button"
                  onClick={() => setOpenInsurer(insurer)}
                  className="w-full text-left px-3 py-3 flex items-center justify-between gap-2 hover:bg-slate-50 cursor-pointer transition-colors"
                >
                  <span className="min-w-0">
                    <span className="block text-sm font-semibold text-slate-800 truncate">{insurer}</span>
                    <span className="block text-sm text-slate-600">
                      {t(items.length === 1 ? "compare.plan_one" : "compare.plan_many", { count: items.length })}
                    </span>
                  </span>
                  <ChevronRight className="h-4 w-4 text-slate-300 flex-shrink-0" />
                </button>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}

// ─── Selected plan card ────────────────────────────────────────────────────────────
function PlanCard({
  item, index, onRemove, starred, onToggleStar,
}: {
  item: CatalogItem; index: number; onRemove: () => void; starred: boolean; onToggleStar: () => void;
}) {
  const { t } = useLanguage();
  const pal = SIDE_PALETTE[index % SIDE_PALETTE.length];
  return (
    <div className="relative rounded-xl border-2 bg-white p-3.5 pr-9 w-full sm:w-56 flex-shrink-0" style={{ borderColor: pal.accent }}>
      <span className="inline-block text-xs font-black uppercase tracking-widest text-white px-2 py-0.5 rounded-full mb-1.5" style={{ backgroundColor: pal.accent }}>
        {String.fromCharCode(65 + index)}
      </span>
      <p className="font-bold text-slate-800 leading-tight truncate">{item.plan_name}{item.variant ? ` (${item.variant})` : ""}</p>
      <p className="text-xs text-slate-400 truncate">{item.insurer}</p>
      {item.sum_insured_options && item.sum_insured_options !== "Not specified" && (
        <p className="text-[11px] text-slate-400 mt-0.5 truncate">{item.sum_insured_options}</p>
      )}
      <button
        onClick={onToggleStar}
        aria-pressed={starred}
        aria-label={starred ? t("pref.remove") : t("pref.add")}
        title={starred ? t("pref.remove") : t("pref.add")}
        className={`mt-2 inline-flex min-h-9 items-center gap-1.5 rounded-lg px-2 text-xs font-semibold transition-colors ${starred ? "text-amber-700 bg-amber-50 hover:bg-amber-100" : "text-slate-500 hover:text-amber-700 hover:bg-amber-50"}`}
      >
        <Star className={`h-4 w-4 ${starred ? "fill-amber-500 text-amber-500" : ""}`} aria-hidden="true" />
        {starred ? t("pref.remove") : t("pref.add")}
      </button>
      <button
        onClick={onRemove}
        className="absolute top-2 right-2 h-7 w-7 rounded-full bg-slate-100 hover:bg-red-50 hover:text-red-500 text-slate-400 flex items-center justify-center transition-colors"
        aria-label={t("compare.remove_plan")}
      >
        <X className="h-4 w-4" />
      </button>
    </div>
  );
}

// ─── Page ────────────────────────────────────────────────────────────────────────
export default function CatalogCompare() {
  const { t } = useLanguage();
  const [catalog, setCatalog] = useState<CatalogItem[]>([]);
  const [loadingCatalog, setLoadingCatalog] = useState(true);
  // ?keys=a,b,c from Plan Match on the calculator opens on those plans.
  const [selected, setSelected] = useState<string[]>(() =>
    (new URLSearchParams(window.location.search).get("keys") ?? "")
      .split(",").map((k) => k.trim()).filter(Boolean).slice(0, MAX_PLANS));
  const [result, setResult] = useState<ComparisonResult | null>(null);
  const [comparing, setComparing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Cashless hospitals as rows of the comparison table (advisor portal only).
  const hospitalRows = useCompareHospitalBlock(result?.sides.map((s) => s.insurer) ?? []);

  // The advisor's preferred list, and the cover the top 3 is ranked for. A
  // calculator report links here with ?minSI= (lakhs); otherwise ₹10 lakh.
  const [preferred, setPreferred] = useState<string[]>([]);
  const [prefVersion, setPrefVersion] = useState(0);
  const [coverLakhs, setCoverLakhs] = useState<number>(() => {
    const v = Number(new URLSearchParams(window.location.search).get("minSI"));
    return v > 0 ? v : 10;
  });

  useEffect(() => {
    (async () => {
      try {
        const res = await apiFetch("/api/agent/preferred-plans");
        if (res.ok) setPreferred((await res.json()).plan_keys ?? []);
      } catch { /* the list is optional; the page works without it */ }
    })();
  }, []);

  const togglePreferred = async (key: string) => {
    const on = preferred.includes(key);
    try {
      const res = await apiFetch(
        on ? `/api/agent/preferred-plans/${encodeURIComponent(key)}` : "/api/agent/preferred-plans",
        on
          ? { method: "DELETE" }
          : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ plan_key: key }) },
      );
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || t("pref.failed"));
      setPreferred((await res.json()).plan_keys ?? []);
      setPrefVersion((v) => v + 1);
    } catch (e: any) {
      setError(e.message || t("pref.failed"));
    }
  };

  useEffect(() => {
    (async () => {
      try {
        const res = await apiFetch("/api/compare/catalog");
        if (!res.ok) throw new Error("catalog");
        const json = await res.json();
        setCatalog(json.policies ?? []);
      } catch {
        setError(t("compare.catalog_failed"));
      } finally {
        setLoadingCatalog(false);
      }
    })();
  }, []);

  const grouped = useMemo(() => {
    const g: Record<string, CatalogItem[]> = {};
    for (const it of catalog) (g[it.insurer] ??= []).push(it);
    return g;
  }, [catalog]);

  const byKey = useMemo(() => {
    const m: Record<string, CatalogItem> = {};
    for (const it of catalog) m[keyOf(it)] = it;
    return m;
  }, [catalog]);

  const addPlan = (uin: string) => setSelected((s) => (s.includes(uin) || s.length >= MAX_PLANS ? s : [...s, uin]));
  const removePlan = (uin: string) => setSelected((s) => s.filter((u) => u !== uin));

  // Auto-compare whenever 2+ plans are selected.
  useEffect(() => {
    if (selected.length < 2) { setResult(null); return; }
    let alive = true;
    setComparing(true);
    setError(null);
    (async () => {
      try {
        const res = await apiFetch("/api/compare/from-catalog", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ uins: selected }),
        });
        if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || t("compare.compare_failed"));
        const json = await res.json();
        if (alive) setResult(json.result);
      } catch (e: any) {
        if (alive) setError(e.message || t("compare.compare_failed"));
      } finally {
        if (alive) setComparing(false);
      }
    })();
    return () => { alive = false; };
  }, [selected]);

  const excludeSet = useMemo(() => new Set(selected), [selected]);

  return (
    <div className="max-w-6xl mx-auto">
      {/* Header */}
      <div className="flex items-start justify-between gap-4 mb-6">
        <div className="flex items-center gap-3">
          <div className="h-11 w-11 rounded-xl bg-[#0D9488]/10 text-[#0D9488] flex items-center justify-center">
            <Scale className="h-6 w-6" />
          </div>
          <div>
            <h1 className="text-2xl md:text-3xl font-black text-slate-900">{t("compare.cat_title")}</h1>
            <p className="text-slate-500 flex items-center gap-1.5">
              <Zap className="h-3.5 w-3.5 text-[#0D9488]" /> {t("compare.cat_subtitle")}
            </p>
          </div>
        </div>
      </div>

      {loadingCatalog ? (
        <div className="flex flex-col items-center py-14 sm:py-20 lg:py-24 text-slate-400">
          <Loader2 className="h-7 w-7 animate-spin mb-2" /> {t("compare.loading_catalog")}
        </div>
      ) : (
        <>
          {/* Top 3 for a cover amount, from the advisor's list when they have one. */}
          <div className="mb-4 space-y-3">
            <label className="flex flex-wrap items-center gap-3 text-[15px] font-semibold text-slate-700">
              {t("toprec.cover_label")}
              <input
                type="number"
                inputMode="numeric"
                min={1}
                max={10000}
                value={coverLakhs}
                onChange={(e) => setCoverLakhs(Math.max(0, Number(e.target.value) || 0))}
                className="h-11 w-28 rounded-lg border border-slate-300 bg-white px-3 text-base font-semibold text-slate-900 focus:border-[#0D9488] outline-none"
              />
            </label>
            <TopPlans
              minSiLakhs={coverLakhs}
              audience="advisor"
              refreshKey={prefVersion}
              onCompare={(keys) => setSelected(keys.slice(0, MAX_PLANS))}
            />
          </div>

          {/* Preferred list */}
          <div className="mb-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="flex items-center gap-2 font-sans text-base font-bold text-slate-800">
              <Star className="h-4 w-4 fill-amber-500 text-amber-500" aria-hidden="true" />
              {t("pref.title")} <span className="text-slate-400 font-semibold">({preferred.length})</span>
            </h2>
            {preferred.length === 0 ? (
              <p className="mt-2 text-[15px] text-slate-500">{t("pref.empty")}</p>
            ) : (
              <ul className="mt-3 flex flex-wrap gap-2">
                {preferred.map((key) => {
                  const it = byKey[key];
                  const name = it ? `${it.plan_name}${it.variant ? ` (${it.variant})` : ""}` : key;
                  return (
                    <li key={key} className="inline-flex items-center rounded-full border border-slate-200 bg-slate-50 text-sm">
                      <button
                        type="button"
                        onClick={() => addPlan(key)}
                        disabled={selected.includes(key) || selected.length >= MAX_PLANS}
                        title={t("pref.compare_add")}
                        className="min-h-9 pl-3 pr-1 font-semibold text-slate-700 hover:text-[#0D9488] disabled:text-slate-400"
                      >
                        {name}
                      </button>
                      <button
                        type="button"
                        onClick={() => togglePreferred(key)}
                        aria-label={`${t("pref.remove")}: ${name}`}
                        className="h-9 w-9 inline-flex items-center justify-center rounded-full text-slate-400 hover:text-red-500"
                      >
                        <X className="h-4 w-4" aria-hidden="true" />
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          {/* Builder */}
          <div className="bg-white rounded-2xl border border-slate-200 p-5 mb-2 shadow-sm">
            <div className="flex flex-wrap gap-3 items-stretch">
              {selected.map((uin, i) =>
                byKey[uin] ? (
                  <PlanCard
                    key={uin}
                    item={byKey[uin]}
                    index={i}
                    onRemove={() => removePlan(uin)}
                    starred={preferred.includes(uin)}
                    onToggleStar={() => togglePreferred(uin)}
                  />
                ) : null
              )}
              {selected.length < MAX_PLANS && (
                <AddPlanPicker grouped={grouped} exclude={excludeSet} onAdd={addPlan} />
              )}
            </div>
            <p className="text-xs text-slate-400 mt-3">
              {t("compare.status", { sel: selected.length, max: MAX_PLANS, plans: catalog.length, insurers: Object.keys(grouped).length })}
              {selected.length < 2 ? t("compare.add_two") : t("compare.comparing")}
            </p>
          </div>

          {/* The paid lane, deliberately below the free one. The cost is stated
              here as well as in the confirmation on the page itself, so nobody
              spends two checks without having read the price twice. */}
          <Link
            href="/agent/compare/quotes"
            className="mt-4 flex items-center gap-3 rounded-2xl border-2 border-slate-200 bg-white hover:border-[#0D9488]/40 hover:bg-[#0D9488]/5 p-4 transition-colors group"
          >
            <div className="h-11 w-11 rounded-xl bg-slate-100 text-slate-500 group-hover:bg-[#0D9488] group-hover:text-white flex items-center justify-center flex-shrink-0 transition-colors">
              <Upload className="h-5 w-5" />
            </div>
            <div className="flex-1 min-w-0">
              <p className="font-bold text-slate-800">{t("compare.title")}</p>
              <p className="text-sm text-slate-500">
                {t("compare.quotes_desc")}
                <span className="font-semibold text-slate-600"> {t("compare.uses_two")}</span>
              </p>
            </div>
            <ArrowRight className="h-5 w-5 text-slate-500 group-hover:text-[#0D9488] group-hover:translate-x-0.5 transition-all flex-shrink-0" />
          </Link>

          {error && <div className="mt-4 rounded-xl bg-red-50 border border-red-200 p-4 text-sm text-red-700">{error}</div>}

          {comparing && (
            <div className="flex items-center justify-center gap-2 py-16 text-slate-400">
              <Loader2 className="h-5 w-5 animate-spin" /> {t("compare.comparing_cap")}
            </div>
          )}

          {!comparing && result && (
            <div className="mt-6 space-y-6">
              <ComparisonView data={result} audience="advisor" extra={hospitalRows} />
              {/* The catalogue compare had no way to share at all, so this table
                  left the product as a screenshot. Same component the uploaded
                  comparison uses, and the same public link: no profiles are
                  passed because a catalogue comparison has none. */}
              <ComparisonShareBar data={result} />
            </div>
          )}

          {!comparing && !result && !error && (
            <div className="text-center py-12 sm:py-16 lg:py-20 text-slate-400">
              <Scale className="h-10 w-10 mx-auto mb-3 opacity-40" />
              {t("compare.add_two_or_more")}
            </div>
          )}
        </>
      )}
      <div className="mt-10"><SavedComparisons /></div>
    </div>
  );
}
