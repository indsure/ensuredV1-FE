import { CalendarDays, X } from "lucide-react";
import type { ReactNode } from "react";

import { useLanguage } from "@/i18n/LanguageContext";
import type { DayRange } from "@/lib/dateRange";

const box = "h-12 w-full min-w-0 rounded-lg border border-slate-400 bg-white px-3 text-base text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#0D9488]/40 sm:w-44";

/** Opens and closes the From and To boxes. Sits beside Search: a date is a filter, not a tab. */
export function CustomDateButton({ on, onClick }: { on: boolean; onClick: () => void }) {
  const { t } = useLanguage();
  return (
    <button type="button" aria-expanded={on} onClick={onClick}
      className={`inline-flex min-h-11 shrink-0 items-center gap-2 rounded-lg border px-3 text-sm font-semibold sm:min-h-9 ${
        on ? "border-[#0D9488] bg-[#0D9488]/10 text-[#0F766E]" : "border-slate-200 bg-white text-slate-600 hover:border-slate-300 hover:text-slate-800"}`}>
      <CalendarDays size={16} aria-hidden /> {t("dates.custom")}
    </button>
  );
}

/** From and To. Any period: no longest span, past or future, either box may stay empty. */
export function CustomDateFilter({ range, onChange, label, note, children }: {
  range: DayRange;
  onChange: (from: string, to: string) => void;
  /** Which date is being filtered, e.g. "Next premium date". */
  label: string;
  note?: string;
  /** Extra control before the dates (the Life section picks which date). */
  children?: ReactNode;
}) {
  const { t } = useLanguage();
  const field = (text: string, value: string, set: (v: string) => void) => (
    <label className="flex w-full min-w-0 flex-col gap-1 text-sm font-semibold text-slate-700 sm:w-auto">
      {text}
      <input type="date" max="9999-12-31" value={value} onChange={(e) => set(e.target.value)} aria-invalid={range.wrong} className={box} />
    </label>
  );
  return (
    <div role="group" aria-label={`${t("dates.custom")}: ${label}`} className="space-y-2">
      <p className="text-sm font-bold text-slate-800">{label}</p>
      {children}
      <div className="flex flex-wrap items-end gap-3">
        {field(t("dates.from"), range.rawFrom, (v) => onChange(v, range.rawTo))}
        {field(t("dates.to"), range.rawTo, (v) => onChange(range.rawFrom, v))}
        {(range.rawFrom || range.rawTo) && (
          <button type="button" onClick={() => onChange("", "")} className="inline-flex min-h-11 items-center gap-1 text-sm font-semibold text-[#0F766E] hover:underline">
            <X size={16} aria-hidden /> {t("dates.clear")}
          </button>
        )}
      </div>
      {range.wrong
        ? <p role="alert" className="text-sm font-semibold text-red-700">{t("dates.wrong")}</p>
        : !range.ready ? <p className="text-sm text-slate-600">{t("dates.hint")}</p>
        : note ? <p className="text-sm text-slate-600">{note}</p> : null}
    </div>
  );
}
