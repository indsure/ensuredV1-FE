import { useState } from "react";
import { Loader2 } from "lucide-react";

import { useLanguage } from "@/i18n/LanguageContext";
import { inr } from "@/lib/lic";
import { incomeOf, sumOf, type AutoStart, type AutoTyped } from "@shared/licAutoStart";

// The few boxes LIC's sheet does not fill, above the illustrator. The page below follows as they
// are typed. The sum assured and the yearly income are one fact: typing either fills the other.

const BOX = "mt-1 block min-h-12 w-full rounded-xl border border-slate-300 bg-white px-3 text-lg font-bold tabular-nums text-slate-900";
const digits = (s: string) => Number(s.replace(/[^\d]/g, "").slice(0, 10)) || null;
const show = (n: number | null) => (n ? n.toLocaleString("en-IN", { maximumFractionDigits: 0 }) : "");

interface Props {
  start: AutoStart;
  value: AutoTyped;
  onChange: (v: AutoTyped) => void;
  dirty: boolean;
  saving: boolean;
  canSave: boolean;
  onSave: () => void;
}

export default function LicAutoPanel({ start, value: v, onChange, dirty, saving, canSave, onSave }: Props) {
  const { t, locale } = useLanguage();
  // Kept as typed, so the box does not jump while the agent is still typing the income.
  const [income, setIncome] = useState<string | null>(null);
  const set = (x: Partial<AutoTyped>) => onChange({ ...v, ...x });
  const { plan } = start;
  return (
    <section aria-labelledby="lic-auto" className="space-y-5 rounded-2xl border-2 border-teal-200 bg-white p-5 sm:p-6">
      <div>
        <h2 id="lic-auto" className="text-xl font-bold text-slate-900">{t("lic_sheet.auto_title")}</h2>
        <p className="mt-1 text-base text-slate-700">
          {t("lic_sheet.auto_sub", { premium: inr(start.base.premium ?? 0, locale) })}
        </p>
      </div>
      {start.overdue && <p className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-base text-amber-950">{t("lic_sheet.auto_overdue")}</p>}
      <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
        <label className="block text-base font-bold text-slate-900">
          {t("lic_sheet.auto_sum")}
          <input inputMode="numeric" autoComplete="off" value={show(v.sumAssured)} className={BOX}
            onChange={(e) => { setIncome(null); set({ sumAssured: digits(e.target.value) }); }} />
        </label>
        <label className="block text-base font-bold text-slate-900">
          {t("lic_sheet.auto_income")}
          <input inputMode="numeric" autoComplete="off" value={income ?? show(v.sumAssured ? incomeOf(plan, v.sumAssured) : null)} className={BOX}
            onChange={(e) => { const n = digits(e.target.value); setIncome(show(n)); set({ sumAssured: n ? sumOf(plan, n) : null }); }}
            onBlur={() => setIncome(null)} />
        </label>
        {start.terms.length > 1 && (
          <div role="group" aria-labelledby="lic-auto-term">
            <p id="lic-auto-term" className="text-base font-bold text-slate-900">{t("lic_sheet.auto_term")}</p>
            <div className="mt-1 flex flex-wrap gap-2">
              {start.terms.map((y) => (
                <button key={y} type="button" aria-pressed={v.payingTerm === y} onClick={() => set({ payingTerm: y })}
                  className={`min-h-12 flex-1 rounded-xl border px-4 text-base font-bold ${v.payingTerm === y ? "border-[#0F766E] bg-teal-50 text-teal-900" : "border-slate-300 bg-white text-slate-800"}`}>
                  {t("lic.term_years", { count: y })}
                </button>
              ))}
            </div>
          </div>
        )}
        {start.askAge && (
          <label className="block text-base font-bold text-slate-900">
            {t("lic_sheet.auto_age")}
            <input inputMode="numeric" autoComplete="off" value={v.entryAge ?? ""} className={BOX}
              onChange={(e) => { const s = e.target.value.replace(/[^\d]/g, "").slice(0, 2); set({ entryAge: s === "" ? null : Math.min(75, Number(s)) }); }} />
          </label>
        )}
        <label className="block text-base font-bold text-slate-900">
          {t("lic_sheet.auto_bonus")}
          <input inputMode="numeric" autoComplete="off" value={show(v.bonus)} className={BOX} onChange={(e) => set({ bonus: digits(e.target.value) })} />
          <span className="mt-1 block text-base font-normal text-slate-600">{t("lic_sheet.auto_bonus_sub")}</span>
        </label>
      </div>
      <p className="text-base text-slate-700">{t(plan.rateOnBond ? "lic_sheet.auto_rate" : "lic_sheet.auto_rate_check", { pct: plan.ratePct })}</p>
      {dirty && canSave && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <button type="button" onClick={onSave} disabled={saving}
            className="inline-flex min-h-12 items-center gap-2 rounded-xl border border-[#0F766E] bg-white px-5 text-base font-bold text-[#0F766E] hover:bg-teal-50 disabled:opacity-60">
            {saving && <Loader2 className="h-5 w-5 animate-spin" />}{t("lic_sheet.auto_save")}
          </button>
          <span className="text-base text-slate-700">{t("lic_sheet.auto_unsaved")}</span>
        </div>
      )}
    </section>
  );
}
